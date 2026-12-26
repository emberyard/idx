import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import type { Fixture } from './fake-transport.js';
import { FakeTransport, until } from './fake-transport.js';
import { assistant, emit, init, replay, result, SID, toolResult, uuid } from './fixtures/builders.js';
import { interruptible } from './fixtures/scenarios.js';
import { makeDriver, startOpts } from './driver-harness.js';

const v = '0.3.296' as const;
const idle = (): SDKMessage => ({ type: 'system', subtype: 'session_state_changed', state: 'idle', uuid: uuid(), session_id: SID }) as SDKMessage;
const bash = { command: 'ls' };

/**
 * IDX-63 / parity gap 1, as seen live: a message sent while a turn runs is folded into that turn by the CLI (one
 * `result` for two sends). IDX counted sends, so the chat stayed "Working" for 165 s after Claude had finished.
 */
const midTurnFold = (): Fixture => ({ name: 'mid-turn-fold', sdkVersion: v, steps: [
  { kind: 'awaitInput' }, emit(init()), { kind: 'replayInput', index: 0 },
  emit(assistant('msg_1', { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: bash })),
  { kind: 'awaitInput' }, // the mid-turn message reaches the CLI while the tool runs
  emit(toolResult('toolu_1', 'a.txt')),
  { kind: 'replayInput', index: 1 }, // folded in at the tool boundary
  emit(assistant('msg_2', { type: 'text', text: 'One file. BANANA' })), emit(result()), emit(idle()), { kind: 'awaitInput' },
] });

/** The queued message arrives after the turn's last tool: the CLI runs it as the next turn (a second result). */
const lateFold = (): Fixture => ({ name: 'late-fold', sdkVersion: v, steps: [
  { kind: 'awaitInput' }, emit(init()), { kind: 'replayInput', index: 0 },
  emit(assistant('msg_1', { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: bash })),
  { kind: 'awaitInput' }, emit(toolResult('toolu_1', 'ok')),
  emit(assistant('msg_2', { type: 'text', text: 'Done.' })), emit(result()),
  { kind: 'replayInput', index: 1 }, emit(assistant('msg_3', { type: 'text', text: 'And BANANA.' })), emit(result()), emit(idle()),
  { kind: 'awaitInput' },
] });

const cancellable = (cancelResult = true): Fixture => ({ name: 'cancellable', sdkVersion: v, cancelResult, steps: [
  { kind: 'awaitInput' }, emit(init()), { kind: 'replayInput', index: 0 },
  emit(assistant('msg_1', { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: bash })),
  { kind: 'awaitCancel' }, emit(toolResult('toolu_1', 'ok')),
  emit(assistant('msg_2', { type: 'text', text: 'Done.' })), emit(result()), emit(idle()), { kind: 'awaitInput' },
] });

/** No result reaches IDX, but the CLI reports idle: the chat must not stay "Working". */
const idleWithoutResult = (): Fixture => ({ name: 'idle-without-result', sdkVersion: v, steps: [
  { kind: 'awaitInput' }, emit(init()), { kind: 'replayInput', index: 0 },
  emit(assistant('msg_1', { type: 'text', text: 'Hi.' })), emit(idle()), { kind: 'awaitInput' },
] });

/** A tool that stays open until the test opens the gate; the inputs after it are consumed so the test can read what was pushed, in order. */
const gated = (cancelResult = true): Fixture => ({ name: 'gated', sdkVersion: v, cancelResult, steps: [
  { kind: 'awaitInput' }, emit(init()), { kind: 'replayInput', index: 0 },
  emit(assistant('msg_1', { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: bash })),
  { kind: 'awaitGate' },
  ...Array.from({ length: 9 }, () => ({ kind: 'awaitInput' as const })),
] });
const inputText = (m: { message: { content: unknown } }): string => (typeof m.message.content === 'string' ? m.message.content : '');

const hasToolUse = (seen: ReturnType<typeof makeDriver>['seen']): boolean =>
  seen.messages.some((m) => m.parts.some((p) => p.type === 'tool_use'));

describe('ClaudeDriver mid-turn messages (IDX-63)', () => {
  it('regression: a message sent mid-turn is folded into it and the chat ends done, not stuck working', async () => {
    const t = new FakeTransport(midTurnFold());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    const first = await driver.send({ text: 'list files' });
    await until(() => hasToolUse(seen), 'tool use');
    const second = await driver.send({ text: 'also say BANANA' });
    expect(driver.status).toBe('working');
    await until(() => driver.status === 'done', 'done after the single result');
    expect(seen.messages.find((m) => m.id === second.messageId)).toMatchObject({ role: 'user', queued: true });
    expect(seen.statuses.at(-1)).toEqual({ status: 'done', attention: 'done' });
    expect(t.last.inputs[1]).toMatchObject({ uuid: second.messageId, priority: 'next' });
    expect(t.last.inputs[0]?.priority).toBeUndefined();
    const delivered = seen.messages.filter((m) => m.id === second.messageId).at(-1);
    expect(delivered?.queued).toBeUndefined();
    expect(seen.checkpoints.map((c) => c.messageId)).toEqual([first.messageId, second.messageId]);
    await driver.stop();
  });

  it('IDX-199: Send (queue) is tagged next and Send now is tagged now; both show as queued until the CLI replays them', async () => {
    expect(makeDriver(new FakeTransport(midTurnFold())).driver.midTurnInput).toBe(true);
    for (const [now, priority] of [[false, 'next'], [true, 'now']] as const) {
      const t = new FakeTransport(midTurnFold());
      const { driver, seen } = makeDriver(t);
      await driver.start(startOpts);
      await driver.send({ text: 'list files' });
      await until(() => hasToolUse(seen), 'tool use');
      const second = await driver.send({ text: 'also say BANANA', ...(now ? { now: true } : {}) });
      const queued = seen.messages.find((m) => m.id === second.messageId);
      expect(queued).toMatchObject({ queued: true, queuedAs: now ? 'now' : 'next' });
      expect(t.last.inputs[1]).toMatchObject({ uuid: second.messageId, priority });
      await until(() => driver.status === 'done', 'done');
      const delivered = seen.messages.filter((m) => m.id === second.messageId).at(-1);
      expect(delivered?.queued).toBeUndefined();
      expect(delivered?.queuedAs).toBeUndefined();
      await driver.stop();
    }
  });

  it('IDX-199: Send now on an idle chat is just a send (no priority, not queued)', async () => {
    const t = new FakeTransport(idleWithoutResult());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    const first = await driver.send({ text: 'hello', now: true });
    expect(t.last.inputs[0]?.priority).toBeUndefined();
    expect(seen.messages.find((m) => m.id === first.messageId)?.queued).toBeUndefined();
    await driver.stop();
  });

  it('a queued message that misses the turn runs as the next one; status stays working until that result', async () => {
    const t = new FakeTransport(lateFold());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'run it' });
    await until(() => hasToolUse(seen), 'tool use');
    await driver.send({ text: 'also BANANA' });
    await until(() => seen.messages.some((m) => m.id === 'msg_2'), 'first answer');
    await until(() => driver.status === 'done', 'done after the second result');
    const between = seen.statuses.slice(0, -1).map((s) => s.status);
    expect(between.every((s) => s === 'working')).toBe(true);
    await driver.stop();
  });

  it('cancelQueued withdraws an undelivered message and the turn still ends done', async () => {
    const t = new FakeTransport(cancellable());
    const { driver, seen } = makeDriver(t);
    const removed: string[] = [];
    driver.events.on('messageRemoved', (r) => removed.push(r.id));
    await driver.start(startOpts);
    await driver.send({ text: 'run it' });
    await until(() => hasToolUse(seen), 'tool use');
    const q = await driver.send({ text: 'never mind' });
    await expect(driver.cancelQueued(q.messageId)).resolves.toBe(true);
    expect(removed).toEqual([q.messageId]);
    expect(t.last.calls.find((c) => c.method === 'cancelAsyncMessage')?.args).toEqual([q.messageId]);
    await until(() => driver.status === 'done', 'done');
    await driver.stop();
  });

  it('cancelQueued is refused once the CLI already took the message, and for a message that was never queued', async () => {
    const t = new FakeTransport(cancellable(false));
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    const first = await driver.send({ text: 'run it' });
    await until(() => hasToolUse(seen), 'tool use');
    await expect(driver.cancelQueued(first.messageId)).resolves.toBe(false);
    const q = await driver.send({ text: 'too late' });
    await expect(driver.cancelQueued(q.messageId)).resolves.toBe(false);
    await driver.stop();
  });

  it('the CLI reporting idle settles a turn whose result never arrived', async () => {
    const { driver } = makeDriver(new FakeTransport(idleWithoutResult()));
    await driver.start(startOpts);
    await driver.send({ text: 'hi' });
    await until(() => driver.status !== 'working', 'settled by session_state_changed idle');
    expect(driver.status).toBe('idle');
    await driver.stop();
  });

  it('pause drops queued bubbles (they die with the process)', async () => {
    const t = new FakeTransport(cancellable());
    const { driver, seen } = makeDriver(t);
    const removed: string[] = [];
    driver.events.on('messageRemoved', (r) => removed.push(r.id));
    await driver.start(startOpts);
    await driver.send({ text: 'run it' });
    await until(() => hasToolUse(seen), 'tool use');
    const q = await driver.send({ text: 'queued' });
    await driver.pause();
    expect(removed).toEqual([q.messageId]);
    expect(driver.status).toBe('idle');
  });
});

describe('ClaudeDriver phone access (IDX-63)', () => {
  const quiet = (over: Partial<Fixture> = {}): Fixture => ({ name: 'quiet', sdkVersion: v, steps: [{ kind: 'awaitInput' }], ...over });
  it('enables Remote Control on the live CLI and returns the claude.ai link', async () => {
    const t = new FakeTransport(quiet({ remoteControl: { session_url: 'https://claude.ai/code/session_x' } }));
    const { driver } = makeDriver(t);
    await driver.start(startOpts);
    await expect(driver.setRemoteControl(true, 'IDX · chat')).resolves.toEqual({ enabled: true, sessionUrl: 'https://claude.ai/code/session_x' });
    await expect(driver.setRemoteControl(false)).resolves.toEqual({ enabled: false });
    expect(t.last.calls.filter((c) => c.method === 'enableRemoteControl').map((c) => c.args)).toEqual([[true, 'IDX · chat'], [false, undefined]]);
    await driver.stop();
  });
  it('says so plainly when the SDK cannot do it', async () => {
    const { driver } = makeDriver(new FakeTransport(quiet({ remoteControl: 'missing' })));
    await driver.start(startOpts);
    await expect(driver.setRemoteControl(true)).rejects.toThrow(/cannot share a chat with the phone/);
    await driver.stop();
  });
});

describe('ClaudeDriver mid-turn edge cases (IDX-63 verifier follow-ups)', () => {
  it('a message sent right after Stop starts the next turn: not shown as queued, no priority', async () => {
    const t = new FakeTransport(interruptible());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'run it' });
    await until(() => hasToolUse(seen), 'tool use');
    await driver.interrupt();
    const next = await driver.send({ text: 'do this instead' });
    expect(seen.messages.find((m) => m.id === next.messageId)?.queued).toBeUndefined();
    await until(() => seen.messages.some((m) => m.id === 'msg_2'), 'redirected answer');
    await until(() => driver.status === 'done', 'done');
    expect(t.last.inputs[1]?.priority).toBeUndefined();
    await driver.stop();
  });

  it('a note sent while a permission prompt is open keeps the chat on "needs you"', async () => {
    const bashIn = { command: 'rm -rf build' };
    const f: Fixture = { name: 'perm-mid-turn', sdkVersion: v, steps: [
      { kind: 'awaitInput' }, emit(init()), { kind: 'replayInput', index: 0 },
      emit(assistant('msg_1', { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: bashIn })),
      { kind: 'permission', toolName: 'Bash', input: bashIn, options: { toolUseID: 'toolu_1', requestId: 'req_1' } },
      { kind: 'awaitInput' },
      emit(toolResult('toolu_1', 'ok')), { kind: 'replayInput', index: 1 }, emit(assistant('msg_2', { type: 'text', text: 'Done.' })), emit(result()), emit(idle()), { kind: 'awaitInput' },
    ] };
    const { driver, seen } = makeDriver(new FakeTransport(f));
    await driver.start(startOpts);
    await driver.send({ text: 'clean' });
    await until(() => seen.permissions.length === 1, 'permission');
    await driver.send({ text: 'careful' });
    expect(driver.status).toBe('needs_you');
    driver.answerPermission('req_1', { decision: 'allow' });
    await until(() => driver.status === 'done', 'done');
    await driver.stop();
  });

  it('the CLI going idle without ever taking a queued message clears it after a grace period (never stuck)', async () => {
    const f: Fixture = { name: 'dropped-queued', sdkVersion: v, steps: [
      { kind: 'awaitInput' }, emit(init()), { kind: 'replayInput', index: 0 },
      emit(assistant('msg_1', { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: bash })),
      { kind: 'awaitInput' }, emit(toolResult('toolu_1', 'ok')), emit(assistant('msg_2', { type: 'text', text: 'Done.' })),
      emit(result()), emit(idle()), { kind: 'awaitInterrupt' },
    ] };
    const { driver, seen } = makeDriver(new FakeTransport(f));
    const removed: string[] = [];
    driver.events.on('messageRemoved', (r) => removed.push(r.id));
    await driver.start(startOpts);
    await driver.send({ text: 'run' });
    await until(() => hasToolUse(seen), 'tool use');
    const q = await driver.send({ text: 'lost note' });
    await until(() => seen.messages.some((m) => m.id === 'msg_2'), 'answer');
    expect(driver.status).toBe('working');
    await new Promise((r) => setTimeout(r, 3300));
    expect(driver.status).toBe('done');
    expect(removed).toEqual([q.messageId]);
    await driver.stop();
  }, 8000);
});

describe('ClaudeDriver reorderQueued (ticket 340)', () => {
  const setup = async (cancelResult = true) => {
    const t = new FakeTransport(gated(cancelResult));
    const { driver, seen } = makeDriver(t);
    const removed: string[] = [];
    const queuedSeen: Array<{ id: string; text: string }> = [];
    driver.events.on('messageRemoved', (r) => removed.push(r.id));
    driver.events.on('message', (m) => { if (m.queued) queuedSeen.push({ id: m.id, text: m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('') }); });
    await driver.start(startOpts);
    await driver.send({ text: 'run it' });
    await until(() => hasToolUse(seen), 'tool use');
    const a = await driver.send({ text: 'A' });
    const b = await driver.send({ text: 'B' });
    const c = await driver.send({ text: 'C' });
    return { t, driver, removed, queuedSeen, a: a.messageId, b: b.messageId, c: c.messageId };
  };

  it('withdraws from the first message that moves and pushes them again in the new order (new ids, same words)', async () => {
    const { t, driver, removed, queuedSeen, a, b, c } = await setup();
    queuedSeen.length = 0;
    const r = await driver.reorderQueued([c, a, b]);
    expect(removed).toEqual([a, b, c]);
    expect(t.last.calls.filter((x) => x.method === 'cancelAsyncMessage').map((x) => x.args[0])).toEqual([a, b, c]);
    expect(queuedSeen.map((q) => q.text)).toEqual(['C', 'A', 'B']);
    expect(r.order).toEqual(queuedSeen.map((q) => q.id));
    expect(r.read).toEqual([]);
    t.last.openGate();
    await until(() => t.last.inputs.length >= 7, 'inputs');
    expect(t.last.inputs.slice(4).map(inputText)).toEqual(['C', 'A', 'B']);
    expect(t.last.inputs.slice(4).map((m) => (m as { priority?: string }).priority)).toEqual(['next', 'next', 'next']);
    await driver.stop();
  });

  it('only the tail from the first change is touched', async () => {
    const { t, driver, removed, a, b, c } = await setup();
    const r = await driver.reorderQueued([a, c, b]);
    expect(removed).toEqual([b, c]);
    expect(t.last.calls.filter((x) => x.method === 'cancelAsyncMessage').map((x) => x.args[0])).toEqual([b, c]);
    expect(r.order[0]).toBe(a);
    expect(r.order).toHaveLength(3);
    await driver.stop();
  });

  it('the same order changes nothing', async () => {
    const { t, driver, removed, a, b, c } = await setup();
    const r = await driver.reorderQueued([a, b, c]);
    expect(r).toEqual({ order: [a, b, c], read: [] });
    expect(removed).toEqual([]);
    expect(t.last.calls.some((x) => x.method === 'cancelAsyncMessage')).toBe(false);
    await driver.stop();
  });

  it('a message the CLI already read is left alone and reported; nothing is dropped or pushed twice', async () => {
    const { t, driver, removed, queuedSeen, a, b, c } = await setup(false);
    queuedSeen.length = 0;
    const r = await driver.reorderQueued([c, b, a]);
    expect(r.read).toEqual([a, b, c]);
    expect(removed).toEqual([]);
    expect(queuedSeen).toEqual([]);
    expect(r.order).toEqual([a, b, c]);
    await driver.stop();
  });
});

/**
 * IDX-689 (Rahul, 28 Oct 02:43: "my queued message don't get fed"): one 8-minute shell command held a message sent with Send for the whole
 * command. 'next' is read only when the running tool calls finish (documented); Send now ('now' + human origin) moves the command to the
 * background and Claude reads the message in the same turn. Without the human origin the CLI treats 'now' as unattributed.
 */
describe('ClaudeDriver queued delivery (IDX-689)', () => {
  it('every message says the person typed it (origin human), the first and the queued ones', async () => {
    const t = new FakeTransport(gated());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'install it' });
    await until(() => hasToolUse(seen), 'tool use');
    await driver.send({ text: 'status and eta??' });
    await driver.send({ text: 'and now', now: true });
    t.last.openGate();
    await until(() => t.last.inputs.length >= 3, 'inputs');
    for (const m of t.last.inputs.slice(0, 3)) expect((m as { origin?: unknown }).origin).toEqual({ kind: 'human' });
    await driver.stop();
  });

  it('promoteQueued: the waiting message is withdrawn and pushed again as now (same words, new id), nothing interrupted', async () => {
    const t = new FakeTransport(gated());
    const { driver, seen } = makeDriver(t);
    const removed: string[] = [];
    const queued: Array<{ id: string; as: string | undefined }> = [];
    driver.events.on('messageRemoved', (r) => removed.push(r.id));
    driver.events.on('message', (m) => { if (m.queued) queued.push({ id: m.id, as: m.queuedAs }); });
    await driver.start(startOpts);
    await driver.send({ text: 'install it' });
    await until(() => hasToolUse(seen), 'tool use');
    const q = await driver.send({ text: 'status and eta??' });
    const r = await driver.promoteQueued(q.messageId);
    expect(r).not.toBe('read');
    expect(r).not.toBeNull();
    const id = (r as { id: string }).id;
    expect(id).not.toBe(q.messageId);
    expect(removed).toEqual([q.messageId]);
    expect(queued.at(-1)).toEqual({ id, as: 'now' });
    expect(t.last.calls.find((c) => c.method === 'cancelAsyncMessage')?.args).toEqual([q.messageId]);
    expect(t.last.calls.some((c) => c.method === 'interrupt')).toBe(false);
    t.last.openGate();
    await until(() => t.last.inputs.length >= 3, 'inputs');
    expect(t.last.inputs[2]).toMatchObject({ uuid: id, priority: 'now', origin: { kind: 'human' } });
    expect(inputText(t.last.inputs[2] as never)).toBe('status and eta??');
    // Already 'now': nothing to do.
    await expect(driver.promoteQueued(id)).resolves.toEqual({ id });
    await driver.stop();
  });

  it('promoteQueued: a message the CLI already took is left alone (read); an unknown one is null', async () => {
    const t = new FakeTransport(gated(false));
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'install it' });
    await until(() => hasToolUse(seen), 'tool use');
    const q = await driver.send({ text: 'status?' });
    await expect(driver.promoteQueued(q.messageId)).resolves.toBe('read');
    await expect(driver.promoteQueued('nope')).resolves.toBeNull();
    await driver.stop();
  });
});

/** IDX-1564: the CLI replays a queued message under a uuid of its own (seen around a compaction). */
const foreignReplay = (): Fixture => ({ name: 'foreign-replay', sdkVersion: v, steps: [
  { kind: 'awaitInput' }, emit(init()), { kind: 'replayInput', index: 0 },
  emit(assistant('msg_1', { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: bash })),
  { kind: 'awaitInput' }, emit(toolResult('toolu_1', 'ok')),
  emit(replay('also say BANANA', 'ffffffff-ffff-4fff-8fff-ffffffffffff')),
  emit(assistant('msg_2', { type: 'text', text: 'BANANA' })), emit(result()), emit(idle()), { kind: 'awaitInput' },
] });

describe('IDX-1564 a replay under another uuid still delivers the queued message', () => {
  it('the bubble becomes a normal row, so it cannot stay queued and Cancel has nothing "too late" to say', async () => {
    const t = new FakeTransport(foreignReplay());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'list files' });
    await until(() => hasToolUse(seen), 'tool use');
    const second = await driver.send({ text: 'also say BANANA' });
    await until(() => seen.messages.some((m) => m.id === second.messageId && m.queued === undefined), 'delivered row');
    await until(() => driver.status === 'done', 'done');
    expect(await driver.cancelQueued(second.messageId)).toBe(false);
    await driver.stop();
  });
});

/** ticket 1868: the CLI replays nothing while it compacts, so a message sent then had no turn to be "mid" of and was forgotten. */
const compacting = (): SDKMessage => ({ type: 'system', subtype: 'status', status: 'compacting', uuid: uuid(), session_id: SID }) as SDKMessage;
const duringCompact = (): Fixture => ({ name: 'during-compact', sdkVersion: v, steps: [
  { kind: 'awaitInput' }, emit(init()), emit(compacting()),
  { kind: 'awaitInput' }, emit(result()), { kind: 'awaitGate' },
  { kind: 'replayInput', index: 1 }, emit(assistant('msg_1', { type: 'text', text: 'BANANA' })), emit(result()), emit(idle()), { kind: 'awaitInput' },
] });

describe('ticket 1868: a message sent during /compact is kept', () => {
  const setup = async () => {
    const t = new FakeTransport(duringCompact());
    const { driver, seen } = makeDriver(t);
    const activity: string[] = [];
    driver.events.on('activity', (a) => activity.push(a.kind));
    await driver.start(startOpts);
    await driver.send({ text: '/compact' });
    await until(() => activity.includes('compacting'), 'compacting');
    const second = await driver.send({ text: 'and then this' });
    return { t, driver, seen, second: second.messageId };
  };

  it('is queued, and the chat stays working after the compaction result until it is answered', async () => {
    const { t, driver, seen, second } = await setup();
    expect(seen.messages.find((m) => m.id === second)?.queued).toBe(true);
    await until(() => t.last.calls.some((c) => c.method === 'getContextUsage'), 'result');
    expect(driver.status).toBe('working');
    expect(seen.statuses.map((s) => s.status)).not.toContain('done');
    t.last.openGate();
    await until(() => driver.status === 'done', 'done');
    expect(seen.messages.filter((m) => m.id === second).at(-1)?.queued).toBeUndefined();
    await driver.stop();
  });

  it('Stop can withdraw it (the host then gives it back to the box)', async () => {
    const { driver, second } = await setup();
    await expect(driver.cancelQueued(second)).resolves.toBe(true);
    await driver.stop();
  });

  it('a second send before the first is replayed is queued too', async () => {
    const t = new FakeTransport(gated());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'one' });
    const two = await driver.send({ text: 'two' });
    expect(seen.messages.find((m) => m.id === two.messageId)?.queued).toBe(true);
    await driver.stop();
  });

  it('a message sent after Stop survives the stopped turn\'s result', async () => {
    const f: Fixture = { name: 'stop-then-send', sdkVersion: v, steps: [
      { kind: 'awaitInput' }, emit(init()), { kind: 'replayInput', index: 0 },
      emit(assistant('msg_1', { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: bash })),
      { kind: 'awaitInput' }, emit(result()), { kind: 'awaitGate' }, { kind: 'awaitInput' },
    ] };
    const t = new FakeTransport(f);
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'run it' });
    await until(() => hasToolUse(seen), 'tool use');
    await driver.interrupt();
    await driver.send({ text: 'do this instead' });
    await until(() => t.last.calls.some((c) => c.method === 'getContextUsage'), 'result');
    expect(driver.status).toBe('working');
    await driver.stop();
  });
});
