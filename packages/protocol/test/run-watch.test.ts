import { describe, expect, it } from 'vitest';
import { ACTIVITY_TABS } from '../src/config-activity-tabs.js';
import { RUN_WATCH, resolveRunLimit } from '../src/config-run-watch.js';
import { awakeMs, buildRunList, flagsFor, homeLine, inScope, keepsRunningLabels, noteSleep, jobsARestartCuts, restartCuts, orphanWhy, RunList, type RunFact, type RunRulesInput } from '../src/run-watch.js';

const H = 3_600_000;
const M = 60_000;
const NOW = 100 * H;
const fact = (o: Partial<RunFact> = {}): RunFact => ({
  id: 'task:a', kind: 'helper', name: 'Helper', sessionId: 's1', projectId: 'p1', project: 'Alpha',
  startedBy: { chatId: 's1', chatName: 'Chat', leadId: null, leadName: null, leadRole: null },
  startedAt: NOW - 1 * H, lastActivityAt: NOW - 1 * M, activityObserved: true, tokens: 1_000, parent: 'alive', alive: 'proven', pid: null, turn: false, canStop: true, canClear: false, ...o,
});
const rules = (o: Partial<RunRulesInput> = {}): RunRulesInput => ({ now: NOW, off: [], limits: {}, asleep: [], ...o });
const rulesOf = (f: RunFact, r: RunRulesInput = rules()): string[] => flagsFor(f, r).map((x) => x.rule);

describe('IDX-1604 Run watch rules', () => {
  it('Long run: over the limit flags; under does not; the limit and the switch are the person\'s', () => {
    expect(rulesOf(fact({ startedAt: NOW - 7 * H }))).toEqual(['long']);
    expect(rulesOf(fact({ startedAt: NOW - 5 * H }))).toEqual([]);
    expect(rulesOf(fact({ startedAt: NOW - 5 * H }), rules({ limits: { long: 4 } }))).toEqual(['long']);
    expect(rulesOf(fact({ startedAt: NOW - 7 * H }), rules({ off: ['long'] }))).toEqual([]);
    expect(RUN_WATCH.rules.long.defaultValue).toBe(6);
  });

  it('Long run: time the Mac slept is not running time', () => {
    const f = fact({ startedAt: NOW - 8 * H, lastActivityAt: null, activityObserved: false });
    expect(rulesOf(f)).toEqual(['long']);
    expect(rulesOf(f, rules({ asleep: [[NOW - 7 * H, NOW - 1 * H]] }))).toEqual([]);
    expect(awakeMs(NOW - 8 * H, NOW, [[NOW - 7 * H, NOW - 1 * H]])).toBe(2 * H);
    expect(awakeMs(10, 5, [])).toBe(0);
  });

  it('Long run: an idle chat process is not a long run; a chat counts only while its turn runs', () => {
    expect(rulesOf(fact({ kind: 'chat', startedAt: NOW - 9 * H, turn: false }))).toEqual([]);
    expect(rulesOf(fact({ kind: 'chat', startedAt: NOW - 9 * H, turn: true, lastActivityAt: NOW }))).toEqual(['long']);
  });

  it('a clock that went back flags nothing by time (no negative durations)', () => {
    expect(rulesOf(fact({ startedAt: NOW + 5 * H, lastActivityAt: NOW + 5 * H }))).toEqual([]);
    expect(rulesOf(fact({ startedAt: NOW - 9 * H, lastActivityAt: NOW - 9 * H }), rules({ clockBack: true }))).toEqual([]);
  });

  it('Silent: alive with no activity for the limit flags; activity not observed never does', () => {
    expect(rulesOf(fact({ lastActivityAt: NOW - 31 * M }))).toEqual(['silent']);
    expect(rulesOf(fact({ lastActivityAt: NOW - 29 * M }))).toEqual([]);
    expect(rulesOf(fact({ lastActivityAt: null, activityObserved: false }))).toEqual([]);
    expect(rulesOf(fact({ lastActivityAt: NOW - 3 * H, activityObserved: false, startedAt: NOW - 3 * H }))).toEqual([]);
    expect(rulesOf(fact({ lastActivityAt: NOW - 31 * M }), rules({ limits: { silent: 60 } }))).toEqual([]);
  });

  it('Silent: a sleeping Mac is not silence; a chat that waits for you is not silent', () => {
    expect(rulesOf(fact({ lastActivityAt: NOW - 3 * H }), rules({ asleep: [[NOW - 3 * H + 1, NOW - 1 * M]] }))).toEqual([]);
    expect(rulesOf(fact({ kind: 'chat', turn: false, lastActivityAt: NOW - 3 * H }))).toEqual([]);
  });

  it('No owner: archived or gone parent flags a helper, job, agent or Worker; a chat never', () => {
    expect(rulesOf(fact({ parent: 'gone' }))).toEqual(['orphan']);
    expect(rulesOf(fact({ parent: 'archived' }))).toEqual(['orphan']);
    expect(rulesOf(fact({ parent: 'idle' }))).toEqual([]);
    expect(rulesOf(fact({ kind: 'chat', parent: 'gone' }))).toEqual([]);
    const w = fact({ kind: 'worker', parent: 'gone', startedBy: { chatId: 'm', chatName: 'Lead', leadId: 'm', leadName: 'Lead', leadRole: 'team_lead' } });
    expect(rulesOf(w)).toEqual(['orphan']);
    expect(orphanWhy(w)).toContain('Team Lead');
    expect(orphanWhy({ ...w, startedBy: { ...w.startedBy, leadRole: 'ceo' } })).toContain('CEO');
    expect(orphanWhy(fact())).toBeNull();
  });

  it('Token cap: only helpers and Workers; unreported tokens never flag; 0 = no cap; the cap is the person\'s', () => {
    expect(rulesOf(fact({ tokens: 6_000_000 }))).toEqual(['token']);
    expect(rulesOf(fact({ tokens: 4_000_000 }))).toEqual([]);
    expect(rulesOf(fact({ tokens: null }))).toEqual([]);
    expect(rulesOf(fact({ tokens: 6_000_000, kind: 'job' }))).toEqual([]);
  });

  it('Token cap: a stored 0 means no cap', () => {
    expect(resolveRunLimit('token', 0)).toBe(0);
    expect(rulesOf(fact({ tokens: 99_000_000 }), rules({ limits: { token: 0 } }))).toEqual([]);
    expect(rulesOf(fact({ tokens: 2_000_000 }), rules({ limits: { token: 1_000 } }))).toEqual(['token']);
  });

  it('Leftover: a record nothing proves is only a leftover, never also long, silent or over the cap', () => {
    const f = fact({ alive: 'record', startedAt: NOW - 50 * H, lastActivityAt: NOW - 50 * H, tokens: 99_000_000, canStop: false, canClear: true });
    expect(rulesOf(f)).toEqual(['leftover']);
    expect(rulesOf(f, rules({ off: ['leftover'] }))).toEqual([]);
  });

  it('flags come in rule order and carry when they were first seen', () => {
    const f = fact({ parent: 'gone', startedAt: NOW - 9 * H, lastActivityAt: NOW - 2 * H, tokens: 9_000_000 });
    const flags = flagsFor(f, rules({ firstSeen: new Map([['task:a:orphan', 5]]) }));
    expect(flags.map((x) => x.rule)).toEqual(['orphan', 'token', 'long', 'silent']);
    expect(flags[0]).toMatchObject({ since: 5 });
    expect(flags[1]).toMatchObject({ since: null });
  });

  it('noteSleep records a gap longer than the wake gap and nothing else; a clock that went back records nothing', () => {
    expect(noteSleep([], 1_000, 1_000 + RUN_WATCH.wakeGapMs)).toEqual([]);
    expect(noteSleep([], 1_000, 1_000 + RUN_WATCH.wakeGapMs + 1)).toEqual([[1_000, 1_000 + RUN_WATCH.wakeGapMs + 1]]);
    expect(noteSleep([], 5_000, 1_000)).toEqual([]);
    expect(noteSleep([], null, 1_000)).toEqual([]);
    const many = Array.from({ length: RUN_WATCH.sleepSpansMax + 5 }, (_, i) => [i, i + 1] as const);
    expect(noteSleep(many, 0, RUN_WATCH.wakeGapMs * 2).length).toBe(RUN_WATCH.sleepSpansMax);
  });

  it('the list: counts cover everything, flagged rows first, the answer fits the schema, rows are capped', () => {
    const facts = [fact({ id: 'task:ok' }), fact({ id: 'task:old', startedAt: NOW - 9 * H }), fact({ id: 'proc:s1:9', kind: 'detached', pid: 9, alive: 'proven' }), fact({ id: 'task:rec', alive: 'record', canClear: true })];
    const l = buildRunList(facts, rules(), NOW);
    expect(RunList.safeParse(l).success).toBe(true);
    expect(l.counts).toMatchObject({ total: 4, flagged: 2, long: 1, leftover: 1, keepsRunning: 1 });
    expect(l.items.slice(0, 2).every((i) => i.flags.length > 0)).toBe(true);
    const big = buildRunList(Array.from({ length: RUN_WATCH.listMax + 30 }, (_, i) => fact({ id: `task:${i}` })), rules(), NOW);
    expect(big.items.length).toBe(RUN_WATCH.listMax);
    expect(big).toMatchObject({ truncated: true, counts: { total: RUN_WATCH.listMax + 30 } });
  });

  it('the Home line: only parts above zero, the person\'s limits in the words, nothing when nothing is flagged', () => {
    const zero = { total: 5, flagged: 0, long: 0, silent: 0, orphan: 0, token: 0, leftover: 0, keepsRunning: 0 };
    const limits = { longHours: 6, silentMinutes: 30, tokenThousands: 5000 };
    expect(homeLine(zero, limits)).toBeNull();
    expect(homeLine({ ...zero, long: 3, orphan: 1 }, limits)).toBe('3 things have run over 6 h · 1 has no owner · Review');
    expect(homeLine({ ...zero, long: 1 }, { ...limits, longHours: 2 })).toBe('1 thing has run over 2 h · Review');
  });

  it('scope: a Team Lead sees its own project, the CEO (no project) sees all; the Mac\'s keep-running list names detached things that are alive', () => {
    const items = buildRunList([fact({ id: 'a', projectId: 'p1' }), fact({ id: 'b', projectId: 'p2' })], rules(), NOW).items;
    expect(inScope(items, 'p1').map((i) => i.id)).toEqual(['a']);
    expect(inScope(items, undefined).length).toBe(2);
    expect(keepsRunningLabels([
      { kind: 'detached', name: 'npm run dev', alive: 'proven', project: 'Alpha' }, { kind: 'agent', name: 'Review', alive: 'proven', project: null },
      { kind: 'detached', name: 'gone', alive: 'record', project: null }, { kind: 'helper', name: 'h', alive: 'proven', project: null },
    ])).toEqual(['npm run dev (Alpha)', 'Review']);
  });
});

describe('IDX-1620 who started it', () => {
  it('names the lead once: "Team Lead api", "CEO", never "Team Lead Team Lead"', () => {
    expect(RUN_WATCH.copy.leadBy('team_lead', 'Team Lead')).toBe('Team Lead');
    expect(RUN_WATCH.copy.leadBy('team_lead', 'api')).toBe('Team Lead api');
    expect(RUN_WATCH.copy.leadBy('ceo', 'CEO')).toBe('CEO');
    expect(RUN_WATCH.copy.leadBy(null, 'ops')).toBe('lead ops');
  });
});

describe('IDX-1620 the usage record line', () => {
  it('says "1 reply", not "1 replies", and that it is the whole record', () => {
    expect(ACTIVITY_TABS.ledger.line('1', 'a', 'b', 'c')).toBe('1 reply recorded in all · a · b · c');
    expect(ACTIVITY_TABS.ledger.line('12,480', 'a', 'b', 'c')).toBe('12,480 replies recorded in all · a · b · c');
    expect(ACTIVITY_TABS.ledger.line('0', 'a', 'b', 'c')).toContain('0 replies recorded');
  });
});

describe('IDX-1644 what a restart cuts', () => {
  const it1 = (kind: RunFact['kind'], sessionId: string | null, alive: RunFact['alive'] = 'proven', chatName: string | null = null) => ({ kind, sessionId, alive, startedBy: { chatName } });
  it('counts live helpers and jobs per chat; not records, detached jobs, agents or chat rows', () => {
    expect(restartCuts([it1('helper', 'a', 'proven', 'Alpha chat'), it1('job', 'a'), it1('job', 'a'), it1('job', 'b'), it1('helper', 'b', 'record'), it1('detached', 'a'), it1('agent', 'a'), it1('chat', 'a'), it1('worker', 'a')]))
      .toEqual([{ sessionId: 'a', chatName: 'Alpha chat', helpers: 1, jobs: 2 }, { sessionId: 'b', chatName: null, helpers: 0, jobs: 1 }]);
  });
  it('nothing live is an empty answer', () => { expect(restartCuts([])).toEqual([]); });
});

describe('ticket 1863: jobsARestartCuts (what holds an update back)', () => {
  it('a detached job outlives the restart and does not count', () => {
    expect(jobsARestartCuts(1, [{ id: 'task:detached-a', kind: 'detached' }])).toBe(0);
  });
  it('the CLI\'s own jobs (a quiet monitor included) still count; scanned programs were never in the count', () => {
    expect(jobsARestartCuts(3, [{ id: 'task:detached-a', kind: 'detached' }, { id: 'task:mon', kind: 'job' }, { id: 'proc:s:12', kind: 'detached' }])).toBe(2);
    expect(jobsARestartCuts(0, [{ id: 'task:detached-a', kind: 'detached' }])).toBe(0);
  });
});
