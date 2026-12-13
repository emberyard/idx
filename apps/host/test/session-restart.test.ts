import { afterEach, describe, expect, it, vi } from 'vitest';
import { RESTART_RESUME } from '@idx/protocol/config';
import type { HostSettings } from '@idx/protocol/schemas';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

// IDX-422: a chat cut off by a restart is marked "Interrupted by restart"; Continue sends the note exactly once.
let env: SessionEnv;
let settings: Partial<HostSettings> = {};
const make = (o: Parameters<typeof makeSessionEnv>[0] = {}) => {
  settings = {};
  env = makeSessionEnv({ holdPrefix: '!hold', settings: { get: () => ({ sandboxCleanupDays: 0, ...settings }) as HostSettings }, ...o });
  return env;
};
afterEach(async () => { vi.useRealTimers(); await env.sessions.stopAll(); env.cleanup(); });

const notes = (): string[] => env.made.flatMap((d) => d.calls.filter((c) => c.method === 'send').map((c) => (c.args[0] as { text: string }).text)).filter((t) => t.startsWith(RESTART_RESUME.noteStart));
const noticeRows = (id: string) => env.sessions.messages(id).messages.filter((m) => m.parts.some((p) => p.type === 'notice' && p.kind === 'restarted'));

/** A chat mid-turn when the app quits: the quit path writes the snapshot, then the host stops everything. */
async function quitMidTurn() {
  const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
  await env.sessions.send(s.id, { text: '!hold build it' });
  expect(env.sessions.get(s.id).status).toBe('working');
  await env.sessions.stopAll();
  return s;
}

describe('IDX-422 marking', () => {
  it('quit mid-turn: the chat is marked working before the stop, and the next launch keeps the mark (once)', async () => {
    make();
    const s = await quitMidTurn();
    expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ was: 'working' });
    env.sessions.settleOrphans(); // the next launch
    expect(env.sessions.get(s.id).status).toBe('idle');
    expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ was: 'working' });
    env.sessions.settleOrphans(); // and again: never a second row
    expect(noticeRows(s.id)).toHaveLength(1);
  });

  it('crash: a chat stored as working with no driver is marked at launch, before it is settled to idle', async () => {
    make();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.stopAll();
    env.deps.db.prepare("UPDATE sessions SET status = 'working' WHERE id = ?").run(s.id);
    env.sessions.settleOrphans();
    expect(env.sessions.get(s.id)).toMatchObject({ status: 'idle', restartInterrupt: { was: 'working' } });
  });

  it('crash with the status not written: a recent chat whose transcript ends in a prompt with no reply is marked', async () => {
    make();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold build it' });
    await env.sessions.stopAll();
    // the user message is the last row; pretend the status write was lost
    env.deps.db.prepare("UPDATE sessions SET status = 'idle', restart_interrupt = NULL WHERE id = ?").run(s.id);
    env.deps.db.prepare("DELETE FROM messages WHERE session_id = ? AND role != 'user'").run(s.id);
    env.sessions.settleOrphans();
    expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ was: 'working' });
  });

  it('an idle chat with a finished reply, and a chat Stopped by you, are not marked', async () => {
    make({ autoReply: true });
    const a = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(a.id, { text: 'hello' });
    await env.sessions.stopAll();
    env.sessions.settleOrphans();
    expect(env.sessions.get(a.id).restartInterrupt).toBeUndefined();
    expect(noticeRows(a.id)).toHaveLength(0);
  });

  it('waiting on an approval at quit: marked as waiting; Continue is refused for a chat view (the stopped card asks again)', async () => {
    make({ permissionPrefix: '!ask' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.lastDriver().requestPermission({ id: 'p1', tool: 'Bash' });
    expect(env.sessions.get(s.id).status).toBe('needs_you');
    env.sessions.snapshotRunState();
    expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ was: 'waiting' });
    await expect(env.sessions.continueAfterRestart(s.id)).rejects.toThrow(/waiting for your answer/);
    expect(notes()).toHaveLength(0);
    expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ was: 'waiting' }); // refused, mark kept
  });

  it('a waiting chat whose request the resume already closed has nothing left to answer: Continue sends the note', async () => {
    make({ permissionPrefix: '!ask', autoReply: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.lastDriver().requestPermission({ id: 'p2', tool: 'Bash' });
    env.sessions.snapshotRunState();
    await env.sessions.stopAll();
    await env.sessions.resume(s.id); // a chat in front at launch is resumed: its stale request expires as deny
    expect(env.sessions.messages(s.id).pendingPermissions).toEqual([]);
    expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ was: 'waiting' });
    expect((await env.sessions.continueAfterRestart(s.id)).sent).toBe(true);
    expect(notes()).toHaveLength(1);
  });

  it('snapshotRunState is idempotent and reports how many chats it marked', async () => {
    make();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold go' });
    expect(env.sessions.snapshotRunState()).toBe(1);
    expect(env.sessions.snapshotRunState()).toBe(0);
  });
});

describe('IDX-422 Continue', () => {
  it('sends the restart note once, even when pressed twice at the same time', async () => {
    make({ autoReply: true });
    const s = await quitMidTurn();
    env.sessions.settleOrphans();
    const [a, b] = await Promise.all([env.sessions.continueAfterRestart(s.id), env.sessions.continueAfterRestart(s.id)]);
    expect([a.sent, b.sent].sort()).toEqual([false, true]);
    expect(notes()).toHaveLength(1);
    expect(env.sessions.get(s.id).restartInterrupt).toBeUndefined();
    expect(await env.sessions.continueAfterRestart(s.id)).toEqual({ sent: false });
    expect(notes()).toHaveLength(1);
    const texts = env.sessions.messages(s.id).messages.flatMap((m) => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])));
    expect(texts.some((t) => t.startsWith(RESTART_RESUME.noteStart))).toBe(true);
  });

  it('a failed send puts the mark back so Continue can be pressed again', async () => {
    make();
    const s = await quitMidTurn();
    env.sessions.settleOrphans();
    const spy = vi.spyOn(env.sessions, 'send').mockRejectedValueOnce(new Error('boom'));
    await expect(env.sessions.continueAfterRestart(s.id)).rejects.toThrow('boom');
    expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ was: 'working' });
    spy.mockRestore();
    expect((await env.sessions.continueAfterRestart(s.id)).sent).toBe(true);
  });

  it('any new message, or Dismiss, ends the mark without sending the note', async () => {
    make({ autoReply: true });
    const a = await quitMidTurn();
    env.sessions.settleOrphans();
    await env.sessions.send(a.id, { text: 'something else' });
    expect(env.sessions.get(a.id).restartInterrupt).toBeUndefined();
    const b = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.deps.db.prepare("UPDATE sessions SET status = 'working' WHERE id = ?").run(b.id);
    env.sessions.settleOrphans();
    expect(env.sessions.get(b.id).restartInterrupt).toBeDefined();
    env.sessions.dismissRestart(b.id);
    expect(env.sessions.get(b.id).restartInterrupt).toBeUndefined();
    expect(notes()).toHaveLength(0);
  });
});

describe('IDX-422 auto-continue', () => {
  const run = async (projectIds: Set<string>) => {
    const p = env.sessions.restart.autoContinue(projectIds);
    await vi.advanceTimersByTimeAsync(RESTART_RESUME.autoContinueDelayMs + RESTART_RESUME.autoContinueSpacingMs * 4);
    return p;
  };

  it('ticket 1382: an explicit Off (stored false) stays off: nothing is sent and the line says why', async () => {
    make({ autoReply: true });
    settings = { autoContinueInterrupted: false };
    const s = await quitMidTurn();
    env.sessions.settleOrphans();
    vi.useFakeTimers();
    expect(await run(new Set([env.projectId]))).toEqual([]);
    expect(notes()).toHaveLength(0);
    expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ was: 'working', held: 'off' });
  });

  it('on: a working chat of a reopened project carries on, once; a project that is not open does not', async () => {
    make({ autoReply: true });
    settings = { autoContinueInterrupted: true };
    const s = await quitMidTurn();
    env.sessions.settleOrphans();
    vi.useFakeTimers();
    expect(await run(new Set(['some-other-project']))).toEqual([]);
    expect(await run(new Set([env.projectId]))).toEqual([s.id]);
    expect(await run(new Set([env.projectId]))).toEqual([]);
    expect(notes()).toHaveLength(1);
  });

  it('a per-project Off beats the global On; a waiting chat is never continued; a Run without asking chat needs no per-project On', async () => {
    make({ autoReply: true, permissionPrefix: '!ask' });
    settings = { autoContinueInterrupted: true, autoContinueByProject: { [env.projectId]: false } };
    const s = await quitMidTurn();
    env.sessions.settleOrphans();
    vi.useFakeTimers();
    expect(await run(new Set([env.projectId]))).toEqual([]);
    expect(env.sessions.get(s.id).restartInterrupt?.held).toBe('off');
    settings = {};
    env.deps.db.prepare("UPDATE sessions SET permission_mode = 'bypass' WHERE id = ?").run(s.id);
    expect(await run(new Set([env.projectId]))).toEqual([s.id]); // the reason is weighed again; the default carries a Bypass chat on
    // a chat that was waiting on an approval is left for the user
    const w = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.lastDriver().requestPermission({ id: 'p9', tool: 'Bash' });
    env.sessions.snapshotRunState();
    expect(env.sessions.get(w.id).restartInterrupt?.was).toBe('waiting');
    expect(await run(new Set([env.projectId]))).toEqual([]);
    expect(notes()).toHaveLength(1);
  });
});

describe('IDX-422 terminal chats', () => {
  /** A terminal chat: handed off to tab `t1`, cut off while its Claude was working, the tab back as a plain shell after the relaunch. */
  async function terminalChat() {
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: 'hello' });
    await env.sessions.pauseForHandoff(s.id, 't1');
    env.deps.db.prepare("UPDATE sessions SET status = 'working' WHERE id = ?").run(s.id);
    env.sessions.settleOrphans();
    const t = {
      restored: true, up: true, reruns: [] as string[], writes: [] as string[], quiet: [] as Array<() => void>,
      write: (_id: string, d: string): void => { t.writes.push(d); },
    };
    env.sessions.setHandoffTerminals({
      close: () => {}, has: () => t.up, restoredPending: () => t.restored,
      rerun: async (id) => { t.reruns.push(id); t.restored = false; },
      write: (id, d) => { t.write(id, d); }, listen: (_id, cb) => { t.quiet.push(cb); return () => {}; },
    });
    return { s, t };
  }

  it('Continue resumes the restored tab, waits for the CLI (SessionStart), then types the note and Enter, once', async () => {
    make({ autoReply: true });
    const { s, t } = await terminalChat();
    expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ was: 'working' });
    vi.useFakeTimers();
    expect(await env.sessions.continueAfterRestart(s.id)).toEqual({ sent: true, typed: 'later' });
    expect(t.reruns).toEqual(['t1']);
    expect(t.writes).toEqual([]); // nothing is typed before the CLI is up
    env.sessions.terminalSignal('t1', { kind: 'session', providerSessionId: `fake-${s.id}`, source: 'resume' });
    await vi.advanceTimersByTimeAsync(RESTART_RESUME.terminalTypeDelayMs * 3);
    expect(t.writes).toEqual([expect.stringContaining(RESTART_RESUME.noteStart), '\r']);
    env.sessions.terminalSignal('t1', { kind: 'session', providerSessionId: `fake-${s.id}`, source: 'resume' });
    await vi.advanceTimersByTimeAsync(RESTART_RESUME.terminalTypeDelayMs * 3);
    expect(t.writes).toHaveLength(2); // exactly once
    expect(await env.sessions.continueAfterRestart(s.id)).toEqual({ sent: false });
  });

  it('a CLI that never comes up: nothing is typed and the mark returns', async () => {
    make({ autoReply: true });
    const { s, t } = await terminalChat();
    vi.useFakeTimers();
    await env.sessions.continueAfterRestart(s.id);
    await vi.advanceTimersByTimeAsync(RESTART_RESUME.terminalReadyCapMs + 100);
    expect(t.writes).toEqual([]);
    expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ was: 'working' });
  });

  it('a terminal that is gone before the note is typed puts the mark back', async () => {
    make({ autoReply: true });
    const { s, t } = await terminalChat();
    vi.useFakeTimers();
    expect(await env.sessions.continueAfterRestart(s.id)).toEqual({ sent: true, typed: 'later' });
    t.up = false;
    env.sessions.terminalSignal('t1', { kind: 'session', providerSessionId: `fake-${s.id}`, source: 'resume' });
    await vi.advanceTimersByTimeAsync(RESTART_RESUME.terminalTypeDelayMs * 3);
    expect(t.writes).toEqual([]);
    expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ was: 'working' });
  });

  it('a write that throws puts the mark back and does not reject with nobody listening', async () => {
    make({ autoReply: true });
    const { s, t } = await terminalChat();
    t.write = () => { throw new Error('pty gone'); };
    const rejections: unknown[] = [];
    const onRej = (err: unknown): void => { rejections.push(err); };
    process.on('unhandledRejection', onRej);
    try {
      vi.useFakeTimers();
      await env.sessions.continueAfterRestart(s.id);
      env.sessions.terminalSignal('t1', { kind: 'session', providerSessionId: `fake-${s.id}`, source: 'resume' });
      await vi.advanceTimersByTimeAsync(RESTART_RESUME.terminalTypeDelayMs * 3);
      expect(rejections).toEqual([]);
      expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ was: 'working' });
    } finally { process.off('unhandledRejection', onRej); }
  });

  it('closing the tab before the note is typed puts the mark back so Continue can run again', async () => {
    make({ autoReply: true });
    const { s } = await terminalChat();
    vi.useFakeTimers();
    await env.sessions.continueAfterRestart(s.id);
    expect(env.sessions.get(s.id).restartInterrupt).toBeUndefined();
    env.sessions.restart.terminalEnded(s.id, 't1');
    expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ was: 'working' });
    expect(await env.sessions.continueAfterRestart(s.id)).toEqual({ sent: true, typed: 'later' });
  });

  it('auto-continue types the note by itself when the CLI starts (on by default); an explicit Off types nothing', async () => {
    make({ autoReply: true });
    const { s, t } = await terminalChat();
    t.restored = false; // the tab already ran its saved command (lazy auto-resume): this is the CLI starting
    vi.useFakeTimers();
    settings = { autoContinueInterrupted: false };
    env.sessions.terminalSignal('t1', { kind: 'session', providerSessionId: `fake-${s.id}`, source: 'resume' });
    await vi.advanceTimersByTimeAsync(RESTART_RESUME.terminalTypeDelayMs * 3);
    expect(t.writes).toEqual([]); // switched off: only Continue types
    expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ held: 'off' });
    settings = {};
    env.sessions.terminalSignal('t1', { kind: 'session', providerSessionId: `fake-${s.id}`, source: 'resume' });
    await vi.advanceTimersByTimeAsync(RESTART_RESUME.terminalTypeDelayMs * 3);
    expect(t.writes).toEqual([expect.stringContaining(RESTART_RESUME.noteStart), '\r']);
  });

  it('IDX-429: a Gemini terminal chat resumes the saved CLI and types nothing', async () => {
    make({ autoReply: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: 'hello' });
    await env.sessions.pauseForHandoff(s.id, 't1');
    env.deps.db.prepare("UPDATE sessions SET kind = 'gemini', status = 'working' WHERE id = ?").run(s.id);
    env.sessions.settleOrphans();
    const t = { restored: true, reruns: [] as string[], writes: [] as string[] };
    env.sessions.setHandoffTerminals({
      close: () => {}, has: () => true, restoredPending: () => t.restored,
      rerun: async (id) => { t.reruns.push(id); t.restored = false; },
      write: (_id, d) => { t.writes.push(d); }, listen: () => () => {},
    });
    vi.useFakeTimers();
    expect(await env.sessions.continueAfterRestart(s.id)).toEqual({ sent: true, typed: 'no' });
    expect(t.reruns).toEqual(['t1']);
    await vi.advanceTimersByTimeAsync(RESTART_RESUME.terminalReadyCapMs);
    expect(t.writes).toEqual([]);
    expect(env.sessions.get(s.id).restartInterrupt).toBeUndefined();
  });

  it('a terminal chat that was working when Claude had already been resumed types at once on Continue', async () => {
    make({ autoReply: true });
    const { s, t } = await terminalChat();
    settings = { autoContinueInterrupted: false }; // so the CLI starting does not carry it on first
    t.restored = false;
    vi.useFakeTimers();
    env.sessions.terminalSignal('t1', { kind: 'session', providerSessionId: `fake-${s.id}`, source: 'resume' }); // the lazy auto-resume already started it
    const p = env.sessions.continueAfterRestart(s.id);
    await vi.advanceTimersByTimeAsync(RESTART_RESUME.terminalTypeDelayMs * 3);
    expect(await p).toEqual({ sent: true, typed: 'now' });
    expect(t.writes).toEqual([expect.stringContaining(RESTART_RESUME.noteStart), '\r']);
  });
});
