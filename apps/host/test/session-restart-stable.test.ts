import { afterEach, describe, expect, it, vi } from 'vitest';
import { RESTART_RESUME } from '@idx/protocol/config';
import type { Message } from '@idx/protocol/schemas';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

// IDX-1644: a chat held only by the restart-loop rule is carried on once the host has stayed up; the restart note names the helpers and
// background jobs the restart cut off; a chat that is not carried on asks for the person.
let env: SessionEnv;
const make = (): SessionEnv => { env = makeSessionEnv({ holdPrefix: '!hold', autoReply: true, settings: { get: () => ({ sandboxCleanupDays: 0 }) as never } }); return env; };
afterEach(async () => { vi.useRealTimers(); await env.sessions.stopAll(); env.cleanup(); });

const sends = (): string[] => env.made.flatMap((d) => d.calls.filter((c) => c.method === 'send').map((c) => (c.args[0] as { text: string }).text));
const notes = (): string[] => sends().filter((t) => t.startsWith(RESTART_RESUME.noteStart));
type Ports = { p: { sleep(ms: number): Promise<void>; setTimer(fn: () => void, ms: number): unknown; clearTimer(t: unknown): void } };
const ports = (): Ports['p'] => (env.sessions.restart as unknown as Ports).p;
const launch = async () => {
  env.sessions.settleOrphans();
  ports().sleep = async () => undefined;
  return env.sessions.restart.autoContinue(new Set([env.projectId]), {});
};
async function quitMidTurn() {
  const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
  await env.sessions.send(s.id, { text: '!hold build it' });
  return s;
}

describe('IDX-1644 A: carry on once the app is stable', () => {
  it('a chat held by the loop rule is carried on after the stable period; one timer; the loop rule alone is waived', async () => {
    make();
    const s = await quitMidTurn();
    await env.sessions.stopAll();
    for (let i = 0; i < 4; i++) env.sessions.restart.noteLaunch();
    const timers: Array<{ fn: () => void; ms: number }> = [];
    ports().setTimer = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
    expect(await launch()).toEqual([]);
    expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ held: 'app-loop' });
    expect(await launch()).toEqual([]);
    expect(timers).toHaveLength(1); // one timer, not one per pass
    expect(timers[0]!.ms).toBe(RESTART_RESUME.loop.stableAfterMs);
    expect(notes()).toHaveLength(0);
    timers[0]!.fn();
    await vi.waitFor(() => expect(notes()).toHaveLength(1));
    expect(env.sessions.get(s.id).restartInterrupt).toBeUndefined();
  });

  it('a chat the person stopped is not carried on by the re-check', async () => {
    make();
    const s = await quitMidTurn();
    await env.sessions.stopAll();
    for (let i = 0; i < 4; i++) env.sessions.restart.noteLaunch();
    const timers: Array<() => void> = [];
    ports().setTimer = (fn) => { timers.push(fn); return 1; };
    await launch();
    (env.sessions.restart as unknown as { p: { store: { ledgerSet(k: string, v: string): void } } }).p.store.ledgerSet(`${RESTART_RESUME.ledger.stopPrefix}${s.id}`, '1');
    timers[0]!();
    await new Promise((r) => setTimeout(r, 20));
    expect(notes()).toHaveLength(0);
    expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ was: 'working' });
  });

  it('shutdown clears the timer', async () => {
    make();
    await quitMidTurn();
    await env.sessions.stopAll();
    for (let i = 0; i < 4; i++) env.sessions.restart.noteLaunch();
    const cleared: unknown[] = [];
    ports().setTimer = () => 'T';
    ports().clearTimer = (t) => { cleared.push(t); };
    await launch();
    env.sessions.restart.dispose();
    expect(cleared).toEqual(['T']);
  });
});

describe('IDX-1644 B: the note names what the restart cut off', () => {
  const task = (sessionId: string, taskId: string, description: string, taskType: string): Message => ({
    id: `m-${taskId}`, sessionId, role: 'system', ts: 1,
    parts: [{ type: 'task', taskId, status: 'running', background: true, taskType, description, startedAt: 1 } as never],
  });

  it('helpers and jobs that ran at the restart are named once', async () => {
    make();
    const s = await quitMidTurn();
    const jobs = (env.sessions as unknown as { jobs: { observe(id: string, m: Message): void } }).jobs;
    jobs.observe(s.id, task(s.id, 't1', 'Review the schema', 'local_agent'));
    jobs.observe(s.id, task(s.id, 't2', 'npm run build', 'local_bash'));
    await env.sessions.stopAll();
    expect(await launch()).toEqual([s.id]);
    const note = notes()[0]!;
    expect(note).toContain('"Review the schema"');
    expect(note).toContain('"npm run build"');
    expect(note).toContain('do not repeat steps that already completed');
    // used once: the record is gone after the note
    const store = (env.sessions.restart as unknown as { p: { store: { ledgerGet(k: string): string | undefined } } }).p.store;
    expect(store.ledgerGet(`${RESTART_RESUME.ledger.cutTasksPrefix}${s.id}`)).toBeUndefined();
    expect(store.ledgerGet(`${RESTART_RESUME.ledger.liveTasksPrefix}${s.id}`)).toBeUndefined();
  });

  it('tasks that ended normally leave no record', async () => {
    make();
    const s = await quitMidTurn();
    const jobs = (env.sessions as unknown as { jobs: { observe(id: string, m: Message): void } }).jobs;
    jobs.observe(s.id, task(s.id, 't1', 'Review the schema', 'local_agent'));
    jobs.observe(s.id, { ...task(s.id, 't1', 'Review the schema', 'local_agent'), parts: [{ type: 'task', taskId: 't1', status: 'completed', background: true, taskType: 'local_agent', description: 'Review the schema' } as never] });
    await env.sessions.stopAll();
    await launch();
    expect(notes()[0]).toEqual(expect.stringContaining(RESTART_RESUME.noteStart));
  });
});

describe('IDX-1644 C: never silent', () => {
  it('a chat held for a reason other than off / stopped becomes a Needs you item with the plain reason; Continue ends it', async () => {
    make();
    const s = await quitMidTurn();
    await env.sessions.stopAll();
    for (let i = 0; i < 4; i++) env.sessions.restart.noteLaunch();
    ports().setTimer = () => 1;
    await launch();
    const item = env.attention.list().find((a) => a.sessionId === s.id);
    expect(item).toMatchObject({ kind: 'error', summary: RESTART_RESUME.copy.held['app-loop'] });
    await env.sessions.continueAfterRestart(s.id);
    expect(env.attention.list().find((a) => a.sessionId === s.id)?.kind).not.toBe('error');
  });

  it('a chat the person stopped does not ask for them', async () => {
    make();
    const s = await quitMidTurn();
    await env.sessions.stopAll();
    (env.sessions.restart as unknown as { p: { store: { ledgerSet(k: string, v: string): void } } }).p.store.ledgerSet(`${RESTART_RESUME.ledger.stopPrefix}${s.id}`, '1');
    await launch();
    expect(env.sessions.get(s.id).restartInterrupt).toMatchObject({ held: 'stopped' });
    expect(env.attention.list().find((a) => a.sessionId === s.id)).toBeUndefined();
  });
});
