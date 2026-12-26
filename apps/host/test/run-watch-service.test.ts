import { oldPreviews } from '@idx/protocol/run-watch';
import { RUN_WATCH } from '@idx/protocol/config-run-watch';
import type { ChatAgentProc } from '@idx/protocol/schemas';
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { RunWatchService, readTokens, type ChatTokens, type RunChat, type RunWatchDeps } from '../src/runwatch/run-watch-service.js';
import type { JobSnap } from '../src/sessions/background-jobs.js';

const H = 3_600_000;
const M = 60_000;

function rig(o: { chats?: Record<string, Partial<RunChat>>; live?: string[]; jobs?: JobSnap[]; agents?: ChatAgentProc[]; workers?: ReturnType<RunWatchDeps['workers']>; tokens?: Record<string, ChatTokens>; allowed?: boolean; settings?: { off?: string[]; limits?: Record<string, number>; pause?: boolean } } = {}) {
  const clock = { t: 100 * H };
  const calls = { chat: 0, stopChat: [] as string[], stopTask: [] as string[], stopAgent: [] as number[], stopWorker: [] as string[], clearJob: [] as string[], pause: [] as string[], changed: 0, flagged: [] as Array<{ id: string; rule: string }>, logs: [] as string[] };
  const chats = o.chats ?? { s1: {} };
  const alivePids = new Set<number>([7001]);
  const timers: Array<() => void> = [];
  const state = { live: o.live ?? ['s1'], jobs: o.jobs ?? [], agents: o.agents ?? [], workers: o.workers ?? [], tokens: o.tokens ?? {}, allowed: o.allowed ?? true, settings: { off: o.settings?.off ?? [], limits: o.settings?.limits ?? {}, pause: o.settings?.pause ?? false } };
  const svc = new RunWatchService({
    now: () => clock.t, log: (m) => { calls.logs.push(m); },
    allowed: () => state.allowed, settings: () => state.settings,
    live: () => state.live.map((id) => ({ id, pid: 7001, startedAt: clock.t - 20 * H })),
    chat: (id) => { calls.chat++; const c = chats[id]; return c ? { title: `Chat ${id}`, projectId: 'p1', projectName: 'Alpha', archived: false, status: 'idle', lastEventAt: clock.t - 1 * M, lead: null, ...c } : undefined; },
    jobs: () => state.jobs, agents: () => state.agents, workers: () => state.workers,
    tokens: () => new Map(Object.entries(state.tokens)),
    alive: (pid) => alivePids.has(pid),
    stopChat: async (id) => { calls.stopChat.push(id); }, stopTask: async (_s, t) => { calls.stopTask.push(t); }, stopAgent: async (_s, pid) => { calls.stopAgent.push(pid); return true; },
    stopWorker: async (c) => { calls.stopWorker.push(c); }, clearJob: (t) => { calls.clearJob.push(t); return true; }, pause: async (id) => { calls.pause.push(id); },
    changed: () => { calls.changed++; }, flagged: (e) => { calls.flagged.push({ id: e.id, rule: e.flag.rule }); },
    setInterval: () => 1, clearInterval: () => undefined, setTimeout: (fn) => { timers.push(fn); return timers.length; }, clearTimeout: () => undefined,
  });
  return { svc, clock, calls, state, chats, alivePids, runTimers: () => { for (const t of timers.splice(0)) t(); } };
}
const job = (o: Partial<JobSnap> = {}): JobSnap => ({ id: 'j1', sessionId: 's1', kind: 'sdk', helper: true, name: 'Explore', startedAt: 100 * H - 1 * H, seenAt: 100 * H - 1 * M, pid: null, proven: true, tokens: 1_000, ...o });
const worker = (o: Partial<ReturnType<RunWatchDeps['workers']>[number]> = {}) => ({ childId: 'c1', mainId: 'lead', sessionId: 'w1', task: 'Fix the parser', startedAt: 100 * H - 1 * H, ...o });

describe('IDX-1604 Run watch service', () => {
  it('lists a live chat, a helper, a Worker (its chat is not listed twice) and a detached program, with who started each', () => {
    const r = rig({
      chats: { s1: { status: 'working' }, lead: { title: 'Team Lead Alpha', lead: 'team_lead' }, w1: { status: 'working' } }, live: ['s1', 'w1'],
      jobs: [job(), job({ id: 'd1', kind: 'detached', helper: false, name: 'npm run dev', pid: 9001, seenAt: null })], workers: [worker()],
      agents: [{ sessionId: 's1', pid: 9100, startedAt: 1, alive: true, kind: 'agent', program: 'claude', name: 'Review run', statusAt: 100 * H - 2 * M }],
    });
    r.alivePids.add(9100);
    const l = r.svc.list();
    expect(l.items.map((i) => i.id).sort()).toEqual(['chat:s1', 'proc:s1:9100', 'task:d1', 'task:j1', 'worker:c1']);
    const w = l.items.find((i) => i.id === 'worker:c1')!;
    expect(w).toMatchObject({ kind: 'worker', name: 'Fix the parser', parent: 'alive', startedBy: { leadId: 'lead', leadName: 'Team Lead Alpha', leadRole: 'team_lead' }, project: 'Alpha', turn: true });
    expect(l.items.find((i) => i.id === 'task:j1')).toMatchObject({ kind: 'helper', startedBy: { chatId: 's1' }, tokens: 1_000, activityObserved: true });
    expect(l.items.find((i) => i.id === 'task:d1')).toMatchObject({ kind: 'detached', pid: 9001, activityObserved: false });
    expect(l.items.find((i) => i.id === 'proc:s1:9100')).toMatchObject({ kind: 'agent', activityObserved: true });
    expect(l.counts.keepsRunning).toBe(2);
  });

  it('Orphan: a Worker whose Team Lead no longer exists, and a helper whose chat is archived or gone, are flagged and raise one quiet flag each (not Long run or Silent)', () => {
    const r = rig({ chats: { s1: {}, w1: { status: 'working' }, gone1: undefined as never }, live: ['s1', 'w1'], workers: [worker({ mainId: 'deleted-lead' })], jobs: [job({ sessionId: 'archivedchat' })] });
    r.chats.archivedchat = { archived: true };
    r.svc.tick();
    const l = r.svc.list();
    expect(l.items.find((i) => i.id === 'worker:c1')!.flags.map((f) => f.rule)).toEqual(['orphan']);
    expect(l.items.find((i) => i.id === 'worker:c1')!.flags[0]!.text).toContain('no longer exists');
    expect(l.items.find((i) => i.id === 'task:j1')!.flags.map((f) => f.rule)).toEqual(['orphan']);
    expect(r.calls.flagged.map((f) => `${f.id}:${f.rule}`).sort()).toEqual(['task:j1:orphan', 'worker:c1:orphan']);
    r.svc.tick(); // still flagged, not raised again
    expect(r.calls.flagged.length).toBe(2);
  });

  it('Long run and Silent are listed and counted but never pushed; Token cap is pushed once per cooldown', () => {
    const r = rig({ chats: { s1: { status: 'working' } }, jobs: [job({ startedAt: 100 * H - 7 * H, seenAt: 100 * H - 40 * M, tokens: 9_000_000 })] });
    r.svc.tick();
    const it = r.svc.list().items.find((i) => i.id === 'task:j1')!;
    expect(it.flags.map((f) => f.rule)).toEqual(['token', 'long', 'silent']);
    expect(r.calls.flagged).toEqual([{ id: 'task:j1', rule: 'token' }]);
    expect(r.svc.list().counts).toMatchObject({ long: 1, silent: 1, token: 1, flagged: 1 });
    r.clock.t += 5 * M; r.svc.tick();
    expect(r.calls.flagged.length).toBe(1);
  });

  it('a chat idle for hours is not a long run; its turn is once it has run past the limit while awake; a Mac that slept does not count', () => {
    const idle = rig({ chats: { s1: { status: 'idle' } } });
    idle.svc.start();
    for (let i = 0; i < 6.5 * 60; i++) { idle.clock.t += M; idle.svc.tick(); }
    expect(idle.svc.list().items[0]!.flags).toEqual([]);

    const awake = rig({ chats: { s1: { status: 'working' } } });
    awake.svc.start();
    awake.svc.tick();
    for (let i = 0; i < 6.5 * 60; i++) { awake.clock.t += M; awake.svc.tick(); }
    expect(awake.svc.list().items[0]!.flags.map((f) => f.rule)).toContain('long');

    const slept = rig({ chats: { s1: { status: 'working' } } });
    slept.svc.start();
    slept.svc.tick();
    slept.clock.t += 6.5 * H; // one tick after a 6.5 h gap: the Mac slept
    slept.svc.tick();
    expect(slept.svc.list().items[0]!.flags.map((f) => f.rule)).not.toContain('long');
  });

  it('a clock that goes back does not flag by time and does not throw', () => {
    const r = rig({ chats: { s1: { status: 'working' } }, jobs: [job({ startedAt: 100 * H - 9 * H })] });
    r.svc.start();
    r.clock.t -= 3 * H;
    expect(() => r.svc.tick()).not.toThrow();
    expect(r.svc.list().items.flatMap((i) => i.flags.map((f) => f.rule))).toEqual([]);
  });

  it('activity that cannot be observed is never Silent and says so', () => {
    const r = rig({ jobs: [job({ id: 'd1', kind: 'detached', helper: false, pid: 9001, seenAt: null, startedAt: 100 * H - 2 * H })] });
    r.svc.tick();
    const it = r.svc.list().items.find((i) => i.id === 'task:d1')!;
    expect(it).toMatchObject({ activityObserved: false, lastActivityAt: null });
    expect(it.flags).toEqual([]);
  });

  it('Leftover: a record nothing proves is flagged, can be cleared (only the record), and Stop is not offered for it', async () => {
    const r = rig({ jobs: [job({ id: 'old', proven: false })] });
    const it = r.svc.list().items.find((i) => i.id === 'task:old')!;
    expect(it).toMatchObject({ alive: 'record', canClear: true, canStop: false });
    expect(it.flags.map((f) => f.rule)).toEqual(['leftover']);
    expect(await r.svc.stopItem('task:old')).toBe(false);
    expect(r.svc.clearItem('task:old')).toBe(true);
    expect(r.calls.clearJob).toEqual(['old']);
    expect(r.calls.logs.some((l) => l.includes('cleared stale record task:old'))).toBe(true);
    expect(r.svc.clearItem('task:j-live')).toBe(false);
    r.state.jobs = [job({ id: 'live' })];
    expect(r.svc.clearItem('task:live')).toBe(false); // alive: never cleared
    expect(r.calls.clearJob).toEqual(['old']);
  });

  it('Stop goes through the path of each kind', async () => {
    const r = rig({ chats: { s1: { status: 'working' }, w1: { status: 'working' }, lead: {} }, live: ['s1', 'w1'], jobs: [job(), job({ id: 'd1', kind: 'detached', helper: false, pid: 9001 })], workers: [worker()], agents: [{ sessionId: 's1', pid: 9100, startedAt: 1, alive: true, kind: 'job', program: 'node', name: 'srv' }] });
    r.alivePids.add(9100);
    for (const id of ['chat:s1', 'task:j1', 'task:d1', 'worker:c1', 'proc:s1:9100']) expect(await r.svc.stopItem(id)).toBe(true);
    expect(r.calls).toMatchObject({ stopChat: ['s1'], stopTask: ['j1', 'd1'], stopWorker: ['c1'], stopAgent: [9100] });
    expect(await r.svc.stopItem('task:missing')).toBe(false);
  });

  it('"pause and ask" exists only for the token cap and only when the person turned it on', () => {
    const base = { chats: { s1: {}, w1: { status: 'working' as const }, lead: {} }, live: ['s1', 'w1'], workers: [worker()], tokens: { w1: { total: 9_000_000, helpers: new Map<string, number>() } } };
    const off = rig(base);
    off.svc.tick();
    expect(off.calls.flagged).toEqual([{ id: 'worker:c1', rule: 'token' }]);
    expect(off.calls.pause).toEqual([]);
    const on = rig({ ...base, settings: { pause: true } });
    on.svc.tick();
    expect(on.calls.pause).toEqual(['w1']);
    const noToken = rig({ ...base, settings: { pause: true, off: ['token'] } });
    noToken.svc.tick();
    expect(noToken.calls.pause).toEqual([]);
  });

  it('Off (the Labs switch) lists and flags nothing, stops nothing, raises nothing', async () => {
    const r = rig({ allowed: false, jobs: [job({ proven: false })] });
    r.svc.tick();
    expect(r.svc.list()).toMatchObject({ enabled: false, items: [] });
    expect(await r.svc.stopItem('chat:s1')).toBe(false);
    expect(r.svc.clearItem('task:j1')).toBe(false);
    expect(r.calls.flagged).toEqual([]);
  });

  it('running.changed goes out once, debounced, only when the list moved', () => {
    const r = rig({ chats: { s1: { status: 'working' } } });
    r.svc.tick(); r.svc.tick();
    r.runTimers();
    expect(r.calls.changed).toBe(1);
    r.svc.tick();
    r.runTimers();
    expect(r.calls.changed).toBe(1); // nothing moved
    r.state.jobs = [job()];
    r.clock.t += RUN_WATCH.cacheMs + 1; r.svc.tick();
    r.runTimers();
    expect(r.calls.changed).toBe(2);
  });

  it('budget: 3,000 chats exist, 500 things run: only live things are looked up, each chat once, and the answer is capped', () => {
    const ids = Array.from({ length: 3_000 }, (_, i) => `c${i}`);
    const chats = Object.fromEntries(ids.map((id) => [id, { status: 'idle' as const }]));
    const live = ids.slice(0, 500);
    const r = rig({ chats, live, jobs: live.slice(0, 100).map((id, i) => job({ id: `j${i}`, sessionId: id })) });
    const t0 = performance.now();
    const l = r.svc.list();
    const ms = performance.now() - t0;
    expect(l.counts.total).toBe(600);
    expect(l.items.length).toBeLessThanOrEqual(RUN_WATCH.listMax);
    expect(r.calls.chat).toBeLessThanOrEqual(500); // never more than the chats that are live (each looked up once)
    expect(ms).toBeLessThan(500);
  });
});

describe('ticket 1792 resources of the listed programs', () => {
  it('asks only for the known pids of detached programs and background jobs, never for chats; a pid with no answer gets no row; the look is cached a few seconds', async () => {
    const r = rig({ live: ['s1'], jobs: [job({ id: 'd1', kind: 'detached', helper: false, name: 'npm run dev', pid: 9001, seenAt: null })], agents: [{ sessionId: 's1', pid: 9100, startedAt: 1, alive: true, kind: 'agent', program: 'claude', name: 'Review run' }] });
    r.alivePids.add(9100);
    const asked: number[][] = [];
    (r.svc as unknown as { d: RunWatchDeps }).d.resources = async (pids) => { asked.push([...pids]); return [{ pid: 9001, cpuPct: 1.5, rssBytes: 1024, ports: [3000] }]; };
    const a = await r.svc.resources();
    expect(asked[0]!.slice().sort()).toEqual([9001, 9100]); // not the chat's own pid 7001
    expect(a.rows).toEqual([{ id: 'task:d1', pid: 9001, cpuPct: 1.5, rssBytes: 1024, ports: [3000] }]);
    await r.svc.resources();
    expect(asked).toHaveLength(1);
    r.clock.t += RUN_WATCH.view.resourcesCacheMs + 1;
    await r.svc.resources();
    expect(asked).toHaveLength(2);
  });

  it('with Run watch Off it looks at nothing', async () => {
    const r = rig({ allowed: false, jobs: [job({ id: 'd1', kind: 'detached', helper: false, pid: 9001 })] });
    let asked = 0;
    (r.svc as unknown as { d: RunWatchDeps }).d.resources = async () => { asked++; return []; };
    expect((await r.svc.resources()).rows).toEqual([]);
    expect(asked).toBe(0);
  });
});

describe('IDX-1604 tokens from the per-reply usage record', () => {
  it('sums input and output per chat and per helper in bounded queries; replies with unreported tokens are not zero; other chats are not read', () => {
    const db = openDatabase(':memory:');
    const cols = '(dedupe_key, ts, day, agent, source, chat_id, role, helper_id, in_tokens, out_tokens, includes_helpers, first_seen_at)';
    const ins = db.prepare(`INSERT INTO usage_messages ${cols} VALUES (?, 1, '2026-12-03', 'claude', 'app', ?, ?, ?, ?, ?, 0, 1)`);
    ins.run('k1', 'a', 'main', null, 100, 50);
    ins.run('k2', 'a', 'helper', 'h1', 1_000, 500);
    ins.run('k3', 'b', 'main', null, null, null);
    ins.run('k4', 'other', 'main', null, 9, 9);
    const t = readTokens(db, ['a', 'b', 'nobody']);
    expect(t.get('a')).toMatchObject({ total: 1_650 });
    expect(t.get('a')!.helpers.get('h1')).toBe(1_500);
    expect(t.has('b')).toBe(false); // not reported: not 0
    expect(t.has('other')).toBe(false);
    expect(t.has('nobody')).toBe(false);
    const many = readTokens(db, Array.from({ length: RUN_WATCH.tokenChunk * 2 + 3 }, (_, i) => `x${i}`).concat('a'));
    expect(many.get('a')).toMatchObject({ total: 1_650 });
  });
});

describe('ticket 1919: a preview server started with & is offered to Stop old previews', () => {
  it('keeps the job role on the row', () => {
    const r = rig({ jobs: [job({ id: 'd1', kind: 'detached', helper: false, name: 'python3 -m http.server', pid: 7001, role: 'preview', startedAt: 100 * H - 48 * H })] });
    expect(oldPreviews(r.svc.list().items, 100 * H).map((i) => i.id)).toEqual(['task:d1']);
  });
});
