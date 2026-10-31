import type { HookCallback, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { MID_RUN } from '@idx/protocol/config';
import type { Fixture } from './fake-transport.js';
import { FakeTransport, until } from './fake-transport.js';
import { assistant, emit, init, result, SID, toolResult, uuid } from './fixtures/builders.js';
import { makeDriver, startOpts } from './driver-harness.js';
import { MidRunTracker, midRunStopHook } from '../src/midrun.js';

const v = '0.3.296' as const;
const idle = (): SDKMessage => ({ type: 'system', subtype: 'session_state_changed', state: 'idle', uuid: uuid(), session_id: SID }) as SDKMessage;
const stopInput = (o: Record<string, unknown> = {}) => ({ hook_event_name: 'Stop', stop_hook_active: false, session_id: 's', transcript_path: '', cwd: '/tmp', ...o }) as never;
const run = (h: HookCallback, input: never) => h(input, undefined, { signal: new AbortController().signal });

/** The CLI reads the mid-turn message at a tool boundary, then the turn stays open (a gate) so the test can play the Stop hook. */
const readThenHold = (replyAfter: boolean): Fixture => ({ name: 'read-then-hold', sdkVersion: v, steps: [
  { kind: 'awaitInput' }, emit(init()), { kind: 'replayInput', index: 0 },
  emit(assistant('msg_1', { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } })),
  { kind: 'awaitInput' }, emit(toolResult('toolu_1', 'a.txt')),
  { kind: 'replayInput', index: 1 },
  ...(replyAfter ? [emit(assistant('msg_2', { type: 'text', text: 'Yes, it is a.txt.' }))] : []),
  { kind: 'awaitGate' },
  emit(result()), emit(idle()), { kind: 'awaitInput' },
] });

describe('IDX-739 mid-run guarantee: tracker', () => {
  it('asks once, with a quote, when a message was read and no reply text followed', () => {
    const t = new MidRunTracker();
    t.noteRead('m1', 'what is the\nstatus?');
    expect(t.takeAsk({ stopHookActive: false })).toEqual(['what is the status?']);
    expect(t.takeAsk({ stopHookActive: false })).toBeNull(); // never twice in a turn
  });
  it('reply text after the read answers it; nothing is asked', () => {
    const t = new MidRunTracker();
    t.noteRead('m1', 'also run the tests');
    t.noteReply('Running them now.');
    expect(t.takeAsk({ stopHookActive: false })).toBeNull();
  });
  it('a hook that is already continuing the turn (stop_hook_active) is not blocked again', () => {
    const t = new MidRunTracker();
    t.noteRead('m1', 'x');
    expect(t.takeAsk({ stopHookActive: true })).toBeNull();
  });
  it('reply text the CLI reports but the driver has not processed yet counts as an answer', () => {
    const t = new MidRunTracker();
    t.noteReply('old text');
    t.noteRead('m1', 'x');
    expect(t.takeAsk({ stopHookActive: false, lastAssistantMessage: 'old text' })).toEqual(['x']);
    t.noteRead('m2', 'y');
    t.reset();
    t.noteRead('m3', 'z');
    expect(t.takeAsk({ stopHookActive: false, lastAssistantMessage: 'brand new answer' })).toBeNull();
  });
  it('a withdrawn message is never asked about; a new turn starts clean; a long quote is cut', () => {
    const t = new MidRunTracker();
    t.noteRead('m1', 'x');
    t.noteRemoved('m1');
    expect(t.takeAsk({ stopHookActive: false })).toBeNull();
    t.noteRead('m2', 'y'.repeat(MID_RUN.quoteMaxChars + 100));
    const [q] = t.takeAsk({ stopHookActive: false })!;
    expect(q).toHaveLength(MID_RUN.quoteMaxChars);
    t.reset();
    t.noteRead('m3', 'again');
    expect(t.takeAsk({ stopHookActive: false })).toEqual(['again']);
  });
});

describe('IDX-739 mid-run guarantee: Stop hook through the driver', () => {
  const stopHook = (t: FakeTransport): HookCallback => t.last.options.hooks!.Stop![0]!.hooks[0]!;

  it('blocks once with the quote and leaves one quiet note; the second Stop passes', async () => {
    const t = new FakeTransport(readThenHold(false));
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'list files' });
    await until(() => seen.messages.some((m) => m.parts.some((p) => p.type === 'tool_use')), 'tool use');
    const second = await driver.send({ text: 'also: is it a.txt?' });
    await until(() => seen.messages.some((m) => m.id === second.messageId && m.queued === undefined), 'read');
    const out = await run(stopHook(t), stopInput({ last_assistant_message: '' })) as { decision?: string; reason?: string };
    expect(out.decision).toBe('block');
    expect(out.reason).toBe(MID_RUN.reask(['also: is it a.txt?']));
    const notes = seen.messages.filter((m) => m.id.startsWith('midrun:'));
    expect(notes).toHaveLength(1);
    expect(notes[0]!.parts[0]).toMatchObject({ type: 'notice', title: MID_RUN.note(1) });
    expect(await run(stopHook(t), stopInput({ stop_hook_active: true }))).toEqual({ continue: true });
    expect(await run(stopHook(t), stopInput())).toEqual({ continue: true });
    expect(seen.messages.filter((m) => m.id.startsWith('midrun:'))).toHaveLength(1);
    t.last.openGate();
    await until(() => driver.status === 'done', 'done');
    await driver.stop();
  });

  it('no ask when the agent wrote reply text after reading the message', async () => {
    const t = new FakeTransport(readThenHold(true));
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'list files' });
    await until(() => seen.messages.some((m) => m.parts.some((p) => p.type === 'tool_use')), 'tool use');
    const second = await driver.send({ text: 'also: is it a.txt?' });
    await until(() => seen.messages.some((m) => m.role === 'assistant' && m.parts.some((p) => p.type === 'text' && p.text.startsWith('Yes'))), 'reply');
    expect(seen.messages.some((m) => m.id === second.messageId && m.queued === undefined)).toBe(true);
    expect(await run(stopHook(t), stopInput({ last_assistant_message: 'Yes, it is a.txt.' }))).toEqual({ continue: true });
    expect(seen.messages.filter((m) => m.id.startsWith('midrun:'))).toHaveLength(0);
    t.last.openGate();
    await driver.stop();
  });

  it('the hook is a no-op for other events and never throws', async () => {
    const hook = midRunStopHook(new MidRunTracker(), () => { throw new Error('note failed'); });
    expect(await run(hook, ({ hook_event_name: 'PreToolUse' }) as never)).toEqual({ continue: true });
    const t = new MidRunTracker();
    t.noteRead('m', 'x');
    const h2 = midRunStopHook(t, () => { throw new Error('note failed'); });
    expect(await run(h2, stopInput())).toMatchObject({ decision: 'block' });
  });
});
