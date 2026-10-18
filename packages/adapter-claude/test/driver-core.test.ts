import { describe, expect, it } from 'vitest';
import { DriverStartError, DriverStateError } from '../src/driver.js';
import { FakeTransport, until } from './fake-transport.js';
import { init } from './fixtures/builders.js';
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
