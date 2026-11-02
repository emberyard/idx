import { afterEach, describe, expect, it } from 'vitest';
import { useAccountMeta } from '../accounts/meta';
import type { AccountUsage } from '../host/rpc';
import { makeProfile } from '../test/fixtures';
import { evenPacePercent, paceOf, stripAccounts } from './stripModel';

const HOUR = 3_600_000;
const NOW = Date.now();
const profiles = [
  makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' }),
  makeProfile({ id: 'work', label: 'Work', kind: 'claude-subscription' }),
  makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' }),
  makeProfile({ id: 'key', label: 'API key', kind: 'claude-api-key', metered: true }),
];
const usage = (id: string, five: number | undefined, week: number | undefined, fiveLeftH = 2): AccountUsage => ({
  accountId: id, updatedAt: NOW - 5 * 60_000,
  windows: [
    { id: 'five_hour', ...(five !== undefined ? { percent: five } : {}), resetsAt: NOW + fiveLeftH * HOUR },
    { id: 'seven_day', ...(week !== undefined ? { percent: week } : {}), resetsAt: NOW + 3 * 24 * HOUR },
  ],
});
afterEach(() => useAccountMeta.setState({ details: {}, usage: {}, loaded: false }));

describe('IDX-626: even pace', () => {
  it('is the share of the window already gone: 2 h left of 5 h = 60%; 3 days left of 7 = 57%', () => {
    expect(evenPacePercent('five_hour', NOW + 2 * HOUR, NOW)).toBe(60);
    expect(evenPacePercent('seven_day', NOW + 3 * 24 * HOUR, NOW)).toBe(57);
  });
  it('is unknown (no mark) for a window with no known length, no reset time, a past reset, or a reset further out than the window is long', () => {
    expect(evenPacePercent('overage', NOW + HOUR, NOW)).toBeUndefined();
    expect(evenPacePercent('five_hour', undefined, NOW)).toBeUndefined();
    expect(evenPacePercent('five_hour', NOW - 1, NOW)).toBeUndefined();
    expect(evenPacePercent('five_hour', NOW + 6 * HOUR, NOW)).toBeUndefined();
  });
  it('ahead / under / on pace with a tolerance; unknown when either side is missing (never 0)', () => {
    expect(paceOf(80, 60)).toEqual({ pace: 'ahead', gap: 20 });
    expect(paceOf(30, 60)).toEqual({ pace: 'under', gap: -30 });
    expect(paceOf(62, 60).pace).toBe('on');
    expect(paceOf(undefined, 60)).toEqual({ pace: 'unknown', gap: undefined });
    expect(paceOf(50, undefined).pace).toBe('unknown');
  });
});

describe('IDX-626: stripAccounts', () => {
  it('lists reporting accounts first, weekly then the 5-hour window; a CLI with no plan windows is kept as not reported; an account never heard from is left out', () => {
    const rows = stripAccounts(profiles, { personal: usage('personal', 40, 70), work: usage('work', 90, 10) }, { gemini: { plan: 'x' } as never }, NOW);
    expect(rows.map((r) => r.id)).toEqual(['personal', 'work', 'gemini']);
    expect(rows[0]!.windows.map((w) => w.id)).toEqual(['seven_day', 'five_hour']);
    expect(rows[2]).toMatchObject({ reported: false, planWindows: false, windows: [], cli: 'Gemini' });
  });
  it('an unreported percentage stays undefined, never 0', () => {
    const [row] = stripAccounts(profiles, { personal: { ...usage('personal', undefined, undefined), windows: [{ id: 'five_hour', status: 'rejected', resetsAt: NOW + HOUR }] } }, {}, NOW);
    expect(row!.windows[0]!.percent).toBeUndefined();
    expect(row!.windows[0]!.reached).toBe(true);
  });
});

