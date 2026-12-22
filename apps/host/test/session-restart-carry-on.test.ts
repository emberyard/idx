import { afterEach, describe, expect, it, vi } from 'vitest';
import { PERF, RESTART_RESUME } from '@idx/protocol/config';
import type { HostSettings, Message } from '@idx/protocol/schemas';
import { makeSessionEnv, type SessionEnv, pausedMessages } from './session-env.js';

// Ticket 1382: chats that were working when the app stopped carry on by themselves after it is back (on by default, every permission
// mode), with invisible limits: the note once, never a chat stopped by you, failed, stale, or caught in a crash loop; queued messages go after.
let env: SessionEnv;
let settings: Partial<HostSettings> = {};
const make = (o: Parameters<typeof makeSessionEnv>[0] = {}) => {
  settings = {};
  env = makeSessionEnv({ holdPrefix: '!hold', settings: { get: () => ({ sandboxCleanupDays: 0, ...settings }) as HostSettings }, ...o });
  // Every send starts a turn-start `git status` (a real subprocess), and stopAll waits for it. Under load that wait, not anything
  // restart does, ate the 5 s test limit. This file is about carrying chats on, not diffs, so the turn snapshot is left out here.
  env.sessions.snapshots.beginTurn = () => undefined;
  return env;
};
afterEach(async () => { vi.useRealTimers(); await env.sessions.stopAll(); env.cleanup(); });

const sends = (): string[] => env.made.flatMap((d) => d.calls.filter((c) => c.method === 'send').map((c) => (c.args[0] as { text: string }).text));
const notes = (): string[] => sends().filter((t) => t.startsWith(RESTART_RESUME.noteStart));
const restartRow = (id: string) => env.sessions.messages(id).messages.filter((m) => m.parts.some((p) => p.type === 'notice' && p.kind === 'restarted')).at(-1)?.parts[0];
/** The next launch: the snapshot and settling, then the carry-on pass (its waits recorded instead of slept). */
const waits: number[] = [];
const launch = async (projects = new Set([env.projectId]), first: string[] = []) => {
  env.sessions.settleOrphans();
  (env.sessions.restart as unknown as { p: { sleep(ms: number): Promise<void> } }).p.sleep = async (ms) => { waits.push(ms); };
  return env.sessions.restart.autoContinue(projects, { first });
};

const userRow = (sessionId: string, text: string, ts: number): Message => ({ id: `t-${ts}-${text.length}`, sessionId, role: 'user', ts: env.deps.now() + ts, parts: [{ type: 'text', text }] });

async function quitMidTurn(text = '!hold build it') {
  const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
  await env.sessions.send(s.id, { text });
  expect(env.sessions.get(s.id).status).toBe('working');
  await env.sessions.stopAll();
  return s;
}

describe('ticket 1382: on by default', () => {
  it('fresh settings (nothing stored): a working chat carries on by itself; its line says so; the window gets one notice', async () => {
    const carried: string[][] = [];
    make({ autoReply: true });
    const s = await quitMidTurn();
    (env.sessions.restart as unknown as { p: { carriedOn(ids: readonly string[]): void } }).p.carriedOn = (ids) => { carried.push([...ids]); };
    expect(await launch()).toEqual([s.id]);
    expect(notes()).toHaveLength(1);
    expect(env.sessions.get(s.id).restartInterrupt).toBeUndefined();
    expect(restartRow(s.id)).toMatchObject({ title: RESTART_RESUME.copy.continuedRow, detail: RESTART_RESUME.copy.continuedAuto });
    expect(carried).toEqual([[s.id]]);
  });

  // Ticket 1384: the chat's agent was uninstalled between runs. It is not carried on (no note, no start), and its mark stays for Continue.
  it('a working chat whose agent is not installed now is not carried on; the first look is waited for', async () => {
    let known = false;
    make({ autoReply: true });
    const s = await quitMidTurn();
    const p = (env.sessions.restart as unknown as { p: { agentGone(x: unknown): boolean; agentsKnown(): Promise<void> } }).p;
    p.agentsKnown = async () => { known = true; };
    p.agentGone = () => known;
    expect(await launch()).toEqual([]);
    expect(notes()).toHaveLength(0);
    expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ was: 'working' });
    // Installed again: the next launch carries it on.
    p.agentGone = () => false;
    expect(await launch()).toEqual([s.id]);
  });

  it('explicit Off (global) stays off; a per-project Off stays off while the rest carry on', async () => {
    make({ autoReply: true });
    settings = { autoContinueInterrupted: false };
    const s = await quitMidTurn();
    expect(await launch()).toEqual([]);
    expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ was: 'working', held: 'off' });
    settings = { autoContinueByProject: { [env.projectId]: false } };
    expect(await launch()).toEqual([]);
    expect(notes()).toHaveLength(0);
  });

  it('Run without asking and Auto chats carry on with no per-project On', async () => {
    make({ autoReply: true });
    const a = await quitMidTurn();
    env.deps.db.prepare("UPDATE sessions SET permission_mode = 'bypass' WHERE id = ?").run(a.id);
    const b = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.deps.db.prepare("UPDATE sessions SET permission_mode = 'auto', status = 'working' WHERE id = ?").run(b.id);
    env.deps.db.prepare("UPDATE sessions SET restart_interrupt = NULL WHERE id = ?").run(b.id);
    env.sessions.snapshotRunState();
    expect((await launch()).sort()).toEqual([a.id, b.id].sort());
    expect(notes()).toHaveLength(2);
  });

  it('a chat waiting on an approval is asked again, never answered: no note, the request stays open', async () => {
    make({ autoReply: true, permissionPrefix: '!ask' });
    const w = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.lastDriver().requestPermission({ id: 'p1', tool: 'Bash' });
    env.sessions.snapshotRunState();
    await env.sessions.stopAll();
    expect(await launch()).toEqual([]);
    expect(notes()).toHaveLength(0);
    expect(env.sessions.get(w.id).restartInterrupt).toMatchObject({ was: 'waiting' });
    expect(env.sessions.get(w.id).restartInterrupt?.held).toBeUndefined();
    expect(env.sessions.messages(w.id).pendingPermissions.map((p) => p.id)).toEqual(['p1']);
    expect(restartRow(w.id)).toMatchObject({ detail: RESTART_RESUME.copy.rowWaiting });
  });
});

describe('ticket 1382: the note once', () => {
  it('two carry-on passes and a Continue at the same time send the note once', async () => {
    make({ autoReply: true });
    const s = await quitMidTurn();
    env.sessions.settleOrphans();
    vi.useFakeTimers();
    const p1 = env.sessions.restart.autoContinue(new Set([env.projectId]));
    const p2 = env.sessions.restart.autoContinue(new Set([env.projectId]));
    await vi.advanceTimersByTimeAsync(RESTART_RESUME.autoContinueDelayMs);
    const manual = env.sessions.continueAfterRestart(s.id).catch(() => ({ sent: false }));
    await vi.advanceTimersByTimeAsync(RESTART_RESUME.autoContinueSpacingMs * 4);
    const [a, b, c] = await Promise.all([p1, p2, manual]);
    expect([...a, ...b, ...(c.sent ? [s.id] : [])]).toEqual([s.id]);
    expect(notes()).toHaveLength(1);
  });
});

describe('ticket 1382: limits', () => {
  it('crash loop: a 4th start inside 10 minutes carries nothing on; the line says why and Continue stays', async () => {
    make({ autoReply: true });
    const s = await quitMidTurn();
    for (let i = 0; i < 4; i++) env.sessions.restart.noteLaunch();
    expect(await launch()).toEqual([]);
    expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ was: 'working', held: 'app-loop' });
    expect(notes()).toHaveLength(0);
    expect((await env.sessions.continueAfterRestart(s.id)).sent).toBe(true); // Continue still works
  });

  it('the same chat carried on twice with no new reply is not carried on a third time', async () => {
    // the note starts a tool call that never finishes: each carry-on dies before a completed step
    make({ autoReply: false, configure: (d) => { Object.assign(d, { holdMatch: 'Please resume the task' }); } });
    const s = await quitMidTurn();
    expect(await launch()).toEqual([s.id]);
    await env.sessions.stopAll();
    expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ was: 'working' });
    env.tick(60_000);
    expect(await launch()).toEqual([s.id]);
    await env.sessions.stopAll();
    env.tick(60_000);
    expect(await launch()).toEqual([]);
    expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ held: 'chat-loop' });
    expect(notes()).toHaveLength(2);
  });

  it('a reply in between resets the count', async () => {
    make({ autoReply: true });
    const s = await quitMidTurn();
    for (let i = 0; i < 3; i++) {
      env.tick(60_000);
      expect(await launch()).toEqual([s.id]); // the note gets a reply each time: progress
      env.tick(60_000);
      await env.sessions.send(s.id, { text: '!hold more' });
      await env.sessions.stopAll();
    }
    expect(notes()).toHaveLength(3);
  });

  it('stale: last activity before the restart more than 24 h ago is not carried on', async () => {
    make({ autoReply: true });
    const s = await quitMidTurn();
    const mark = env.sessions.get(s.id).restartInterrupt!;
    env.deps.db.prepare('UPDATE sessions SET restart_interrupt = ? WHERE id = ?').run(JSON.stringify({ ...mark, last: env.deps.now() - RESTART_RESUME.autoContinueWindowMs - 60_000 }), s.id);
    expect(await launch()).toEqual([]);
    expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ held: 'stale' });
  });

  it('a chat you stopped is not carried on, even when its status was left working', async () => {
    make({ autoReply: false });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold build it' });
    await env.sessions.interrupt(s.id);
    expect(env.sessions.messages(s.id).messages.some((m) => m.parts.some((p) => p.type === 'notice' && p.kind === 'stopped'))).toBe(true);
    await env.sessions.stopAll();
    env.deps.db.prepare("UPDATE sessions SET status = 'working', restart_interrupt = NULL WHERE id = ?").run(s.id); // the stop's status write was lost
    expect(await launch()).toEqual([]);
    expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ held: 'stopped' });
    expect(notes()).toHaveLength(0);
  });

  it('a chat that failed before the restart is not marked and not carried on', async () => {
    make({ autoReply: true });
    const s = await quitMidTurn();
    env.deps.db.prepare("UPDATE sessions SET status = 'error', restart_interrupt = NULL WHERE id = ?").run(s.id);
    expect(await launch()).toEqual([]);
    expect(env.sessions.get(s.id).restartInterrupt).toBeUndefined();
  });

  it('order and width: the chat on screen first, then the most recent; two start at once', async () => {
    make({ autoReply: true });
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
      await env.sessions.send(s.id, { text: '!hold go' });
      ids.push(s.id);
      env.tick(1_000);
    }
    await env.sessions.stopAll();
    const order: string[] = [];
    let live = 0, most = 0;
    const spy = vi.spyOn(env.sessions, 'send').mockImplementation(async (id) => {
      order.push(id); live++; most = Math.max(most, live);
      await new Promise((r) => setTimeout(r, 20));
      live--;
      return { messageId: `m-${id}` };
    });
    await launch(new Set([env.projectId]), [ids[0]!]);
    spy.mockRestore();
    expect(order[0]).toBe(ids[0]); // the chat on screen first
    expect(order.slice(1)).toEqual([ids[2], ids[1]]); // then the most recent
    expect(most).toBe(PERF.eagerResumeConcurrency); // two at once
    expect(waits[0]).toBe(RESTART_RESUME.autoContinueDelayMs);
  });
});

describe('ticket 1382: queued messages survive the restart', () => {
  it('Claude: a message queued during the reply goes after the carried-on reply, in order (its own transcript shows it was not read)', async () => {
    make({ autoReply: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    vi.spyOn(env.sessions, 'transcriptMessages').mockResolvedValue({ available: true, messages: [userRow(s.id, '!hold build it', 0)] });
    await env.sessions.send(s.id, { text: '!hold build it' });
    await env.sessions.send(s.id, { text: 'then add tests' });
    await env.sessions.send(s.id, { text: 'and update the docs' });
    expect(env.sessions.messages(s.id).messages.filter((m) => m.queued).length).toBe(2);
    await env.sessions.stopAll();
    env.sessions.settleOrphans();
    // still shown as queued after the launch, nothing handed back to the box
    expect(env.sessions.messages(s.id).messages.filter((m) => m.queued).map((m) => (m.parts[0] as { text: string }).text)).toEqual(['then add tests', 'and update the docs']);
    expect(pausedMessages(env.sessions, s.id)).toEqual([]);
    vi.useFakeTimers();
    const p = env.sessions.restart.autoContinue(new Set([env.projectId]));
    await vi.advanceTimersByTimeAsync(RESTART_RESUME.autoContinueDelayMs + RESTART_RESUME.autoContinueSpacingMs * 4);
    await p;
    await vi.advanceTimersByTimeAsync(1_000);
    vi.useRealTimers();
    const mine = () => env.lastDriver().calls.filter((c) => c.method === 'send').map((c) => (c.args[0] as { text: string }).text);
    await vi.waitFor(() => expect(mine()).toEqual([expect.stringContaining(RESTART_RESUME.noteStart), 'then add tests']));
    expect(env.sessions.messages(s.id).messages.filter((m) => m.queued).length).toBe(1); // the last one waits for that reply to end
    env.lastDriver().setStatus({ status: 'idle' });
    await vi.waitFor(() => expect(mine()).toEqual([expect.stringContaining(RESTART_RESUME.noteStart), 'then add tests', 'and update the docs']));
  });

  it('Gemini (held by the app): the same', async () => {
    make({ autoReply: false, gemini: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    await env.sessions.send(s.id, { text: '!hold build it' });
    await env.sessions.send(s.id, { text: 'then add tests' });
    await env.sessions.stopAll();
    env.sessions.settleOrphans();
    vi.useFakeTimers();
    const p = env.sessions.restart.autoContinue(new Set([env.projectId]));
    await vi.advanceTimersByTimeAsync(RESTART_RESUME.autoContinueDelayMs + RESTART_RESUME.autoContinueSpacingMs * 4);
    expect(await p).toEqual([s.id]);
    vi.useRealTimers();
    expect(sends().at(-1)).toEqual(expect.stringContaining(RESTART_RESUME.noteStart)); // the note went first, ahead of the held message
    env.lastDriver().setStatus({ status: 'working' }); // the reply to the note runs, then ends
    env.lastDriver().setStatus({ status: 'idle' });
    await vi.waitFor(() => expect(sends().at(-1)).toBe('then add tests'));
  });

  it('a chat that is not carried on gets its queued messages back in the message box (as before)', async () => {
    make({ autoReply: true });
    settings = { autoContinueInterrupted: false };
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold build it' });
    await env.sessions.send(s.id, { text: 'then add tests' });
    await env.sessions.stopAll();
    expect(await launch()).toEqual([]);
    expect(pausedMessages(env.sessions, s.id)[0]?.messages.map((m) => m.text)).toEqual(['then add tests']);
  });
});

describe('review K-6: a queued message the agent already read is never sent twice', () => {
  async function queuedAtCrash() {
    make({ autoReply: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold build it' });
    await env.sessions.send(s.id, { text: 'then add tests' });
    await env.sessions.stopAll();
    return s;
  }

  it('read by the agent (in its own transcript): dropped from the queue, not sent, not handed back', async () => {
    const s = await queuedAtCrash();
    vi.spyOn(env.sessions, 'transcriptMessages').mockResolvedValue({ available: true, messages: [userRow(s.id, '!hold build it', 0), userRow(s.id, 'then add tests', 60_000)] });
    expect(await launch()).toEqual([s.id]);
    expect(sends().filter((t) => t === 'then add tests')).toHaveLength(1); // the one send before the crash, never a second
    expect(env.sessions.messages(s.id).messages.filter((m) => m.queued)).toHaveLength(0);
    expect(pausedMessages(env.sessions, s.id)).toEqual([]);
  });

  it('cannot tell (transcript not readable): that message goes back to the message box, not sent', async () => {
    const s = await queuedAtCrash();
    vi.spyOn(env.sessions, 'transcriptMessages').mockResolvedValue({ available: false, messages: [] });
    expect(await launch()).toEqual([s.id]);
    expect(sends().filter((t) => t === 'then add tests')).toHaveLength(1);
    expect(pausedMessages(env.sessions, s.id)[0]?.messages.map((m) => m.text)).toEqual(['then add tests']);
  });
});

describe('review K-1, K-2, K-5', () => {
  it('R1 (regression): Stop pressed, the agent has not answered it, the app quits: never carried on', async () => {
    make({ autoReply: false });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold deploy it' });
    env.lastDriver().interrupt = async () => { /* the agent has not answered the Stop yet */ };
    await env.sessions.interrupt(s.id);
    expect(env.sessions.get(s.id).status).toBe('working');
    env.sessions.snapshotRunState();
    await env.sessions.stopAll();
    expect(await launch()).toEqual([]);
    expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ held: 'stopped' });
    expect(notes()).toHaveLength(0);
  });

  it('a new reply after a Stop clears it: that chat carries on at the next restart', async () => {
    make({ autoReply: false });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold deploy it' });
    await env.sessions.interrupt(s.id);
    await env.sessions.send(s.id, { text: '!hold go on' });
    await env.sessions.stopAll();
    expect(await launch()).toEqual([s.id]);
  });

  it('the note says not to repeat a command that may already have run, and is sent once', async () => {
    expect(RESTART_RESUME.note).toMatch(/Before you repeat a push, deploy, migration, delete, reset or message sent, check that it did not already run/);
    make({ autoReply: true });
    await quitMidTurn();
    await launch();
    await launch();
    expect(notes()).toHaveLength(1);
  });

  it('K-5: a chat whose account is at its usage limit is left to the limit-reset flow, and says why', async () => {
    make({ autoReply: true });
    const s = await quitMidTurn();
    (env.sessions as unknown as { deps: { accountAtLimit(id: string): boolean } }).deps.accountAtLimit = () => true;
    expect(await launch()).toEqual([]);
    expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ held: 'limit' });
    expect(notes()).toHaveLength(0);
  });
});

describe('ticket 1382: per agent', () => {
  for (const kind of ['gemini', 'grok'] as const) {
    it(`chat view: ${kind} is resumed and carried on like Claude`, async () => {
      make({ autoReply: false, gemini: true, grok: true });
      const s = await env.sessions.create({ projectId: env.projectId, kind });
      await env.sessions.send(s.id, { text: '!hold go' });
      await env.sessions.stopAll();
      expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ was: 'working' });
      expect(await launch()).toEqual([s.id]);
      expect(env.lastDriver().calls.map((c) => c.method)).toContain('resume'); // the saved chat is reopened, not a new one
      expect(notes()).toHaveLength(1);
    });
  }

  it('DeepSeek Harness cannot reopen a chat: not carried on, and the line says so (Continue stays)', async () => {
    make({ autoReply: true });
    const d = await quitMidTurn();
    env.deps.db.prepare("UPDATE sessions SET kind = 'dsh' WHERE id = ?").run(d.id);
    expect(await launch()).toEqual([]);
    expect(env.sessions.get(d.id).restartInterrupt).toMatchObject({ was: 'working', held: 'no-resume' });
  });
});
