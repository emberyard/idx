import { describe, expect, it } from 'vitest';
import { limitBar } from '../src/limit-view.js';
import { limitView } from '../src/limit-view.js';
import { anyLimitLow, leftBar, limitChip, limitsHint, limitsRow, limitsTable, limitTimeLeft, type LimitsAccountInput } from '../src/limit-table.js';
import type { AccountUsage } from '../src/schemas/entities.js';

const NOW = new Date(2026, 11, 1, 12, 0).getTime();
const H = 3_600_000;
const M = 60_000;
const usage = (used: number | undefined, resetIn: number | undefined, extra: Partial<AccountUsage['windows'][number]> = {}): AccountUsage => ({
  accountId: 'x', updatedAt: NOW,
  windows: used === undefined && resetIn === undefined ? [] : [{ id: 'seven_day', ...(used !== undefined ? { percent: used } : {}), ...(resetIn !== undefined ? { resetsAt: NOW + resetIn } : {}), at: NOW, ...extra }],
});
const acct = (id: string, u: AccountUsage | undefined, more: Partial<LimitsAccountInput> = {}): LimitsAccountInput => ({ id, name: id, agent: 'claude', view: u ? limitView(u, NOW) : undefined, ...more });

describe('limitTimeLeft', () => {
  it('reads days and hours, hours and minutes, minutes', () => {
    expect(limitTimeLeft(NOW + 53 * H, NOW)).toBe('2d 5h');
    expect(limitTimeLeft(NOW + 48 * H, NOW)).toBe('2d');
    expect(limitTimeLeft(NOW + 5 * H + 10 * M, NOW)).toBe('5h 10m');
    expect(limitTimeLeft(NOW + 5 * H, NOW)).toBe('5h');
    expect(limitTimeLeft(NOW + 45 * M, NOW)).toBe('45m');
    expect(limitTimeLeft(NOW + 24 * H + 20 * M, NOW)).toBe('1d');
  });
  it('is undefined for unknown or past', () => {
    expect(limitTimeLeft(undefined, NOW)).toBeUndefined();
    expect(limitTimeLeft(NOW - M, NOW)).toBeUndefined();
  });
});

describe('limitsRow and limitsTable', () => {
  it('turns used into left and marks low in amber only when it is low and fresh', () => {
    expect(limitsRow(acct('a', usage(61, 30 * H)), NOW)).toMatchObject({ left: 39, low: false, resetIn: '1d 6h' });
    expect(limitsRow(acct('a', usage(85, 30 * H)), NOW)).toMatchObject({ left: 15, low: true });
    const stale = usage(85, 30 * H, { at: NOW - 30 * H });
    expect(limitsRow(acct('a', stale), NOW).low).toBe(false);
  });
  it('never turns an unknown figure into 0 and keeps every account listed', () => {
    const rows = limitsTable([acct('none', undefined), acct('a', usage(20, 5 * H)), acct('pay', undefined, { perUse: true }), acct('mine', usage(50, 5 * H))], 'mine', NOW);
    expect(rows.map((r) => r.id)).toEqual(['a', 'none', 'pay']);
    expect(rows[1]).toMatchObject({ left: undefined, note: 'Not reported' });
    expect(rows[2]).toMatchObject({ left: undefined, note: 'Pay per use' });
  });
  it('orders most left first', () => {
    const rows = limitsTable([acct('a', usage(80, H)), acct('b', usage(10, H)), acct('c', usage(50, H))], null, NOW);
    expect(rows.map((r) => r.id)).toEqual(['b', 'c', 'a']);
  });
  it('a reached window reads 0 left and low', () => {
    const r = limitsRow(acct('a', usage(100, H, { status: 'rejected' })), NOW);
    expect(r).toMatchObject({ left: 0, low: true, reached: true });
  });
});

describe('limitsHint', () => {
  it('fires for an account with a lot left that resets soon', () => {
    const rows = limitsTable([acct('Personal', usage(11, 29 * H)), acct('b', usage(10, 5 * 24 * H))], 'mine', NOW);
    expect(limitsHint(rows, NOW)).toBe('Personal resets in 1d 5h with 89% unused.');
  });
  it('stays silent when nothing qualifies', () => {
    expect(limitsHint(limitsTable([acct('a', usage(80, 5 * H)), acct('b', usage(10, 5 * 24 * H)), acct('c', undefined)], 'mine', NOW), NOW)).toBeUndefined();
    expect(limitsHint([], NOW)).toBeUndefined();
  });
  it('picks the account that resets first', () => {
    const rows = limitsTable([acct('late', usage(5, 40 * H)), acct('soon', usage(30, 10 * H))], 'mine', NOW);
    expect(limitsHint(rows, NOW)).toBe('soon resets in 10h with 70% unused.');
  });
});

describe('leftBar, limitChip, anyLimitLow', () => {
  it('fills with what is left', () => {
    const b = leftBar(limitBar({ percent: 61 }));
    expect(b).toMatchObject({ used: 39, figure: '39% left', state: 'ok' });
    expect(leftBar(limitBar({})).used).toBeUndefined();
    expect(leftBar(limitBar({ reached: true }))).toMatchObject({ used: 0, state: 'reached', figure: 'Limit reached' });
  });
  it('writes the message-box figure and leaves it out when not reported', () => {
    expect(limitChip(limitsRow(acct('Work', usage(61, 53 * H)), NOW))?.text).toBe('39% · 2d 5h');
    expect(limitChip(limitsRow(acct('Work', usage(61, undefined)), NOW))?.text).toBe('39%');
    expect(limitChip(limitsRow(acct('Work', undefined), NOW))).toBeUndefined();
    expect(limitChip(undefined)).toBeUndefined();
  });
  it('flags any low account', () => {
    expect(anyLimitLow([limitsRow(acct('a', usage(10, H)), NOW)])).toBe(false);
    expect(anyLimitLow([limitsRow(acct('a', usage(10, H)), NOW), limitsRow(acct('b', usage(90, H)), NOW)])).toBe(true);
  });
});
