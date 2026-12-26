import { TASK_ENDS, WORKING_WATCHDOG } from '@idx/protocol/config';
import type { Message } from '@idx/protocol/schemas';
import { afterEach, describe, expect, it } from 'vitest';
import { SessionStore } from '../src/sessions/session-store.js';
import { makeSessionEnv, type SessionEnv, pausedMessages } from './session-env.js';

let env: SessionEnv;
const releases: Array<() => void> = [];
afterEach(async () => { for (const r of releases.splice(0)) r(); await env.sessions.stopAll(); env.cleanup(); });

/** The old driver takes its time to end, and says things while it does. */
function slowStop(): () => void {
  const driver = env.lastDriver();
  let done!: () => void;
  const gate = new Promise<void>((r) => { done = r; });
  releases.push(done);
  driver.stop = async () => { await gate; driver.events.emit('status', { status: 'done' }); };
  return done;
}

describe('IDX-1866: a message sent while an idle chat is being stopped', () => {
  it('the new driver\'s status counts, during and after the old one\'s stop', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: 'one' });
    env.lastDriver().events.emit('status', { status: 'done' });
    const old = env.lastDriver();
    const finish = slowStop();
    const stopping = env.sessions.release(s.id);
    await env.sessions.send(s.id, { text: '!hold two' });
    expect(env.lastDriver()).not.toBe(old);
    expect(env.sessions.get(s.id).status).toBe('working');
    finish();
    await stopping;
    expect(env.sessions.get(s.id).status).toBe('working');
  });

  it('Stop chat of a working chat does not set the newer turn idle', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold one' });
    const finish = slowStop();
    const stopping = env.sessions.release(s.id, { force: true });
    await new Promise((r) => setImmediate(r));
    await env.sessions.send(s.id, { text: '!hold two' });
    finish();
    await stopping;
    expect(env.sessions.get(s.id).status).toBe('working');
  });
});

describe('IDX-1866: the working watchdog still settles a chat whose agent is up but idle', () => {
  it('Working with a live, idle driver is settled as cut off', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.deps.db.prepare("UPDATE sessions SET status = 'working' WHERE id = ?").run(s.id);
    expect(env.sessions.sweepWorking()).toEqual([]);
    env.tick(WORKING_WATCHDOG.idleGraceMs + 1);
    expect(env.sessions.sweepWorking()).toEqual([s.id]);
    expect(env.sessions.get(s.id).status).toBe('error'); // ticket 1921: a lost end with no finished reply is said, not hidden
    expect(env.sessions.messages(s.id).messages.flatMap((m) => m.parts)).toContainEqual(expect.objectContaining({ type: 'notice', title: WORKING_WATCHDOG.cutOff }));
  });
});

describe('IDX-1866: Stop chat hands held messages back', () => {
  for (const kind of ['gemini', 'cursor', 'kimi', 'grok', 'claude'] as const) {
    it(`${kind}: the queued message pauses and is never sent later, with no window open`, async () => {
      env = makeSessionEnv({ holdPrefix: '!hold', gemini: true, grok: true, ...(kind === 'cursor' || kind === 'kimi' ? { agents: [kind] } : {}) });
      const s = await env.sessions.create({ projectId: env.projectId, kind });
      // `agents` drivers answer at once; hold their turn by hand.
      if (kind === 'cursor' || kind === 'kimi') env.lastDriver().send = async () => { env.lastDriver().events.emit('status', { status: 'working' }); return { messageId: 'first' }; };
      await env.sessions.send(s.id, { text: '!hold one' });
      await env.sessions.send(s.id, { text: 'delete the old branch' });
      await env.sessions.release(s.id, { force: true });
      expect(env.sessions.get(s.id).status).toBe('idle');
      // Nothing asked for it while no window was open: it is still there when one is.
      expect(pausedMessages(env.sessions, s.id)[0]?.messages.map((m) => m.text)).toEqual(['delete the old branch']);
      await env.sessions.send(s.id, { text: 'something new' });
      const sent = env.made.flatMap((d) => d.calls).filter((c) => c.method === 'send').flatMap((c) => c.args as Array<{ text?: string }>);
      // Claude and Grok queue it in the agent itself (handed over once, before the Stop); the others never got it.
      expect(sent.filter((a) => a?.text === 'delete the old branch')).toHaveLength(kind === 'claude' || kind === 'grok' ? 1 : 0);
      expect(env.sessions.messages(s.id).messages.filter((m) => m.queued && !m.paused)).toHaveLength(0);
    });
  }
});

describe('IDX-1866: copied running rows', () => {
  const rows = (sessionId: string): Message[] => [
    { id: 'job:t1:0', sessionId, role: 'system', ts: 1, parts: [{ type: 'task', taskId: 'j1', toolUseId: 't1', taskType: 'detached_shell', description: 'sleep 99', status: 'running', background: true, startedAt: 1, detached: true, pid: 999_999 }] },
    { id: 'shell:a', sessionId, role: 'system', ts: 2, parts: [{ type: 'shell', command: 'sleep 99', cwd: '/tmp', status: 'running', output: '', startedAt: 2, context: 'pending' }] },
    { id: 'task:b', sessionId, role: 'system', ts: 3, parts: [{ type: 'task', taskId: 'b', taskType: 'local_bash', description: 'b', status: 'running', background: true, startedAt: 3 }] },
  ] as Message[];
  const statuses = (id: string) => env.sessions.messages(id).messages.flatMap((m) => m.parts).flatMap((p) => (p.type === 'task' || p.type === 'shell' ? [p.status] : []));

  async function source() {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: 'hello' });
    const store = new SessionStore(env.deps.db);
    for (const m of rows(s.id)) store.upsertMessage(m);
    return { s, store };
  }

  it('a fork shows none of the source\'s jobs as running; the source keeps its own', async () => {
    const { s } = await source();
    const fork = await env.sessions.fork(s.id);
    expect(statuses(fork.id)).toEqual(['stopped', 'stopped', 'stopped']);
    expect(statuses(s.id)).toEqual(['running', 'running', 'running']);
  });

  it('rows stuck in older forks are settled once, and only copies', async () => {
    const { s, store } = await source();
    const old = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    store.copyMessages(s.id, old.id); // what an older build left behind
    env.sessions.settleOldCopiedRuns();
    expect(statuses(old.id).filter((x) => x === 'stopped')).toHaveLength(2); // the task row is stopStaleTasks' job at start
    expect(statuses(s.id)).toEqual(['running', 'running', 'running']);
    expect(store.ledgerGet(TASK_ENDS.copiedSettledKey)).toBeDefined();
  });
});
