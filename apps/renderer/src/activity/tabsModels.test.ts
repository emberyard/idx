import { describe, expect, it } from 'vitest';
import { ACTIVITY_TABS } from '@idx/protocol/config-activity-tabs';
import type { ActivityRow } from '@idx/protocol/observability';
import { defaultFilters, periodOf } from '../usage/activityModel';
import type { StripWindow } from '../usage/stripModel';
import { planRankOf, stateOf, groupByAgent, visibleRows, type LimitsRow } from './limitsTable';
import { presetDays, presetFor, rangeWords, sinceWords } from './rangeModel';
import { coverageNote, earlyWords, historyOf } from './resetsModel';
import { barShare, cacheShare, noThreads, tableOf } from './usageModel';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const NOW = new Date(2026, 11, 3, 12, 0, 0).getTime();

describe('ticket 1602: the range as words and days', () => {
  it('reads "4 Nov – 3 Dec 2026", one day alone, and carries both years across a new year', () => {
    expect(rangeWords(new Date(2026, 10, 4).getTime(), new Date(2026, 11, 3).getTime())).toBe('4 Nov – 3 Dec 2026');
    expect(rangeWords(new Date(2026, 11, 3).getTime(), new Date(2026, 11, 3, 23).getTime())).toBe('3 Dec 2026');
    expect(rangeWords(new Date(2026, 11, 30).getTime(), new Date(2027, 0, 2).getTime())).toBe('30 Dec 2026 – 2 Jan 2027');
  });
  it('presets give their days; All time needs the first record; This month starts on the 1st; the days of a preset are recognised', () => {
    expect(presetDays('today', NOW, '')).toEqual(['2026-12-03', '2026-12-03']);
    expect(presetDays('week', NOW, '')).toEqual(['2026-11-27', '2026-12-03']);
    expect(presetDays('thisMonth', NOW, '')).toEqual(['2026-12-01', '2026-12-03']);
    expect(presetDays('all', NOW, '')).toBeNull();
    expect(presetDays('all', NOW, '2026-09-12')).toEqual(['2026-09-12', '2026-12-03']);
    expect(presetFor('2026-11-27', '2026-12-03', NOW, '')).toBe('week');
    expect(presetFor('2026-11-02', '2026-11-05', NOW, '')).toBe('custom');
    expect(sinceWords('2026-09-12')).toBe('since 12 Sep 2026');
    expect(sinceWords('')).toBe(ACTIVITY_TABS.range.sinceUnknown);
  });
  it('periodOf: This month and All time', () => {
    const f = { ...defaultFilters(NOW), range: 'thisMonth' as const };
    expect(periodOf(f, NOW)).toEqual({ sinceMs: new Date(2026, 11, 1).getTime(), untilMs: null });
    expect(periodOf({ ...f, range: 'all', first: '2026-09-12' }, NOW).sinceMs).toBe(new Date(2026, 8, 12).getTime());
    expect(periodOf({ ...f, range: 'all', first: '' }, NOW).sinceMs).toBe(new Date(2026, 10, 4).getTime());
  });
  it('the default breakdown is by account', () => {
    expect(defaultFilters(NOW).group).toBe('account');
  });
});

const r = (o: Partial<ActivityRow>): ActivityRow => ({ turns: 1, chats: 1, inTotal: 100, cacheRead: 40, cacheWrite: null, out: 10, reasoning: null, costCliUsd: null, unpricedTurns: 0, durationMs: null, errorChats: 0, key: 'k', label: 'k', lastTs: 0, ...o });
describe('ticket 1602: the Usage table', () => {
  it('cache share and bar share are null when unknown, never 0; rows sort by what they wrote; the totals line names what it leaves out', () => {
    expect(cacheShare(r({ cacheRead: null }))).toBeNull();
    expect(cacheShare(r({ inTotal: 0 }))).toBeNull();
    expect(cacheShare(r({}))).toBe(40);
    expect(barShare(r({ out: 25 }), 100)).toBe(25);
    expect(barShare(r({ out: null }), 100)).toBeNull();
    const rows = Array.from({ length: 15 }, (_, i) => r({ key: `k${i}`, out: i }));
    const v = tableOf({ rows, rowCount: 15 }, false);
    expect(v.shown).toHaveLength(ACTIVITY_TABS.table.shown);
    expect(v.shown[0]!.key).toBe('k14');
    expect(v.totalsLine).toBe('includes 3 rows not shown');
    expect(tableOf({ rows, rowCount: 15 }, true).totalsLine).toBe('all rows');
    expect(tableOf({ rows: rows.slice(0, 3), rowCount: 20 }, true).totalsLine).toBe('includes 17 rows not shown');
  });
  it('a thread-of-work answer of only the unknown row is "no threads"', () => {
    expect(noThreads({ rows: [r({ key: '' })] })).toBe(true);
    expect(noThreads({ rows: [r({ key: '' }), r({ key: 'w1' })] })).toBe(false);
  });
});

const w = (o: Partial<StripWindow>): StripWindow => ({ id: 'seven_day', role: 'weekly', label: 'Weekly', short: 'Weekly', tooltip: 'seven_day', percent: 50, resetsAt: NOW + 3 * DAY, evenPace: undefined, pace: 'unknown', paceGap: undefined, reached: false, ...o });
describe('ticket 1602: the Limits table', () => {
  it('higher plans rank first; an unknown plan after the known ones; none last', () => {
    expect(planRankOf('Max 20x')).toBeLessThan(planRankOf('Pro'));
    expect(planRankOf('Pro')).toBeLessThan(planRankOf('Free'));
    expect(planRankOf('Something new')).toBeLessThan(planRankOf(null));
  });
  it('state words: low (amber), use before it resets, limit reached, not reported', () => {
    expect(stateOf(w({ percent: 91 }), NOW)).toBe('low');
    expect(stateOf(w({ percent: 100, reached: true }), NOW)).toBe('reached');
    expect(stateOf(w({ percent: 20, resetsAt: NOW + 5 * HOUR }), NOW)).toBe('use');
    expect(stateOf(w({ percent: 20, resetsAt: NOW + 4 * DAY }), NOW)).toBe('ok');
    expect(stateOf(w({ percent: 90, resetsAt: NOW + 5 * HOUR }), NOW)).toBe('low');
    expect(stateOf(w({ percent: undefined }), NOW)).toBe('notReported');
    expect(stateOf(null, NOW)).toBe('notReported');
  });
  it('grouped by agent, the agent with the highest plan first, inside it higher plans first then the fuller window; unused accounts fold', () => {
    const row = (id: string, agent: string, planRank: number, used: number, unused = false): LimitsRow => ({ id, label: id, plan: null, agent, planRank, kind: 'plan', main: w({ percent: used }), others: [], state: 'ok', unused, failure: undefined });
    const rows = [row('a', 'Gemini', 3, 10), row('b', 'Claude', 1, 10), row('c', 'Claude', 0, 5), row('d', 'Claude', 1, 80, true)];
    const g = groupByAgent(rows);
    expect(g.map((x) => x.agent)).toEqual(['Claude', 'Gemini']);
    expect(g[0]!.rows.map((x) => x.id)).toEqual(['c', 'd', 'b']);
    expect(visibleRows(rows, false)).toMatchObject({ folded: 1 });
    expect(visibleRows(rows, false).rows.map((x) => x.id)).not.toContain('d');
    expect(visibleRows(rows, true).folded).toBe(0);
  });
});

describe('ticket 1602: Used before each reset', () => {
  const row = (acc: string, weeksAgo: number, used: number, earlyMs: number) => ({ accountId: acc, windowId: 'seven_day', resetsAt: NOW - weeksAgo * 7 * DAY, usedPercent: used, readAt: NOW - weeksAgo * 7 * DAY - earlyMs });
  it('newest first, last eight weeks, "at least" only for a reading more than an hour early, summary figures over the lines', () => {
    const rows = [...Array.from({ length: 10 }, (_, i) => row('a', i + 1, 50 + i * 5, 0)), row('a', 1, 99, 3 * HOUR)];
    const [a] = historyOf({ rows: rows.slice(0, 10), firstReadingAt: { a: NOW - 80 * DAY } }, ['a']);
    expect(a!.lines).toHaveLength(8);
    expect(a!.lines[0]!.resetsAt).toBeGreaterThan(a!.lines[7]!.resetsAt);
    expect(a!.lines.every((l) => !l.atLeast)).toBe(true);
    const [b] = historyOf({ rows: [row('b', 1, 95, 2 * HOUR), row('b', 2, 62, 30 * 60_000), row('b', 3, 40, 0)], firstReadingAt: { b: NOW - 30 * DAY } }, ['b']);
    expect(b!.lines.map((l) => [l.usedPercent, l.atLeast, l.unusedPercent])).toEqual([[95, true, 5], [62, false, 38], [40, false, 60]]);
    expect(b).toMatchObject({ average: 66, high: 1, low: 2 });
    expect(coverageNote(b!, NOW)).toEqual({ since: NOW - 30 * DAY });
    expect(coverageNote(a!, NOW)).toBeNull();
  });
  it('an account with no ended week and no reading is left out; early words', () => {
    expect(historyOf({ rows: [], firstReadingAt: {} }, ['x'])).toEqual([]);
    expect(historyOf({ rows: [], firstReadingAt: { x: NOW } }, ['x'])).toHaveLength(1);
    expect(earlyWords(10 * 60_000)).toBe('at the reset');
    expect(earlyWords(5 * HOUR)).toBe('5 hours before the reset');
    expect(earlyWords(3 * DAY)).toBe('3 days before the reset');
  });
});
