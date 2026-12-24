import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RESTART_RESUME } from '@idx/protocol/config';
import { SCHEDULES } from '@idx/protocol/config-schedules';
import type { Session, SessionStatus } from '@idx/protocol/schemas';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { migrations, openDatabase } from '../src/db/database.js';
import { OrchestrationService } from '../src/orchestration/orchestration-service.js';
import { ScheduleService, type ScheduleChat, type ScheduleNotice } from '../src/schedules/schedule-service.js';
import { RestartService } from '../src/sessions/restart-service.js';
import { WorktreeService } from '../src/worktree/worktree-service.js';

/** ticket 1916: workers and scheduled runs always reach an end, say so, and a removed copy is never replaced by the project folder. */
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function workers(cap = 1) {
  const db = new Database(':memory:');
  for (const m of migrations) db.exec(m);
  const sessions = new Map<string, Session>();
  const told: string[] = [];
  let n = 0;
  const mk = (id: string, status: SessionStatus) => sessions.set(id, { id, projectId: 'p1', profileId: 'a', kind: 'claude', title: id, status, permissionMode: 'ask', lastEventAt: Date.now(), archived: false } as Session);
  mk('main', 'idle');
  const svc = new OrchestrationService({
    db, now: () => Date.now(), log: () => undefined,
    lab: () => ({ on: true, cap }),
    session: (id) => sessions.get(id),
    recent: () => [],
    createChild: async () => { const id = `child${++n}`; mk(id, 'idle'); return sessions.get(id)!; },
    send: async (id) => { mk(id, 'working'); svc.statusChanged(id, 'working'); },
    interrupt: async (id) => { mk(id, 'idle'); svc.statusChanged(id, 'idle'); },
    accounts: () => [{ id: 'a', label: 'A', provider: 'claude', metered: false, windows: [] }],
    post: () => undefined,
    changed: () => undefined,
    tell: { on: () => true, state: () => 'idle', send: async (_id, text) => { told.push(text); } },
  });
  const turn = (id: string, status: SessionStatus) => { mk(id, status); svc.statusChanged(id, status); };
  const task = () => svc.delegate({ mainId: 'main', task: 'do it', cli: 'claude' });
  return { svc, told, turn, task, states: () => svc.board('main').rows.map((r) => r.state) };
}

describe('a worker always ends', () => {
  it('a turn stopped in the worker chat reads Stopped, frees the slot for the queued one, tells the lead, and reopens on the next turn', async () => {
    const h = workers();
    h.svc.ready();
    await h.task();
    await vi.advanceTimersByTimeAsync(1);
    await h.task();
    expect(h.states()).toEqual(['working', 'queued']);
    h.turn('child1', 'idle');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(h.states()).toEqual(['stopped', 'working']);
    expect(h.told.join()).toContain('1 stopped');
    h.turn('child1', 'working');
    expect(h.states()[0]).toBe('working');
  });

  it('idle for a moment (Send now) is not an end', async () => {
    const h = workers();
    h.svc.ready();
    await h.task();
    h.turn('child1', 'idle');
    h.turn('child1', 'working');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(h.states()).toEqual(['working']);
  });

  it('nothing is ended before the restart carry-on pass; after it, no message is sent to the lead', async () => {
    const h = workers();
    await h.task();
    h.turn('child1', 'idle');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(h.states()).toEqual(['working']);
    h.svc.ready();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(h.states()).toEqual(['stopped']);
    expect(h.told).toEqual([]);
  });

  it('stopped on the board, then given a note: it runs, shows as working and can be stopped again', async () => {
    const h = workers();
    h.svc.ready();
    const first = await h.task();
    const id = first.status === 'ask' ? '' : first.row.childId;
    await h.svc.stop(id);
    expect(h.states()).toEqual(['stopped']);
    await h.svc.note(id, 'do it another way');
    expect(h.states()).toEqual(['working']);
  });
});

function schedules() {
  const db = openDatabase(':memory:');
  const sessions = new Map<string, ScheduleChat>();
  const notices: ScheduleNotice[] = [];
  let now = new Date(2026, 0, 5, 8, 0).getTime();
  let fail: string | null = null;
  const svc = new ScheduleService({
    db, now: () => now, log: () => undefined,
    notify: (n) => notices.push(n),
    tryN: () => true, lead: () => true, accounts: () => [],
    project: (id) => ({ id, name: 'P' }),
    profile: () => ({ id: 'a', provider: 'claude', label: 'A' }),
    profilesFor: () => [{ id: 'a', provider: 'claude', label: 'A' }],
    session: (id) => sessions.get(id),
    create: async () => { if (fail) throw new Error(fail); const s: ScheduleChat = { id: `s${sessions.size + 1}`, status: 'working', archived: false, projectId: 'p1' }; sessions.set(s.id, s); return s; },
    send: async () => undefined,
    interrupt: async () => undefined,
  });
  svc.save({ projectId: 'p1', prompt: 'morning check', kind: 'claude', profileId: 'a', permissionMode: 'ask', allowWithoutAsking: false, cadence: { kind: 'daily', hour: 9, minute: 0 }, where: 'new', skipIfRunning: true, stopAfterMinutes: null, pauseNearLimit: false, catchUp: false, shape: 'one' });
  const at = async (day: number, hour: number, minute = 0) => { now = new Date(2026, 0, day, hour, minute).getTime(); await svc.tick(); };
  return { svc, sessions, notices, at, refuse: (why: string) => { fail = why; }, states: () => svc.list().runs.map((r) => r.state) };
}

describe('a scheduled run always ends and says so', () => {
  it('could not start, missed, and skipped behind a waiting run are each told', async () => {
    const h = schedules();
    h.refuse('Claude is not installed');
    await h.at(5, 9);
    expect(h.notices.at(-1)).toMatchObject({ alert: 'failed', body: SCHEDULES.copy.didNotRun('Claude is not installed') });
    await h.at(6, 11);
    expect(h.notices.at(-1)).toMatchObject({ alert: 'skipped', body: SCHEDULES.copy.missed });
    h.refuse('');
    await h.at(7, 9);
    h.sessions.get('s1')!.status = 'needs_you';
    await h.at(7, 9, 5);
    await h.at(8, 9);
    expect(h.notices.at(-1)).toMatchObject({ alert: 'skipped', body: SCHEDULES.copy.skippedWaiting, sessionId: 's1' });
  });

  it('a run cut off by a restart is never Done', async () => {
    const h = schedules();
    await h.at(5, 9);
    Object.assign(h.sessions.get('s1')!, { status: 'idle', cutOff: { at: new Date(2026, 0, 5, 9, 1).getTime(), held: false } });
    await h.at(5, 9, 2);
    expect(h.states()).toEqual(['running']);
    await h.at(5, 9, 10);
    expect(h.states()).toEqual(['stopped']);
    expect(h.notices.at(-1)).toMatchObject({ alert: 'stopped', body: SCHEDULES.copy.cutOff });
  });
});

describe('a restart with a helper still running', () => {
  it('marks the idle chat as cut off', () => {
    const ledger = new Map<string, string>([[`${RESTART_RESUME.ledger.liveTasksPrefix}s1`, JSON.stringify([{ name: 'long build', kind: 'job', startedAt: 1 }])]]);
    const session = { id: 's1', kind: 'claude', status: 'done', archived: false, lastEventAt: 1 } as Session;
    const marks: unknown[] = [];
    const svc = new RestartService({
      now: () => 1000, log: () => undefined, emitSession: () => undefined, emitMessage: () => undefined,
      store: {
        listSessions: () => [session], ledgerGet: (k: string) => ledger.get(k), ledgerSet: (k: string, v: string | undefined) => { if (v === undefined) ledger.delete(k); else ledger.set(k, v); },
        setRestartInterrupt: (_id: string, m: unknown) => { marks.push(m); return true; }, upsertMessage: (m: unknown) => m, getSession: () => session, pendingPermissions: () => [],
      },
    } as unknown as ConstructorParameters<typeof RestartService>[0]);
    expect(svc.snapshot({ fromTranscript: false })).toBe(1);
    expect(marks[0]).toMatchObject({ was: 'working', last: 1000 });
    expect(marks[0]).not.toHaveProperty('endless');
    ledger.set(`${RESTART_RESUME.ledger.liveTasksPrefix}s1`, JSON.stringify([{ name: 'dev server', kind: 'job', startedAt: 1, endless: true }]));
    svc.snapshot({ fromTranscript: false });
    expect(marks.at(-1)).toMatchObject({ endless: true });
  });
});

describe('stopping the lead', () => {
  it('cancels its queued workers and leaves the running one', async () => {
    const h = workers();
    h.svc.ready();
    await h.task();
    await vi.advanceTimersByTimeAsync(1);
    await h.task();
    h.svc.cancelQueued('main');
    expect(h.states()).toEqual(['working', 'stopped']);
  });
});

describe('a removed copy', () => {
  it('is reported as removed and made again from its branch, never replaced by the project folder', async () => {
    vi.useRealTimers();
    const dir = mkdtempSync(join(tmpdir(), 'ends-'));
    try {
      const project = join(dir, 'p');
      const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' });
      execFileSync('git', ['init', '-q', project]);
      writeFileSync(join(project, 'a.txt'), 'a');
      git(project, 'add', '.');
      git(project, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'a');
      const db = openDatabase(':memory:');
      const svc = new WorktreeService({ db, now: () => 1, log: () => undefined, root: join(dir, 'data'), allows: () => true, projects: { get: () => ({ id: 'p1', path: project }) }, chats: () => [], cwd: () => project, note: () => undefined });
      await svc.prepare({ id: 's1', projectId: 'p1', kind: 'claude' });
      const copy = svc.pathFor('s1')!;
      await svc.remove('s1');
      expect(existsSync(copy)).toBe(false);
      expect(svc.copyRemoved('s1')).toBe(true);
      await svc.restore('s1');
      expect(svc.pathFor('s1')).toBe(copy);
      expect(existsSync(join(copy, 'a.txt'))).toBe(true);
      await svc.remove('s1');
      svc.markInProjectFolder('s1');
      expect(svc.copyRemoved('s1')).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
