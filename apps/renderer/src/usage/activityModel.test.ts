import { describe, expect, it } from 'vitest';
import { USAGE_ACTIVITY } from '#config';
import type { ActivityRow, ActivityTotals } from '@idx/protocol/observability';
import { buildQuery, changePercent, defaultFilters, describeFilters, periodOf, sanitizeFilters, sortRows, timeRangeOf } from './activityModel';

const C = USAGE_ACTIVITY.copy;
const NOW = new Date(2026, 10, 5, 12).getTime();
const day = (y: number, m: number, d: number): number => new Date(y, m, d).getTime();
const totals = (o: Partial<ActivityTotals> = {}): ActivityTotals => ({ turns: 4, chats: 2, inTotal: 1000, cacheRead: null, cacheWrite: null, out: 500, reasoning: null, costCliUsd: 1.5, unpricedTurns: 1, durationMs: 60_000, errorChats: 1, ...o });
const row = (key: string, label: string | null, o: Partial<ActivityRow> = {}): ActivityRow => ({ ...totals(), key, label, lastTs: NOW, ...o });

describe('activity model (ticket 1165)', () => {
  it('ranges are whole local days: Today from midnight, 7 days is today and the six before, 30 days the 29 before', () => {
    const f = defaultFilters(NOW);
    expect(f.range).toBe('week');
    expect(f.group).toBe('account');
    expect(periodOf({ ...f, range: 'today' }, NOW)).toEqual({ sinceMs: day(2026, 10, 5), untilMs: null });
    expect(periodOf(f, NOW)).toEqual({ sinceMs: day(2026, 10, -1), untilMs: null });
    expect(periodOf({ ...f, range: 'month' }, NOW).sinceMs).toBe(day(2026, 9, 7));
  });
  it('stepping back moves whole periods: yesterday, the 7 days before', () => {
    const f = defaultFilters(NOW);
    expect(periodOf({ ...f, range: 'today', offset: 1 }, NOW)).toEqual({ sinceMs: day(2026, 10, 4), untilMs: day(2026, 10, 5) });
    expect(periodOf({ ...f, offset: 1 }, NOW)).toEqual({ sinceMs: day(2026, 10, -8), untilMs: day(2026, 10, -1) });
  });
  it('a custom range counts its end day; a bad or reversed one falls back to the last week', () => {
    const f = { ...defaultFilters(NOW), range: 'custom' as const };
    expect(periodOf({ ...f, from: '2026-11-01', to: '2026-11-02' }, NOW)).toEqual({ sinceMs: day(2026, 10, 1), untilMs: day(2026, 10, 3) });
    expect(periodOf({ ...f, from: '2026-11-04', to: '2026-11-02' }, NOW).sinceMs).toBe(day(2026, 10, -1));
  });
  it('the time range is whole days and never longer than the ledger allows', () => {
    const f = defaultFilters(NOW);
    expect(timeRangeOf(f, NOW, 31)).toEqual({ from: day(2026, 10, -1), to: day(2026, 10, 6) });
    expect(timeRangeOf({ ...f, range: 'today', offset: 1 }, NOW, 31)).toEqual({ from: day(2026, 10, 4), to: day(2026, 10, 5) });
    const long = timeRangeOf({ ...f, range: 'custom', from: '2026-01-01', to: '2026-11-05' }, NOW, 31);
    expect(Math.round((long.to - long.from) / 86_400_000)).toBe(31);
  });
  it('buildQuery maps each filter, including the account and ticket, and leaves unset ones out', () => {
    const f = { ...defaultFilters(NOW), group: 'chat' as const, cli: ['agy'], project: '__none', account: 'max', ticket: ' IDX-1 ', errorsOnly: true, longTurns: true, billing: 'metered' as const, minCost: '$2.5' };
    expect(buildQuery(f, NOW)).toMatchObject({ groupBy: 'chat', cli: ['agy'], projectId: [''], accountId: ['max'], ticket: 'IDX-1', status: ['error'], minDurationMs: USAGE_ACTIVITY.longTurnMs, billing: 'metered', minCostUsd: 2.5 });
    expect(Object.keys(buildQuery(defaultFilters(NOW), NOW)).sort()).toEqual(['groupBy', 'scope', 'sinceMs']);
  });
  it('change vs before is null when there is nothing to compare, never 0', () => {
    expect(changePercent(10, null)).toBeNull();
    expect(changePercent(null, 5)).toBeNull();
    expect(changePercent(10, 0)).toBeNull();
    expect(changePercent(150, 100)).toBe(50);
  });
  it('sorting puts a row with no figure last in both directions', () => {
    const rows = [row('a', 'a', { out: null }), row('b', 'b', { out: 5 }), row('c', 'c', { out: 9 })];
    expect(sortRows(rows, { key: 'out', dir: 'desc' }, 'cli').map((r) => r.key)).toEqual(['c', 'b', 'a']);
    expect(sortRows(rows, { key: 'out', dir: 'asc' }, 'cli').map((r) => r.key)).toEqual(['b', 'c', 'a']);
  });
  it('stored filters are checked field by field; the step is never stored', () => {
    const f = sanitizeFilters({ group: 'nonsense', range: 'month', cli: ['x', 5], errorsOnly: 'yes', from: 'bad', minCost: 7, offset: 4 }, NOW);
    expect(f.group).toBe(USAGE_ACTIVITY.defaultGroup);
    expect(f.range).toBe('month');
    expect(f.cli).toEqual(['x']);
    expect(f.errorsOnly).toBe(false);
    expect(f.offset).toBe(0);
    expect(sanitizeFilters({ group: 'account' }, NOW).group).toBe('account');
    expect(sanitizeFilters(null, NOW)).toEqual(defaultFilters(NOW));
  });
  it('describes the filter in words', () => {
    const f = { ...defaultFilters(NOW), cli: ['claude'], project: 'p1', account: 'max', bypassOnly: true };
    const text = describeFilters(f, NOW, () => 'idx', [], () => 'Claude Max');
    expect(text).toContain('Agent: Claude');
    expect(text).toContain('Project: idx');
    expect(text).toContain('Account: Claude Max');
    expect(text).toContain(C.bypassOnly);
  });
});
