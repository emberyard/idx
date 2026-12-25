import { afterEach, describe, expect, it } from 'vitest';
import { SCHEDULES, dueSchedules } from '@idx/protocol/config-schedules';
import { RpcError } from '@idx/protocol/rpc';
import type { ScheduleDraft } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';
import { openDatabase } from '../db/database.js';
import { ScheduleService, type ScheduleChat, type ScheduleDeps } from './schedule-service.js';

const at = (y: number, m: number, d: number, h: number, min: number): number => new Date(y, m - 1, d, h, min, 0, 0).getTime();

interface Harness {
  db: Db;
  svc: ScheduleService;
  created: { permissionMode: string; title: string; projectId: string }[];
  sent: { id: string; text: string }[];
  interrupted: string[];
  compared: unknown[];
  delegated: { confirmQuota?: boolean; task: string }[];
  sessions: Map<string, ScheduleChat>;
  setNow: (n: number) => void;
  advance: (ms: number) => void;
  accounts: { percent: number }[];
  flags: { room: number; tryN: boolean; lead: boolean; compare: boolean; delegate: 'start' | 'ask' | 'off' };
}

const open: Db[] = [];
afterEach(() => { while (open.length) open.pop()!.close(); });

function harness(start = at(2026, 11, 20, 8, 0), extra: Partial<ScheduleDeps> = {}): Harness {
  const db = openDatabase(':memory:');
  open.push(db);
  let now = start;
  const sessions = new Map<string, ScheduleChat>();
  const created: Harness['created'] = [];
  const sent: Harness['sent'] = [];
  const interrupted: string[] = [];
  const compared: unknown[] = [];
  const delegated: Harness['delegated'] = [];
  const accounts = [{ percent: 10 }];
  const flags: Harness['flags'] = { room: 1, tryN: true, lead: true, compare: true, delegate: 'start' };
  const deps: ScheduleDeps = {
    db, now: () => now, log: () => {},
    tryN: () => flags.tryN,
    lead: () => flags.lead,
    accounts: () => [{ id: 'a1', label: 'Personal', provider: 'claude', metered: false, windows: [{ id: 'five_hour', percent: accounts[0]!.percent }] }],
    project: (id) => (id === 'p1' ? { id, name: 'P' } : undefined),
    profile: (id) => (id === 'a1' ? { id, provider: 'claude', label: 'Personal' } : id === 'g1' ? { id, provider: 'grok', label: 'Grok' } : undefined),
    profilesFor: (kind) => (kind === 'claude' ? [{ id: 'a1', provider: 'claude', label: 'Personal' }] : []),
    session: (id) => sessions.get(id),
    create: async (p) => {
      const chat: ScheduleChat = { id: `s${created.length + 1}`, status: 'idle', archived: false, projectId: p.projectId };
      created.push({ permissionMode: p.permissionMode, title: p.title, projectId: p.projectId });
      sessions.set(chat.id, chat);
      return chat;
    },
    roomFor: () => flags.room,
    send: async (id, text) => { sent.push({ id, text }); },
    interrupt: async (id) => { interrupted.push(id); },
    compare: (p) => {
      compared.push(p);
      if (!flags.compare) return Promise.reject(new Error('compare missing'));
      return Promise.resolve({ lanes: p.lanes.map((_, i) => ({ sessionId: `lane${i + 1}` })) });
    },
    delegate: (p) => {
      delegated.push({ task: p.task, ...(p.confirmQuota === undefined ? {} : { confirmQuota: p.confirmQuota }) });
      if (flags.delegate === 'off') return Promise.reject(new Error('lead missing'));
      if (flags.delegate === 'ask') return Promise.resolve({ status: 'ask', reason: 'quota', profileId: 'a1', message: 'That account is near its usage limit. Choose another account or confirm.' });
      return Promise.resolve({ status: 'started', row: { childId: 'c1', mainId: p.mainId, sessionId: 'child1', task: p.task, cli: p.cli, profileId: 'a1', model: null, state: 'working', createdAt: now, startedAt: now, finishedAt: null, lastLine: '' } });
    },
  };
  return {
    db, svc: new ScheduleService({ ...deps, ...extra }), created, sent, interrupted, compared, delegated, sessions, accounts, flags,
    setNow: (n) => { now = n; },
    advance: (ms) => { now += ms; },
  };
}

const draft = (over: Partial<ScheduleDraft> = {}): ScheduleDraft => ({
  projectId: 'p1', prompt: 'Say pong', kind: 'claude', permissionMode: 'ask',
  cadence: { kind: 'daily', hour: 9, minute: 0 }, where: 'new', skipIfRunning: true,
  stopAfterMinutes: null, pauseNearLimit: true, catchUp: true, shape: 'one', ...over,
});

describe('ScheduleService', () => {
  it('fires the next clock time, not the moment it is saved, and a later tick does not repeat it', async () => {
    const h = harness();
    const item = h.svc.save(draft());
    expect(item.nextAt).toBe(at(2026, 11, 20, 9, 0));
    await h.svc.tick();
    expect(h.created).toHaveLength(0);
    h.setNow(item.nextAt!);
    await h.svc.tick();
    expect(h.created).toHaveLength(1);
    expect(h.sent.map((s) => s.text)).toEqual(['Say pong']);
    expect(h.svc.list().items[0]!.nextAt).toBe(at(2026, 11, 21, 9, 0));
    await h.svc.tick();
    expect(h.created).toHaveLength(1);
  });

  it('skips a slot while the previous run is still going, and Run now refuses without an extra skip', async () => {
    const h = harness();
    const item = h.svc.save(draft());
    const next = item.nextAt!;
    await h.svc.runNow(item.id);
    expect(h.svc.list().items[0]!.nextAt).toBe(next);
    h.sessions.get('s1')!.status = 'working';
    await expect(h.svc.runNow(item.id)).rejects.toThrow(SCHEDULES.copy.stillRunning);
    expect(h.svc.list().runs.filter((r) => r.state === 'skipped')).toHaveLength(0);
    h.setNow(next);
    await h.svc.tick();
    expect(h.created).toHaveLength(1);
    expect(h.svc.list().runs.some((r) => r.state === 'skipped' && r.reason === SCHEDULES.copy.skippedRunning)).toBe(true);
  });

  it('stops a run after the chosen number of minutes', async () => {
    const h = harness();
    const item = h.svc.save(draft({ stopAfterMinutes: 1 }));
    await h.svc.runNow(item.id);
    h.sessions.get('s1')!.status = 'working';
    h.advance(2 * 60_000);
    await h.svc.tick();
    expect(h.interrupted).toEqual(['s1']);
    expect(h.svc.list().runs[0]).toMatchObject({ state: 'stopped', reason: SCHEDULES.copy.stopped(1) });
  });

  it('pauses near the limit and clears only a limit pause when the account drops back', async () => {
    const h = harness();
    const item = h.svc.save(draft());
    h.accounts[0]!.percent = 90;
    await h.svc.tick();
    expect(h.svc.list().items[0]).toMatchObject({ paused: true, pausedBy: 'limit', needsYou: true });
    expect(h.svc.list().items[0]!.pauseReason).toContain('Personal');
    expect(h.svc.list().items[0]!.pauseReason).toContain('10%');
    expect(h.created).toHaveLength(0);
    h.accounts[0]!.percent = 10;
    await h.svc.tick();
    expect(h.svc.list().items[0]).toMatchObject({ paused: false, pausedBy: null });
    h.svc.setPaused(item.id, true);
    h.accounts[0]!.percent = 10;
    await h.svc.tick();
    expect(h.svc.list().items[0]).toMatchObject({ paused: true, pausedBy: 'you' });
  });

  it('catches up one missed run, or skips one when catch-up is off, then jumps ahead', async () => {
    const h = harness();
    const caught = h.svc.save(draft({ catchUp: true }));
    h.setNow(at(2026, 11, 23, 15, 0));
    await h.svc.tick();
    expect(h.created).toHaveLength(1);
    expect(h.svc.list().items[0]!.nextAt).toBe(at(2026, 11, 24, 9, 0));
    expect(h.svc.list().runs.filter((r) => r.scheduleId === caught.id)).toHaveLength(1);

    const skipped = h.svc.save(draft({ catchUp: false, prompt: 'other' }));
    h.db.prepare('UPDATE work_schedules SET next_at = ? WHERE id = ?').run(at(2026, 11, 20, 9, 0), skipped.id);
    await h.svc.tick();
    expect(h.created).toHaveLength(1);
    const skip = h.svc.list().runs.find((r) => r.scheduleId === skipped.id);
    expect(skip).toMatchObject({ state: 'skipped', reason: SCHEDULES.copy.missed });
    expect(h.svc.list().items.find((i) => i.id === skipped.id)!.nextAt).toBe(at(2026, 11, 24, 9, 0));
  });

  it('still runs inside the grace and does not treat that as a miss', async () => {
    const h = harness();
    const item = h.svc.save(draft({ catchUp: false }));
    h.setNow(item.nextAt! + 60_000);
    await h.svc.tick();
    expect(h.created).toHaveLength(1);
    expect(h.svc.list().runs[0]!.state).toBe('running');
  });

  it('refuses Run without asking unless this schedule confirmed it, and a stored flag of off starts in Ask first', async () => {
    const h = harness();
    expect(() => h.svc.save(draft({ permissionMode: 'bypass' }))).toThrow(RpcError);
    expect(() => h.svc.save(draft({ permissionMode: 'bypass' }))).toThrow(SCHEDULES.copy.withoutAskingRequired);
    const item = h.svc.save(draft({ permissionMode: 'bypass', allowWithoutAsking: true }));
    await h.svc.runNow(item.id);
    expect(h.created[0]!.permissionMode).toBe('bypass');

    const quiet = h.svc.save(draft({ prompt: 'quiet' }));
    h.db.prepare(`UPDATE work_schedules SET permission_mode = 'bypass', allow_without_asking = 0, next_at = ? WHERE id = ?`).run(h.svc.list().items.find((i) => i.id === quiet.id)!.nextAt, quiet.id);
    h.setNow(h.svc.list().items.find((i) => i.id === quiet.id)!.nextAt!);
    await h.svc.tick();
    expect(h.created.at(-1)!.permissionMode).toBe('ask');
  });

  it('does not turn Try it N ways or a lead into one chat when that path is missing or the agent cannot do it', async () => {
    const h = harness();
    expect(() => h.svc.save(draft({ shape: 'try', tryCount: 3, kind: 'dsh' }))).toThrow(/DeepSeek Harness/);
    flagsOff(h);
    expect(() => h.svc.save(draft({ shape: 'try', tryCount: 2 }))).toThrow(SCHEDULES.copy.tryOff);
    expect(() => h.svc.save(draft({ shape: 'lead', workerCount: 2 }))).toThrow(SCHEDULES.copy.leadOff);

    const item = h.svc.save(draft());
    h.db.prepare(`UPDATE work_schedules SET shape = 'try', try_count = 2, kind = 'dsh', next_at = ? WHERE id = ?`).run(at(2026, 11, 20, 8, 0), item.id);
    await h.svc.tick();
    expect(h.created).toHaveLength(0);
    expect(h.compared).toHaveLength(0);
    expect(h.svc.list().runs[0]!.reason).toContain('DeepSeek Harness');
    expect(h.svc.list().items[0]!.nextAt).not.toBe(at(2026, 11, 20, 8, 0));
    await h.svc.tick();
    expect(h.svc.list().runs.filter((r) => r.state === 'failed')).toHaveLength(1);
  });

  it('starts Try it N ways as research and a lead that is asked about stays needs you', async () => {
    const h = harness();
    const several = h.svc.save(draft({ shape: 'try', tryCount: 2, where: 'same' }));
    expect(several.where).toBe('new');
    await h.svc.runNow(several.id);
    expect(h.created).toHaveLength(0);
    expect(h.compared).toHaveLength(1);
    expect(h.svc.list().runs[0]!.sessionIds).toEqual(['lane1', 'lane2']);

    h.flags.delegate = 'ask';
    const lead = h.svc.save(draft({ shape: 'lead', workerCount: 2, prompt: 'Split the work' }));
    await h.svc.runNow(lead.id);
    const run = h.svc.list().runs.find((r) => r.scheduleId === lead.id)!;
    expect(run.state).toBe('needs_you');
    expect(run.reason).toContain('near its usage limit');
    expect(h.delegated.every((d) => d.confirmQuota === undefined)).toBe(true);
    expect(h.sent.some((s) => s.text.includes('2 helpers are doing this task'))).toBe(true);
  });

  it('reuses the same chat, and starts a new one when that chat is gone', async () => {
    const h = harness();
    const item = h.svc.save(draft({ where: 'same' }));
    await h.svc.runNow(item.id);
    h.sessions.get('s1')!.status = 'done';
    h.advance(SCHEDULES.settleMs + 1);
    await h.svc.tick();
    await h.svc.runNow(item.id);
    expect(h.created).toHaveLength(1);
    expect(h.sent).toHaveLength(2);
    h.sessions.get('s1')!.archived = true;
    h.advance(SCHEDULES.settleMs + 1);
    await h.svc.tick();
    await h.svc.runNow(item.id);
    expect(h.created).toHaveLength(2);
    expect(h.svc.list().runs.find((r) => r.sessionIds.includes('s2'))!.reason).toBe(SCHEDULES.copy.sameReplaced);
  });

  it('starts a new chat for every run when that is what was chosen', async () => {
    const h = harness();
    const item = h.svc.save(draft({ where: 'new' }));
    await h.svc.runNow(item.id);
    h.advance(SCHEDULES.settleMs + 1);
    await h.svc.tick();
    await h.svc.runNow(item.id);
    expect(h.created.map((c) => c.title)).toEqual(['Say pong', 'Say pong']);
    expect(h.sent.map((s) => s.id)).toEqual(['s1', 's2']);
  });

  it('waits out the settle window, then marks an idle run done and keeps one that needs you open', async () => {
    const h = harness();
    const item = h.svc.save(draft());
    await h.svc.runNow(item.id);
    await h.svc.tick();
    expect(h.svc.list().runs[0]!.state).toBe('running');
    h.advance(SCHEDULES.settleMs + 1);
    await h.svc.tick();
    expect(h.svc.list().runs[0]!.state).toBe('done');

    const other = h.svc.save(draft({ prompt: 'wait' }));
    await h.svc.runNow(other.id);
    h.sessions.get('s2')!.status = 'needs_you';
    h.advance(SCHEDULES.settleMs + 1);
    await h.svc.tick();
    expect(h.svc.list().runs.find((r) => r.scheduleId === other.id)!.state).toBe('needs_you');
    expect(h.svc.list().items.find((i) => i.id === other.id)!.needsYou).toBe(true);
  });

  it('refuses a shell schedule, a one-time run in the past, and an agent with no account', () => {
    const h = harness();
    expect(() => h.svc.save(draft({ kind: 'shell' }))).toThrow(SCHEDULES.copy.shellRefused);
    expect(() => h.svc.save(draft({ cadence: { kind: 'once', at: at(2026, 11, 20, 7, 0) } }))).toThrow(SCHEDULES.copy.passed);
    expect(() => h.svc.save(draft({ kind: 'grok' }))).toThrow(SCHEDULES.copy.noAccount);
    const hours = h.svc.save(draft({ cadence: { kind: 'hours', every: 2 } }));
    expect(hours.nextAt).toBe(at(2026, 11, 20, 8, 0) + 2 * 3_600_000);
  });

  it('Run now ignores a pause and does not move the next time', async () => {
    const h = harness();
    const item = h.svc.save(draft());
    h.svc.setPaused(item.id, true);
    await h.svc.runNow(item.id);
    expect(h.created).toHaveLength(1);
    expect(h.svc.list().items[0]!.nextAt).toBe(item.nextAt);
    expect(h.svc.list().items[0]!.pausedBy).toBe('you');
  });
});

function flagsOff(h: Harness): void {
  h.flags.tryN = false;
  h.flags.lead = false;
  h.flags.compare = false;
  h.flags.delegate = 'off';
}

describe('ticket 1919: a due run waits for room on the Mac', () => {
  it('says so, starts when there is room, and is never counted as missed', async () => {
    const h = harness();
    const item = h.svc.save(draft({ catchUp: false }));
    h.flags.room = 0;
    h.setNow(item.nextAt!);
    await h.svc.tick();
    expect(h.sent).toHaveLength(0);
    expect(h.svc.list().items[0]!.waitingRoom).toBe(true);
    h.advance(3 * 60 * 60_000); // far past the grace for a late run
    h.flags.room = 1;
    await h.svc.tick();
    expect(h.sent).toHaveLength(1);
    expect(h.svc.list().items[0]!.waitingRoom).toBeUndefined();
    expect(h.svc.list().runs.map((r) => r.state)).toEqual(['running']);
  });
});

// ticket 1972: a busy chat is not a full Mac, and a wait for a limit reset is not a run still going.
describe('ticket 1972 holds', () => {
  it('holds for its busy chat without saying the Mac is full or due soon, then runs once', async () => {
    const h = harness();
    const item = h.svc.save(draft({ where: 'same', catchUp: false, skipIfRunning: false }));
    h.setNow(item.nextAt!);
    await h.svc.tick();
    h.sessions.get('s1')!.status = 'needs_you';
    h.setNow(h.svc.list().items[0]!.nextAt!);
    await h.svc.tick();
    h.advance(3 * 86_400_000);
    await h.svc.tick();
    const held = h.svc.list().items[0]!;
    expect(held.waitingChat).toBe(true);
    expect(held.waitingRoom).toBeUndefined();
    expect(dueSchedules([held], at(2026, 11, 23, 9, 0) + SCHEDULES.graceMs * 2)).toEqual([]);
    h.sessions.get('s1')!.status = 'idle';
    await h.svc.tick();
    expect(h.sent).toHaveLength(2);
    expect(h.svc.list().items[0]!.waitingChat).toBeUndefined();
  });

  it('a run whose chat waits for a limit reset ends, so later runs are not skipped', async () => {
    const h = harness(undefined, { carryingOn: () => true, retrying: () => false });
    const item = h.svc.save(draft());
    h.setNow(item.nextAt!);
    await h.svc.tick();
    h.sessions.get('s1')!.status = 'error';
    h.advance(86_400_000);
    await h.svc.tick();
    expect(h.created).toHaveLength(2);
    expect(h.svc.list().runs.filter((r) => r.state === 'skipped')).toHaveLength(0);
  });
});
