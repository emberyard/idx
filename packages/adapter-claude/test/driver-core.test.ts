import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it, vi } from 'vitest';
import { DriverStartError, DriverStateError } from '../src/driver.js';
import { FakeTransport, until, type Fixture } from './fake-transport.js';
import { assistant, emit, init, replay, result } from './fixtures/builders.js';
import { helloTurn, idleOnly } from './fixtures/scenarios.js';
import { idN, makeDriver, startOpts } from './driver-harness.js';

describe('ClaudeDriver core', () => {
  it('start pre-assigns the provider session id and passes spec options', async () => {
    const t = new FakeTransport(idleOnly());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    expect(t.last.options).toMatchObject({ sessionId: idN(1), cwd: '/tmp/proj', permissionMode: 'default', includePartialMessages: true });
    expect(t.last.options.resume).toBeUndefined();
    expect(driver.providerSessionId).toBe(idN(1));
    expect(seen.providerIds).toEqual([idN(1)]);
    await driver.stop();
  });
  it('IDX-342: the progress-line option is read when the chat starts; nothing is set when no setting is wired (Gemini-free, older callers)', async () => {
    const on = new FakeTransport(idleOnly());
    const a = makeDriver(on, { agentProgressSummaries: () => true });
    await a.driver.start(startOpts);
    expect(on.last.options.agentProgressSummaries).toBe(true);
    await a.driver.stop();
    const off = new FakeTransport(idleOnly());
    const b = makeDriver(off, { agentProgressSummaries: () => false });
    await b.driver.start(startOpts);
    expect(off.last.options.agentProgressSummaries).toBe(false);
    await b.driver.stop();
    const none = new FakeTransport(idleOnly());
    const c = makeDriver(none);
    await c.driver.start(startOpts);
    expect('agentProgressSummaries' in none.last.options).toBe(false);
    await c.driver.stop();
  });
  it('ticket 271: a picture in a tool result goes out as text at once, then again (same id) with its saved file; a failed save keeps the text; no saver changes nothing', async () => {
    const png = Buffer.from('\x89PNG-DATA', 'latin1');
    const imageResult = (id: string, parent: string | null = null) => ({
      type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text: 'shot' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png.toString('base64') } }] }] },
      parent_tool_use_id: parent, uuid: `00000000-0000-4000-8000-0000000000${id.length}`, session_id: 's',
    }) as unknown as SDKMessage;
    const fixture = (): Fixture => ({ name: 'tool-image', sdkVersion: '0.3.296', steps: [
      { kind: 'awaitInput' }, emit(init()), emit(replay('look')),
      emit(assistant('msg_1', { type: 'tool_use', id: 'tu1', name: 'Read', input: { file_path: '/p/a.png' } })), emit(imageResult('tu1')),
      emit(assistant('msg_2', { type: 'tool_use', id: 'tu2', name: 'mcp__pw__screenshot', input: {} })), emit(imageResult('tu2')),
      emit(assistant('msg_3', { type: 'text', text: 'Seen.' })), emit(result()), { kind: 'awaitInput' },
    ] });
    const saveImage = vi.fn(async (bytes: Buffer, type: string) => (type === 'image/png' && saveImage.mock.calls.length === 1 ? `/data/screenshots/${bytes.length}.png` : null));
    const t = new FakeTransport(fixture());
    const { driver, seen } = makeDriver(t, { saveImage });
    await driver.start(startOpts);
    await driver.send({ text: 'look' });
    await until(() => seen.statuses.some((s) => s.status === 'done'), 'turn done');
    await driver.settleImages();
    const results = seen.messages.filter((m) => m.id === 'tool:tu1').map((m) => m.parts[0]);
    expect(results).toEqual([
      { type: 'tool_result', id: 'tu1', output: 'shot\n[image]', isError: false },
      { type: 'tool_result', id: 'tu1', output: 'shot\n[image]', isError: false, images: [{ path: `/data/screenshots/${png.length}.png`, mime: 'image/png' }] },
    ]);
    // the second picture could not be saved: its message stays the text, once
    expect(seen.messages.filter((m) => m.id === 'tool:tu2')).toHaveLength(1);
    await driver.stop();
    const t2 = new FakeTransport(fixture());
    const b = makeDriver(t2);
    await b.driver.start(startOpts);
    await b.driver.send({ text: 'look' });
    await until(() => b.seen.statuses.some((s) => s.status === 'done'), 'turn done');
    expect(b.seen.messages.filter((m) => m.id === 'tool:tu1')).toHaveLength(1);
    await b.driver.stop();
  });
  it('send emits the user message, pushes an SDKUserMessage with our uuid, and streams the reply', async () => {
    const t = new FakeTransport(helloTurn());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    const { messageId } = await driver.send({ text: 'hi', imagePaths: ['/tmp/s.png'] });
    expect(messageId).toBe(idN(2));
    expect(seen.messages[0]).toEqual({ id: idN(2), sessionId: 'idx-s1', role: 'user', ts: 1000, parts: [{ type: 'text', text: 'hi' }, { type: 'image', path: '/tmp/s.png' }] });
    await until(() => seen.messages.some((m) => m.id === 'msg_1'), 'assistant');
    expect(t.last.inputs[0]?.uuid).toBe(idN(2));
    expect(seen.deltas).toEqual(['Hel']);
    expect(seen.messages.find((m) => m.id === 'msg_1')?.parts).toEqual([{ type: 'text', text: 'Hello.' }]);
    expect(seen.inits).toHaveLength(1);
    await driver.stop();
  });
  it('adopts the init session id when it differs (init is authoritative)', async () => {
    const other = '22222222-2222-4222-8222-222222222222';
    const t = new FakeTransport({ name: 'other-id', sdkVersion: '0.3.296', steps: [{ kind: 'awaitInput' }, { kind: 'emit', message: init({ session_id: other }) }, { kind: 'awaitInput' }] });
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'x' });
    await until(() => driver.providerSessionId === other, 'adopt');
    expect(seen.providerIds).toEqual([idN(1), other]);
    await driver.stop();
  });
  it('start failure surfaces as DriverStartError', async () => {
    const t = new FakeTransport({ ...idleOnly(), initError: 'spawn /opt/claude-test ENOENT' });
    const { driver } = makeDriver(t);
    await expect(driver.start(startOpts)).rejects.toThrow(DriverStartError);
  });
  it('rejects send before start and after stop', async () => {
    const t = new FakeTransport(idleOnly());
    const { driver } = makeDriver(t);
    await expect(driver.send({ text: 'x' })).rejects.toThrow(DriverStateError);
    await driver.start(startOpts);
    await driver.stop();
    expect(t.last.closed).toBe(true);
    await expect(driver.send({ text: 'x' })).rejects.toThrow(DriverStateError);
  });
});
