import { afterEach, describe, expect, it } from 'vitest';
import { SENDING, sendingCopy } from '@idx/protocol/config';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

const sessionEvents = () => env.eventsOf('session.event').map((e) => e.event);
const sends = () => env.lastDriver().calls.filter((c) => c.method === 'send').map((c) => c.args[0]);
const queuedIn = (id: string) => env.sessions.messages(id).messages.filter((m) => m.queued);
const text = (m: { parts: Array<{ type: string; text?: string }> }) => m.parts.map((p) => p.text ?? '').join('');

describe('IDX-199 Send / Send now / Redirect on a Claude chat', () => {
  it('Send folds into the running turn: the driver gets a plain send, the message shows queued, and it is persisted until read', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold build it' });
    const { messageId } = await env.sessions.send(s.id, { text: 'also check the tests' });
    expect(sends()[1]).toEqual({ text: 'also check the tests' });
    const q = queuedIn(s.id);
    expect(q).toHaveLength(1);
    expect(q[0]).toMatchObject({ id: messageId, queued: true, queuedAs: 'next', heldBy: 'cli' });
    // Survives a reload of the window: it is still reported as waiting.
    expect(env.sessions.messages(s.id).messages.at(-1)?.id).toBe(messageId);
    await env.sessions.interrupt(s.id); // IDX-948: a Stop takes the CLI's own queue back; it does not run after the stop
    expect(queuedIn(s.id)).toHaveLength(0);
    expect(env.sessions.messages(s.id).messages.filter((m) => m.role === 'user').map(text)).toEqual(['!hold build it']);
    expect(env.sessions.takeReturned(s.id)[0]!.messages.map((m) => m.text)).toEqual(['also check the tests']);
  });

  it('Send now maps to the contract `now` flag; the turn is cut and the message is read next, with nothing left waiting', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold build it' });
    await env.sessions.send(s.id, { text: 'change of plan', delivery: 'now' });
    expect(sends()[1]).toEqual({ text: 'change of plan', now: true });
    expect(queuedIn(s.id)).toHaveLength(0);
    expect(env.sessions.get(s.id).status).toBe('done');
    // A cut turn is not a "Stopped by you" turn.
    expect(env.sessions.messages(s.id).messages.some((m) => m.parts.some((p) => p.type === 'notice' && p.kind === 'stopped'))).toBe(false);
  });

  it('Redirect still stops first and sends a plain message', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold one' });
    await env.sessions.send(s.id, { text: 'stop that', delivery: 'redirect' });
    expect(sends()[1]).toEqual({ text: 'stop that', redirect: true });
  });

  it('a stopped chat is resumed first, then the message is sent (no queue needed)', async () => {
    env = makeSessionEnv({ autoReply: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: 'hello' });
    await env.sessions.stopAll();
    expect(env.sessions.isLive(s.id)).toBe(false);
    await env.sessions.send(s.id, { text: 'back again', delivery: 'now' });
    expect(env.sessions.isLive(s.id)).toBe(true);
    expect(env.made.length).toBeGreaterThan(1);
    expect(sends()).toEqual([{ text: 'back again', now: true }]);
  });

  it('the CLI refuses the message: the error reaches the caller (the composer puts the text back) and nothing stays waiting', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold build it' });
    env.lastDriver().send = async () => { throw new Error('pipe closed'); };
    await expect(env.sessions.send(s.id, { text: 'will fail', delivery: 'now' })).rejects.toThrow('pipe closed');
    expect(queuedIn(s.id)).toHaveLength(0);
    expect(env.sessions.takeReturned()).toEqual([]);
  });
});

describe('IDX-199 a message typed while an approval or a question is waiting', () => {
  it('Send anyway queues it, approves nothing, and the agent reads it right after the user answers', async () => {
    env = makeSessionEnv({ permissionPrefix: '!perm' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!perm rm -rf build' });
    expect(env.sessions.get(s.id).status).toBe('needs_you');
    const pending = env.sessions.messages(s.id).pendingPermissions;
    expect(pending).toHaveLength(1);
    await env.sessions.send(s.id, { text: 'actually use the cache folder' });
    // Typing is not an answer: the card is still open and was not approved.
    expect(env.sessions.messages(s.id).pendingPermissions).toHaveLength(1);
    expect(env.lastDriver().calls.some((c) => c.method === 'answerPermission')).toBe(false);
    expect(env.sessions.get(s.id).status).toBe('needs_you');
    expect(queuedIn(s.id)).toHaveLength(1);
    await env.sessions.answerPermission(s.id, pending[0]!.id, 'deny');
    expect(queuedIn(s.id)).toHaveLength(0);
    expect(env.sessions.messages(s.id).messages.filter((m) => m.role === 'user').map(text)).toEqual(['!perm rm -rf build', 'actually use the cache folder']);
  });

  it('Send now with an approval open dismisses the card (cancelled, never allowed) and sends the message next', async () => {
    env = makeSessionEnv({ permissionPrefix: '!perm' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!perm rm -rf build' });
    const pid = env.sessions.messages(s.id).pendingPermissions[0]!.id;
    await env.sessions.send(s.id, { text: 'skip it', delivery: 'now' });
    expect(env.sessions.messages(s.id).pendingPermissions).toHaveLength(0);
    expect(env.sessions.get(s.id).status).toBe('done');
    const after = env.sessions.messages(s.id);
    expect(after.messages.filter((m) => m.role === 'user').map(text)).toEqual(['!perm rm -rf build', 'skip it']);
    expect(env.lastDriver().calls.some((c) => c.method === 'answerPermission')).toBe(false);
    expect(pid).toBeTruthy();
  });

  it('a question works the same: the text waits as a queued message until the question is answered', async () => {
    env = makeSessionEnv({ permissionPrefix: '!perm' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!perm go' });
    env.lastDriver().requestPermission({ id: 'q1', tool: 'AskUserQuestion', isQuestion: true, input: { questions: [{ question: 'Which folder?', options: [] }] } });
    await env.sessions.send(s.id, { text: 'the cache one' });
    expect(queuedIn(s.id)).toHaveLength(1);
    expect(env.sessions.messages(s.id).pendingPermissions.map((p) => p.id)).toContain('q1');
  });
});

describe('IDX-199 Gemini cannot take a message mid-turn: IDX holds it, honestly', () => {
  async function working() {
    env = makeSessionEnv({ holdPrefix: '!hold', gemini: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    await env.sessions.send(s.id, { text: '!hold long job' });
    expect(env.sessions.get(s.id).status).toBe('working');
    return s;
  }

  it('Enter holds the message in IDX: the driver is not touched, the bubble says IDX holds it, and it is persisted', async () => {
    const s = await working();
    const { messageId } = await env.sessions.send(s.id, { text: 'and then this' });
    // ticket 1836: the chat's first message also carries the hidden project context; only the text matters here.
    expect(sends()).toEqual([expect.objectContaining({ text: '!hold long job' })]);
    expect(sends()).toHaveLength(1);
    expect(queuedIn(s.id)).toEqual([expect.objectContaining({ id: messageId, queued: true, heldBy: 'host' })]);
    expect(env.sessions.get(s.id).status).toBe('working');
  });

  it('Send now is refused with the reason; nothing is held and nothing is faked as sent', async () => {
    const s = await working();
    await expect(env.sessions.send(s.id, { text: 'now!', delivery: 'now' })).rejects.toMatchObject({ code: RpcErrorCode.Conflict, message: sendingCopy('gemini').nowRefused });
    expect(queuedIn(s.id)).toHaveLength(0);
    expect(sends()).toHaveLength(1);
  });

  it('the held messages go out one at a time, in order, when the turn ends', async () => {
    const s = await working();
    await env.sessions.send(s.id, { text: 'first held' });
    await env.sessions.send(s.id, { text: 'second held' });
    env.events.length = 0;
    env.lastDriver().setStatus({ status: 'idle' }); // the turn ends
    await new Promise((r) => setTimeout(r, 20));
    expect(sends().map((x) => (x as { text: string }).text)).toEqual(['!hold long job', 'first held']);
    expect(sessionEvents().filter((e) => e.type === 'message_removed')).toHaveLength(1);
    // The fake agent is idle again after the first; the second goes when that turn ends.
    env.lastDriver().setStatus({ status: 'done', attention: 'done' });
    await new Promise((r) => setTimeout(r, 20));
    expect(sends().map((x) => (x as { text: string }).text)).toEqual(['!hold long job', 'first held', 'second held']);
    expect(queuedIn(s.id)).toHaveLength(0);
  });

  it('a held message can be withdrawn (X) and never goes out', async () => {
    const s = await working();
    const { messageId } = await env.sessions.send(s.id, { text: 'changed my mind' });
    expect(await env.sessions.cancelQueued(s.id, messageId)).toEqual({ cancelled: true });
    env.lastDriver().setStatus({ status: 'done', attention: 'done' });
    await new Promise((r) => setTimeout(r, 20));
    expect(sends().map((x) => (x as { text: string }).text)).toEqual(['!hold long job']);
  });

  it('Redirect on Gemini stops the turn and sends; held messages wait for that new turn, never in front of it', async () => {
    const s = await working();
    await env.sessions.send(s.id, { text: 'held one' });
    await env.sessions.send(s.id, { text: 'go this way instead', delivery: 'redirect' });
    expect(sends().map((x) => (x as { text: string }).text)).toEqual(['!hold long job', 'go this way instead']);
    env.lastDriver().setStatus({ status: 'done', attention: 'done' });
    await new Promise((r) => setTimeout(r, 20));
    expect(sends().map((x) => (x as { text: string }).text)).toEqual(['!hold long job', 'go this way instead', 'held one']);
  });

  it('the agent refuses the held message when its turn ends: it comes back with the reason, with whatever was behind it', async () => {
    const s = await working();
    await env.sessions.send(s.id, { text: 'will be refused' });
    await env.sessions.send(s.id, { text: 'behind it' });
    const d = env.lastDriver();
    const real = d.send.bind(d);
    d.send = async (input) => { if (input.text === 'will be refused') throw new Error('agent is gone'); return real(input); };
    env.events.length = 0;
    d.setStatus({ status: 'done', attention: 'done' });
    await new Promise((r) => setTimeout(r, 20));
    expect(sessionEvents().filter((e) => e.type === 'message_returned')).toHaveLength(2);
    const back = env.sessions.takeReturned(s.id);
    expect(back).toHaveLength(1);
    expect(back[0]!.messages.map((m) => m.text)).toEqual(['will be refused', 'behind it']);
    expect(back[0]!.messages[0]!.reason).toMatch(/agent is gone/);
    expect(env.sessions.takeReturned()).toEqual([]);
  });
});

describe('IDX-839 a Stop is a real stop from every caller, and a quiet CLI says why', () => {
  async function geminiWorking() {
    env = makeSessionEnv({ holdPrefix: '!hold', gemini: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    await env.sessions.send(s.id, { text: '!hold long job' });
    return s;
  }

  it('a plain interrupt (the phone, a chat tool) hands what IDX held back to the box; nothing is sent after the Stop', async () => {
    const s = await geminiWorking();
    await env.sessions.send(s.id, { text: 'held one' });
    await env.sessions.send(s.id, { text: 'held two' });
    env.events.length = 0;
    await env.sessions.interrupt(s.id);
    await new Promise((r) => setTimeout(r, 20));
    expect(sends().map((x) => (x as { text: string }).text)).toEqual(['!hold long job']);
    expect(queuedIn(s.id)).toHaveLength(0);
    expect(sessionEvents().filter((e) => e.type === 'message_returned')).toHaveLength(2);
    const back = env.sessions.takeReturned(s.id);
    expect(back[0]!.messages.map((m) => [m.text, m.reason])).toEqual([['held one', SENDING.returned.stopped], ['held two', SENDING.returned.stopped]]);
    // A later turn end sends nothing either: the outbox is empty, not merely paused.
    env.lastDriver().setStatus({ status: 'done', attention: 'done' });
    await new Promise((r) => setTimeout(r, 20));
    expect(sends()).toHaveLength(1);
  });

  it("the window's Redirect (stop with redirect, then send): a held message waits for the new turn instead of going out and being cut", async () => {
    const s = await geminiWorking();
    await env.sessions.send(s.id, { text: 'held one' });
    await env.sessions.interrupt(s.id, true); // the turn ends here
    await new Promise((r) => setTimeout(r, 20));
    expect(sends().map((x) => (x as { text: string }).text)).toEqual(['!hold long job']); // not sent into the gap
    expect(queuedIn(s.id)).toHaveLength(1);
    await env.sessions.send(s.id, { text: 'go this way', delivery: 'redirect' });
    expect(sends().map((x) => (x as { text: string }).text)).toEqual(['!hold long job', 'go this way']);
    env.lastDriver().setStatus({ status: 'done', attention: 'done' });
    await new Promise((r) => setTimeout(r, 20));
    expect(sends().map((x) => (x as { text: string }).text)).toEqual(['!hold long job', 'go this way', 'held one']);
    expect(env.sessions.takeReturned()).toEqual([]);
  });

  it("the CLI's own note about a quiet turn reaches the chat as live activity (it used to be dropped)", async () => {
    await geminiWorking();
    env.events.length = 0;
    // Real drivers repeat `working` with a detail when a turn goes quiet (the fake's setStatus drops repeats, so emit as they do).
    env.lastDriver().events.emit('status', { status: 'working', detail: 'Still waiting on Gemini. It retries quietly when it is rate-limited.' });
    expect(sessionEvents().filter((e) => e.type === 'activity')).toEqual([
      expect.objectContaining({ type: 'activity', activity: { kind: 'note', text: 'Still waiting on Gemini. It retries quietly when it is rate-limited.' } }),
    ]);
    // A detail on a turn that is not running is not a live note.
    env.events.length = 0;
    env.lastDriver().events.emit('status', { status: 'done', detail: 'kept its model' });
    expect(sessionEvents().filter((e) => e.type === 'activity')).toEqual([]);
  });
});

describe('IDX-199 nothing typed while a turn runs is ever silently dropped', () => {
  it('the CLI dies with a message unread: it is handed back once, with a reason', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold build it' });
    const { messageId } = await env.sessions.send(s.id, { text: 'important: use staging', images: ['/tmp/a.png'] });
    env.events.length = 0;
    env.lastDriver().crash('claude exited with code 1');
    expect(sessionEvents().filter((e) => e.type === 'message_returned')).toEqual([{ type: 'message_returned', message: { id: messageId, text: 'important: use staging', images: ['/tmp/a.png'], reason: SENDING.returned.exited } }]);
    expect(queuedIn(s.id)).toHaveLength(0);
    expect(env.sessions.takeReturned(s.id)).toEqual([{ sessionId: s.id, messages: [{ id: messageId, text: 'important: use staging', images: ['/tmp/a.png'], reason: SENDING.returned.exited }] }]);
    expect(env.sessions.takeReturned(s.id)).toEqual([]);
  });

  it('the app quits with a message unread: after the restart it is handed back (host start settles it)', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold', gemini: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    await env.sessions.send(s.id, { text: '!hold long job' });
    await env.sessions.send(s.id, { text: 'held when the app quit' });
    await env.sessions.stopAll();
    env.sessions.settleOrphans();
    // Ticket 1382: it waits for the carry-on pass (a chat that carries on sends it after the note); a chat that does not gets it back.
    expect(env.sessions.takeReturned()).toEqual([]);
    await env.sessions.restart.autoContinue(new Set()); // its project did not reopen: not carried on
    const back = env.sessions.takeReturned();
    expect(back).toEqual([{ sessionId: s.id, messages: [expect.objectContaining({ text: 'held when the app quit', reason: SENDING.returned.restart })] }]);
    expect(env.sessions.takeReturned()).toEqual([]);
  });

  it('withdrawing a queued message is not a loss: no hand-back', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold build it' });
    const { messageId } = await env.sessions.send(s.id, { text: 'cancel me' });
    expect(await env.sessions.cancelQueued(s.id, messageId)).toEqual({ cancelled: true });
    expect(env.sessions.takeReturned()).toEqual([]);
    expect(queuedIn(s.id)).toHaveLength(0);
  });
});

describe('ticket 340: reorder the queued messages (only on request)', () => {
  it('an agent that holds them: the driver pushes them again in the new order; the transcript and the outbox follow; nothing is handed back', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold build it' });
    const a = (await env.sessions.send(s.id, { text: 'A' })).messageId;
    const b = (await env.sessions.send(s.id, { text: 'B' })).messageId;
    const c = (await env.sessions.send(s.id, { text: 'C' })).messageId;
    const done = await env.sessions.reorderQueued(s.id, [c, a, b]);
    expect(done.read).toEqual([]);
    expect(env.lastDriver().calls.find((x) => x.method === 'reorderQueued')?.args[0]).toEqual([c, a, b]);
    expect(queuedIn(s.id).map(text)).toEqual(['C', 'A', 'B']);
    expect(queuedIn(s.id).map((m) => m.id)).toEqual(done.order);
    expect(env.sessions.takeReturned()).toEqual([]); // moved, not lost
    const types = sessionEvents().map((e) => e.type);
    expect(types).toContain('message_removed');
  });

  it('a message the agent read meanwhile stays where it was and is reported', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold build it' });
    const a = (await env.sessions.send(s.id, { text: 'A' })).messageId;
    const b = (await env.sessions.send(s.id, { text: 'B' })).messageId;
    env.lastDriver().readOnReorder = [a];
    const done = await env.sessions.reorderQueued(s.id, [b, a]);
    expect(done.read).toEqual([a]);
    expect(env.sessions.takeReturned()).toEqual([]);
  });

  it('messages IDX itself holds (Gemini): the order is rewritten here and shown in the new order', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold', gemini: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    await env.sessions.send(s.id, { text: '!hold one' });
    const a = (await env.sessions.send(s.id, { text: 'A' })).messageId;
    const b = (await env.sessions.send(s.id, { text: 'B' })).messageId;
    const c = (await env.sessions.send(s.id, { text: 'C' })).messageId;
    const done = await env.sessions.reorderQueued(s.id, [b, c, a]);
    expect(done).toEqual({ order: [b, c, a], read: [] });
    expect(queuedIn(s.id).map(text)).toEqual(['B', 'C', 'A']);
    expect(env.sessions.takeReturned()).toEqual([]);
  });

  it('the same order changes nothing; a made-up id is ignored', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold build it' });
    const a = (await env.sessions.send(s.id, { text: 'A' })).messageId;
    const b = (await env.sessions.send(s.id, { text: 'B' })).messageId;
    expect(await env.sessions.reorderQueued(s.id, ['nope', a, b])).toEqual({ order: [a, b], read: [] });
    expect(env.lastDriver().calls.some((x) => x.method === 'reorderQueued')).toBe(false);
  });
});

describe('IDX-199 terminal handoff', () => {
  it('a chat open in a terminal refuses every kind of send with the same plain message', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    (env.sessions as unknown as { store: { setHandoff(id: string, h: { terminalId: string; since: number }): void } }).store.setHandoff(s.id, { terminalId: 't1', since: 1 });
    for (const delivery of ['queue', 'now', 'redirect'] as const) {
      await expect(env.sessions.send(s.id, { text: 'x', delivery })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    }
  });
});

describe('IDX-505 Grok queues a message itself: IDX sends it at once and never says Gemini', () => {
  async function working() {
    env = makeSessionEnv({ holdPrefix: '!hold', grok: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'grok' });
    await env.sessions.send(s.id, { text: '!hold long job' });
    expect(env.sessions.get(s.id).status).toBe('working');
    return s;
  }

  it('Enter goes straight to the driver (Grok queues it); the bubble is held by the CLI with its place in line, nothing is held by IDX', async () => {
    const s = await working();
    const first = await env.sessions.send(s.id, { text: 'and then this' });
    const second = await env.sessions.send(s.id, { text: 'and this' });
    expect(sends().map((x) => (x as { text: string }).text)).toEqual(['!hold long job', 'and then this', 'and this']);
    expect(queuedIn(s.id)).toEqual([
      expect.objectContaining({ id: first.messageId, heldBy: 'cli', queuePosition: 0 }),
      expect.objectContaining({ id: second.messageId, heldBy: 'cli', queuePosition: 1 }),
    ]);
  });

  it('Send now is refused with a Grok-only reason, nothing is sent', async () => {
    const s = await working();
    await expect(env.sessions.send(s.id, { text: 'now!', delivery: 'now' })).rejects.toMatchObject({ code: RpcErrorCode.Conflict, message: sendingCopy('grok').nowRefused });
    expect(sendingCopy('grok').nowRefused).not.toMatch(/Gemini|Claude|Cursor/);
    expect(sends()).toHaveLength(1);
  });

  it('Redirect reaches the driver as a redirect', async () => {
    const s = await working();
    await env.sessions.send(s.id, { text: 'go this way', delivery: 'redirect' });
    expect(sends()[1]).toMatchObject({ text: 'go this way', redirect: true });
  });

  it('IDX closed while Grok held a message in its queue: it comes back to the message box once, never sent twice', async () => {
    const s = await working();
    const { messageId } = await env.sessions.send(s.id, { text: 'queued in grok' });
    await env.sessions.stopAll();
    expect(env.sessions.settleOrphans()).toBeDefined();
    await env.sessions.restart.autoContinue(new Set()); // ticket 1382: not carried on, so it is handed back at the end of the pass
    const back = env.sessions.takeReturned(s.id);
    expect(back).toEqual([{ sessionId: s.id, messages: [expect.objectContaining({ id: messageId, text: 'queued in grok' })] }]);
    expect(env.sessions.takeReturned(s.id)).toEqual([]);
  });
});

describe('IDX-948 a plain Stop (the phone, a chat tool) also takes back what Claude and Grok queued themselves', () => {
  it('Claude: its next-step queue goes back to the box with the Stop reason; nothing is left to run', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold build it' });
    const a = (await env.sessions.send(s.id, { text: 'queued A' })).messageId;
    await env.sessions.send(s.id, { text: 'queued B' });
    await env.sessions.interrupt(s.id);
    await new Promise((r) => setTimeout(r, 20));
    expect(queuedIn(s.id)).toHaveLength(0);
    const back = env.sessions.takeReturned(s.id);
    expect(back[0]!.messages.map((m) => [m.text, m.reason])).toEqual([['queued A', SENDING.returned.stopped], ['queued B', SENDING.returned.stopped]]);
    expect(back[0]!.messages[0]!.id).toBe(a);
  });

  it('Grok: its own queue goes back too', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold', grok: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'grok' });
    await env.sessions.send(s.id, { text: '!hold long job' });
    await env.sessions.send(s.id, { text: 'queued in grok' });
    await env.sessions.interrupt(s.id);
    await new Promise((r) => setTimeout(r, 20));
    expect(queuedIn(s.id)).toHaveLength(0);
    const back = env.sessions.takeReturned(s.id);
    expect(back[0]!.messages.map((m) => [m.text, m.reason])).toEqual([['queued in grok', SENDING.returned.stopped]]);
  });

  it("a redirect is not a stop: Claude's queue is left alone", async () => {
    env = makeSessionEnv({ holdPrefix: '!hold' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold build it' });
    await env.sessions.send(s.id, { text: 'queued A' });
    await env.sessions.interrupt(s.id, true);
    expect(env.sessions.takeReturned(s.id)).toEqual([]);
  });
});

describe('IDX-1774 Retry after a refusal on an agent that takes one prompt at a time', () => {
  async function refused() {
    env = makeSessionEnv({ holdPrefix: '!hold', gemini: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    await env.sessions.send(s.id, { text: '!hold first' });
    env.lastDriver().setStatus({ status: 'error', detail: 'refused' }); // the turn ended with a refusal
    await new Promise((r) => setTimeout(r, 20));
    return s;
  }
  /** The agent takes a moment to accept a prompt (it reads pictures, builds the bundle) before it says Working. */
  function slowSend() {
    const d = env.lastDriver();
    const real = d.send.bind(d);
    let open = 0;
    let most = 0;
    d.send = async (input) => { open++; most = Math.max(most, open); try { await new Promise((r) => setTimeout(r, 30)); return await real(input); } finally { open-- } };
    return () => most;
  }

  it('two Retries at once never hand the agent two prompts side by side: the second waits as one queued message', async () => {
    const s = await refused();
    const most = slowSend();
    await Promise.all([env.sessions.send(s.id, { text: '!hold again' }), env.sessions.send(s.id, { text: '!hold again' })]);
    expect(most()).toBe(1);
    expect(sends().map((x) => (x as { text: string }).text)).toEqual(['!hold first', '!hold again']);
    expect(queuedIn(s.id)).toHaveLength(1);
  });

  it('a failed turn hands a held message back once and leaves no queued copy of it', async () => {
    const s = await refused();
    slowSend();
    await Promise.all([env.sessions.send(s.id, { text: '!hold again' }), env.sessions.send(s.id, { text: 'behind it' })]);
    env.events.length = 0;
    env.lastDriver().setStatus({ status: 'error', detail: 'refused again' });
    await new Promise((r) => setTimeout(r, 20));
    expect(queuedIn(s.id)).toHaveLength(0);
    expect(sessionEvents().filter((e) => e.type === 'message_removed')).toHaveLength(1);
    expect(sessionEvents().filter((e) => e.type === 'message_returned')).toHaveLength(1);
    expect(env.sessions.takeReturned(s.id)[0]!.messages.map((m) => m.text)).toEqual(['behind it']);
    expect(sends().map((x) => (x as { text: string }).text)).toEqual(['!hold first', '!hold again']);
  });
});
