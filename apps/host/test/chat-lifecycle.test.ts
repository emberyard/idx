import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHAT_PROCESSES, SCHEDULED_WORK } from '@idx/protocol/config';
import { pickStops } from '../src/sessions/chat-lifecycle.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

const MIN = 60_000;

describe('IDX-157 pickStops (policy)', () => {
  const c = (id: string, lastUsed: number, now: number, busy?: string) => ({ id, lastUsed, idleMs: now - lastUsed, ...(busy ? { busy } : {}) });

  it('stops chats idle past the limit, never a busy one; 0 = never', () => {
    const now = 100 * MIN;
    const live = [c('a', now - 11 * MIN, now), c('b', now - 2 * MIN, now), c('w', now - 50 * MIN, now, 'working')];
    expect(pickStops(live, { idleStopMs: 10 * MIN, maxLive: 6 })).toEqual({ idle: ['a'], overCap: [] });
    expect(pickStops(live, { idleStopMs: 0, maxLive: 6 })).toEqual({ idle: [], overCap: [] });
  });

  it('over the cap: least recently used non-busy first; busy ones push the cap rather than stop', () => {
    const now = 100 * MIN;
    const live = [c('old', now - 9 * MIN, now), c('mid', now - 5 * MIN, now), c('new', now - MIN, now), c('busy', now - 30 * MIN, now, 'waiting for you')];
    expect(pickStops(live, { idleStopMs: 10 * MIN, maxLive: 2 }).overCap).toEqual(['old', 'mid']);
    expect(pickStops([c('x', 0, now, 'working'), c('y', 0, now, 'working')], { idleStopMs: 10 * MIN, maxLive: 1 }).overCap).toEqual([]);
  });
});

describe('IDX-157 session lifecycle', () => {
  let env: SessionEnv;
  afterEach(() => env?.cleanup());
  const make = (idleMin = 10, maxLive = 6) => makeSessionEnv({ autoReply: true, lifecycle: { idleStopMs: () => idleMin * MIN, maxLive: () => maxLive } });
  const chat = async (text = 'hi') => {
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text });
    return s.id;
  };

  it('an idle chat stops after N minutes and resumes on the next send with the same conversation', async () => {
    env = make();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    expect(env.sessions.liveChats().map((c) => c.id)).toEqual([s.id]); // a new chat is one you just opened
    await env.sessions.send(s.id, { text: 'one' });
    const first = env.lastDriver();
    const provider = env.sessions.get(s.id).providerSessionId;
    env.tick(9 * MIN);
    expect(await env.sessions.lifecycleTick()).toEqual([]);
    env.tick(2 * MIN);
    expect(await env.sessions.lifecycleTick()).toEqual([s.id]);
    expect(first.calls.some((c) => c.method === 'stop')).toBe(true);
    expect(env.sessions.isLive(s.id)).toBe(false);
    expect(env.sessions.get(s.id).status).toBe('done'); // a lifecycle stop never changes how the chat reads
    await env.sessions.send(s.id, { text: 'two' });
    expect(env.lastDriver()).not.toBe(first);
    expect(env.lastDriver().resumedFrom).toEqual({ providerSessionId: provider, fork: false });
    expect(env.sessions.get(s.id).providerSessionId).toBe(provider);
    const texts = env.sessions.messages(s.id).messages.filter((m) => m.role === 'user').map((m) => (m.parts[0] as { text: string }).text);
    expect(texts).toEqual(['one', 'two']);
  });

  it('IDX-1821: a finished worker stops its CLI after a short grace even when the idle setting is long; a person\'s chat stays', async () => {
    env = make(120);
    const worker = await env.sessions.create({ projectId: env.projectId, kind: 'claude', worker: true });
    await env.sessions.send(worker.id, { text: 'task' });
    const own = await chat('mine');
    env.tick(CHAT_PROCESSES.workerIdleStopMs - 1000);
    expect(await env.sessions.lifecycleTick()).toEqual([]);
    env.tick(2000);
    expect(await env.sessions.lifecycleTick()).toEqual([worker.id]);
    expect(env.sessions.liveIds()).toEqual([own]);
  });

  it('a quiet stop ignores the driver\'s own idle status (Gemini emits one): "done" stays done', async () => {
    env = makeSessionEnv({ autoReply: true, lifecycle: { idleStopMs: () => MIN, maxLive: () => 6 }, configure: (d) => {
      d.stop = async () => { d.calls.push({ method: 'stop', args: [] }); d.events.emit('status', { status: 'idle' }); };
    } });
    const id = await chat();
    expect(env.sessions.get(id).status).toBe('done');
    env.tick(2 * MIN);
    await env.sessions.lifecycleTick();
    expect(env.sessions.get(id).status).toBe('done');
  });

  it('never stops a chat mid-turn, waiting on a permission, or running a background task', async () => {
    env = makeSessionEnv({ autoReply: false, permissionPrefix: '!', lifecycle: { idleStopMs: () => MIN, maxLive: () => 6 } });
    const working = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(working.id, { text: 'go' });
    env.lastDriver().events.emit('status', { status: 'working' });
    const asking = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(asking.id, { text: '! rm -rf build' });
    const tasking = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(tasking.id, { text: 'bg' });
    env.lastDriver().events.emit('message', { id: 'task:t1', sessionId: tasking.id, role: 'system', ts: env.deps.now(),
      parts: [{ type: 'task', taskId: 't1', taskType: 'local_bash', description: 'watch', status: 'running', background: true, startedAt: env.deps.now() }] });
    env.tick(30 * MIN);
    expect(await env.sessions.lifecycleTick()).toEqual([]);
    const busy = Object.fromEntries(env.sessions.liveChats().map((c) => [c.id, c.busy]));
    expect(busy).toEqual({ [working.id]: 'working', [asking.id]: 'waiting for you', [tasking.id]: 'background task running' });
  });

  it('IDX-235: never stops a chat that waits for a scheduled job (CronCreate, ScheduleWakeup), stops it once the job is gone or fired', async () => {
    env = makeSessionEnv({ autoReply: true, lifecycle: { idleStopMs: () => MIN, maxLive: () => 6 } });
    const id = await chat();
    const d = env.lastDriver();
    const call = (tid: string, name: string, input: unknown, out?: string): void => {
      d.events.emit('message', { id: `u${tid}`, sessionId: id, role: 'assistant', ts: env.deps.now(), parts: [{ type: 'tool_use', id: tid, name, input }] });
      if (out !== undefined) d.events.emit('message', { id: `r${tid}`, sessionId: id, role: 'user', ts: env.deps.now(), parts: [{ type: 'tool_result', id: tid, output: out, isError: false }] });
    };
    call('c1', 'CronCreate', { cron: '*/10 * * * *', prompt: 'check' }, 'Scheduled job id job1');
    env.tick(30 * MIN);
    expect(await env.sessions.lifecycleTick()).toEqual([]);
    expect(env.sessions.liveChats().find((c) => c.id === id)?.busy).toBe('scheduled work waiting');
    call('c2', 'CronDelete', { id: 'job1' }, 'ok');
    env.tick(2 * MIN);
    expect(await env.sessions.lifecycleTick()).toEqual([id]);
  });

  it('ticket 1165: scheduleList names every waiting job across the running chats, soonest first, and drops a cancelled one', async () => {
    env = makeSessionEnv({ autoReply: true, lifecycle: { idleStopMs: () => MIN, maxLive: () => 6 } });
    const id = await chat();
    const d = env.lastDriver();
    const call = (tid: string, name: string, input: unknown, out?: string): void => {
      d.events.emit('message', { id: `u${tid}`, sessionId: id, role: 'assistant', ts: env.deps.now(), parts: [{ type: 'tool_use', id: tid, name, input }] });
      if (out !== undefined) d.events.emit('message', { id: `r${tid}`, sessionId: id, role: 'user', ts: env.deps.now(), parts: [{ type: 'tool_result', id: tid, output: out, isError: false }] });
    };
    expect(env.sessions.scheduleList()).toEqual([]);
    call('c1', 'CronCreate', { cron: '*/10 * * * *', prompt: 'check the build' }, 'Scheduled job id job1');
    call('w1', 'ScheduleWakeup', { delaySeconds: 60, prompt: 'look again', reason: 'x' }, 'ok');
    const list = env.sessions.scheduleList();
    expect(list.map((x) => [x.sessionId, x.job.prompt, x.job.kind])).toEqual([[id, 'look again', 'wakeup'], [id, 'check the build', 'cron']]);
    expect(list[0]!.projectId).toBe(env.projectId);
    call('c2', 'CronDelete', { id: 'job1' }, 'ok');
    expect(env.sessions.scheduleList().map((x) => x.job.kind)).toEqual(['wakeup']);
  });

  it('the cap: starting one more stops the least recently used idle chat', async () => {
    env = make(60, 3);
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) { env.tick(MIN); ids.push(await chat()); }
    env.tick(MIN);
    await env.sessions.send(ids[0]!, { text: 'touch the oldest' }); // now ids[1] is the least recently used
    env.tick(MIN);
    const fourth = await chat();
    await new Promise((r) => setTimeout(r, 0));
    const live = env.sessions.liveChats().map((c) => c.id).sort();
    expect(live).toEqual([ids[0]!, ids[2]!, fourth].sort());
    expect(env.sessions.get(ids[1]!).status).toBe('done');
  });

  it('release (⌘W): stops an idle chat, keeps a busy one; Diagnostics Stop forces it', async () => {
    env = makeSessionEnv({ autoReply: false, lifecycle: { idleStopMs: () => 10 * MIN, maxLive: () => 6 } });
    const id = (await env.sessions.create({ projectId: env.projectId, kind: 'claude' })).id;
    await env.sessions.send(id, { text: 'x' });
    env.lastDriver().events.emit('status', { status: 'working' });
    expect(await env.sessions.release(id)).toEqual({ stopped: false, reason: 'working' });
    expect(env.sessions.isLive(id)).toBe(true);
    expect(await env.sessions.release(id, { force: true })).toEqual({ stopped: true });
    expect(env.sessions.isLive(id)).toBe(false);
    expect(env.sessions.get(id).status).toBe('idle');
    expect(await env.sessions.release(id)).toEqual({ stopped: false, reason: 'not running' });
  });
});

describe('IDX-299 closing a project tab or window', () => {
  let env: SessionEnv;
  afterEach(() => env?.cleanup());

  it('releaseProjects stops the idle chats of those projects only, never a busy one, and archives nothing', async () => {
    env = makeSessionEnv({ autoReply: false, lifecycle: { idleStopMs: () => 10 * MIN, maxLive: () => 6 } });
    const idle = (await env.sessions.create({ projectId: env.projectId, kind: 'claude' })).id;
    const busy = (await env.sessions.create({ projectId: env.projectId, kind: 'claude' })).id;
    await env.sessions.send(idle, { text: 'x' });
    await env.sessions.send(busy, { text: 'y' });
    env.lastDriver().events.emit('status', { status: 'working' });
    expect(await env.sessions.releaseProjects(['some-other-project'])).toBe(0);
    expect(env.sessions.isLive(idle)).toBe(true);
    expect(await env.sessions.releaseProjects([env.projectId])).toBe(1);
    expect(env.sessions.isLive(idle)).toBe(false);
    expect(env.sessions.isLive(busy)).toBe(true);
    expect(env.sessions.get(idle).archived).toBeFalsy();
    expect(env.sessions.get(busy).archived).toBeFalsy();
  });
});

describe('IDX-232 live events (the sidebar dims a stopped chat)', () => {
  let env: SessionEnv;
  afterEach(() => env?.cleanup());
  const liveEvents = (): { id: string; live: boolean; why?: string | undefined }[] =>
    env.eventsOf('session.event').flatMap((p) => (p.event.type === 'live' ? [{ id: p.sessionId, live: p.event.live, why: p.event.why }] : []));

  it('a chat is told live when its CLI starts and stopped (with why) when a stop ends it; liveIds lists the running ones', async () => {
    env = makeSessionEnv({ autoReply: true, lifecycle: { idleStopMs: () => 10 * MIN, maxLive: () => 6 } });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: 'hi' });
    expect(liveEvents()).toEqual([{ id: s.id, live: true, why: undefined }]);
    expect(env.sessions.liveIds()).toEqual([s.id]);
    expect(await env.sessions.release(s.id, { force: true })).toEqual({ stopped: true });
    expect(liveEvents().at(-1)).toEqual({ id: s.id, live: false, why: 'stopped from Diagnostics' });
    expect(env.sessions.liveIds()).toEqual([]);
    await env.sessions.send(s.id, { text: 'again' });
    expect(liveEvents().at(-1)).toEqual({ id: s.id, live: true, why: undefined });
  });

  it('an idle stop says why, and nothing is sent twice for the same state', async () => {
    env = makeSessionEnv({ autoReply: true, lifecycle: { idleStopMs: () => MIN, maxLive: () => 6 } });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: 'hi' });
    await env.sessions.send(s.id, { text: 'two' });
    expect(liveEvents().filter((e) => e.live)).toHaveLength(1);
    env.tick(2 * MIN);
    await env.sessions.lifecycleTick();
    expect(liveEvents().at(-1)).toEqual({ id: s.id, live: false, why: 'idle' });
    expect(liveEvents().filter((e) => !e.live)).toHaveLength(1);
  });

  it('lets go of a chat whose stop never finishes', async () => {
    vi.useFakeTimers();
    try {
      env = makeSessionEnv({ autoReply: true, configure: (d) => { d.stop = () => new Promise(() => undefined); }, lifecycle: { idleStopMs: () => MIN, maxLive: () => 6 } });
      const id = await env.sessions.create({ projectId: env.projectId, kind: 'claude' }).then(async (s) => {
        await env.sessions.send(s.id, { text: 'hi' });
        return s.id;
      });
      expect(env.sessions.isLive(id)).toBe(true);
      const stopped = env.sessions.release(id, { force: true });
      await vi.advanceTimersByTimeAsync(CHAT_PROCESSES.driverStopWaitMs);
      await stopped;
      expect(env.sessions.isLive(id)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not start a second idle check while the first is still stopping', async () => {
    vi.useFakeTimers();
    try {
      let stops = 0;
      env = makeSessionEnv({ autoReply: true, configure: (d) => {
        d.stop = () => { stops += 1; return new Promise(() => undefined); };
      }, lifecycle: { idleStopMs: () => MIN, maxLive: () => 6 } });
      const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
      await env.sessions.send(s.id, { text: 'hi' });
      env.tick(2 * MIN);
      env.sessions.startLifecycle(CHAT_PROCESSES.checkIntervalMs);
      await vi.advanceTimersByTimeAsync(CHAT_PROCESSES.checkIntervalMs);
      await vi.advanceTimersByTimeAsync(CHAT_PROCESSES.checkIntervalMs * 2);
      expect(stops).toBe(1);
    } finally {
      env?.sessions.stopLifecycle();
      vi.useRealTimers();
    }
  });
});

describe('ticket 1480: a watch never ends silently', () => {
  let env: SessionEnv;
  afterEach(() => env?.cleanup());
  const setup = async () => {
    env = makeSessionEnv({ autoReply: true, lifecycle: { idleStopMs: () => 10 * MIN, maxLive: () => 6 } });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: 'watch the inbox' });
    const d = env.lastDriver();
    const call = (tid: string, name: string, input: unknown, out: string): void => {
      d.events.emit('message', { id: `u${tid}`, sessionId: s.id, role: 'assistant', ts: env.deps.now(), parts: [{ type: 'tool_use', id: tid, name, input }] });
      d.events.emit('message', { id: `r${tid}`, sessionId: s.id, role: 'user', ts: env.deps.now(), parts: [{ type: 'tool_result', id: tid, output: out, isError: false }] });
    };
    const items = () => env.attention.list().filter((a) => a.sessionId === s.id);
    return { id: s.id, call, items };
  };

  it('a watch that is still waiting raises nothing', async () => {
    const { call, items } = await setup();
    call('c1', 'CronCreate', { cron: '*/10 * * * *', prompt: 'check inbox' }, 'Scheduled job id job1');
    env.tick(5 * MIN);
    env.sessions.watchGuardTick();
    expect(items().some((a) => a.kind === 'error')).toBe(false);
  });

  it('the CLI stops while a job is due: Needs you with the plain reason, once, and the person can dismiss it', async () => {
    const { id, call, items } = await setup();
    call('c1', 'CronCreate', { cron: '*/10 * * * *', prompt: 'check inbox' }, 'Scheduled job id job1');
    expect(await env.sessions.release(id, { force: true })).toEqual({ stopped: true });
    env.tick(MIN);
    env.sessions.watchGuardTick();
    const err = items().find((a) => a.kind === 'error');
    expect(err).toBeDefined();
    expect(err?.summary).toBe(SCHEDULED_WORK.copy.ended.cli_gone);
    env.attention.dismiss(id);
    env.sessions.watchGuardTick();
    expect(items().some((a) => a.kind === 'error')).toBe(false); // asked once for this job
  });

  it('a one-shot wake-up whose time passed with nothing since asks; a cancelled watch never does', async () => {
    const { id, call, items } = await setup();
    call('w1', 'ScheduleWakeup', { delaySeconds: 60, prompt: 'look again', reason: 'x' }, 'ok');
    env.tick(10 * MIN); // the grace is 30 min: not yet
    env.sessions.watchGuardTick();
    expect(items().some((a) => a.kind === 'error')).toBe(false);
    env.tick(40 * MIN);
    env.sessions.watchGuardTick();
    expect(items().find((a) => a.kind === 'error')?.summary).toBe(SCHEDULED_WORK.copy.ended.not_fired);
    env.attention.dismiss(id);
    call('c1', 'CronCreate', { cron: '*/10 * * * *', prompt: 'x' }, 'Scheduled job id job9');
    call('c2', 'CronDelete', { id: 'job9' }, 'ok');
    await env.sessions.release(id, { force: true });
    env.sessions.watchGuardTick();
    expect(items().some((a) => a.kind === 'error')).toBe(false);
  });
});
