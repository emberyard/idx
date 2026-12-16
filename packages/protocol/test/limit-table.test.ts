import { describe, expect, it } from 'vitest';
import { limitView } from '../src/limit-view.js';
import { limitChip, limitsGroups, limitsRow, limitsUseFirst, limitTimeLeft, planRank, windowUseFirst, type LimitsAccountInput } from '../src/limit-table.js';
import type { AccountUsage } from '../src/schemas/entities.js';

const NOW = new Date(2026, 11, 1, 12, 0).getTime();
const H = 3_600_000;
const M = 60_000;
const usage = (used: number | undefined, resetIn: number | undefined, extra: Partial<AccountUsage['windows'][number]> = {}): AccountUsage => ({
  accountId: 'x', updatedAt: NOW,
  windows: used === undefined && resetIn === undefined ? [] : [{ id: 'seven_day', ...(used !== undefined ? { percent: used } : {}), ...(resetIn !== undefined ? { resetsAt: NOW + resetIn } : {}), at: NOW, ...extra }],
});
const acct = (id: string, u: AccountUsage | undefined, more: Partial<LimitsAccountInput> = {}): LimitsAccountInput => ({ id, name: id, fullName: `Claude \u00b7 ${id}`, agent: 'claude', agentName: 'Claude', view: u ? limitView(u, NOW) : undefined, ...more });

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

describe('planRank', () => {
  it('orders Ultra above Max above Pro, a bigger multiplier first, unknown last', () => {
    const order = ['Ultra', 'Max 20x', 'Max 5x', 'Pro+', 'Pro', 'Free', undefined, 'Something else'];
    const sorted = [...order].reverse().sort((a, b) => { const x = planRank(a); const y = planRank(b); return x[0] - y[0] || x[1] - y[1]; });
    expect(sorted.slice(0, 6)).toEqual(order.slice(0, 6));
    expect(planRank('Something else')[0]).toBe(planRank(undefined)[0]);
  });
});

describe('limitsGroups', () => {
  it('puts the chat\'s agent and account first, then tier, then name; lists every account', () => {
    const groups = limitsGroups([
      acct('pro', usage(40, 5 * H), { name: 'B', plan: 'Pro' }),
      acct('max', usage(40, 5 * H), { name: 'C', plan: 'Max 20x' }),
      acct('mine', usage(40, 5 * H), { name: 'Z', plan: 'Pro' }),
      acct('plain', usage(40, 5 * H), { name: 'A' }),
      acct('agy', usage(40, 5 * H), { agent: 'gemini', agentName: 'Antigravity', plan: 'Ultra' }),
      acct('none', undefined, { agent: 'cursor', agentName: 'Cursor' }),
      acct('pay', undefined, { agent: 'cursor', agentName: 'Cursor', perUse: true }),
    ], 'mine', NOW);
    expect(groups.map((g) => g.name)).toEqual(['Claude', 'Antigravity', 'Cursor']);
    expect(groups[0]!.accounts.map((a) => a.id)).toEqual(['mine', 'max', 'pro', 'plain']);
    expect(groups[0]!.accounts[0]!.own).toBe(true);
    expect(groups[2]!.accounts.map((a) => [a.id, a.note])).toEqual([['none', 'Not reported'], ['pay', 'Pay per use']]);
  });
  it('shows every window of an account, never an unknown figure as 0', () => {
    const u: AccountUsage = { accountId: 'x', updatedAt: NOW, windows: [
      { id: 'five_hour', percent: 20, resetsAt: NOW + H, at: NOW },
      { id: 'seven_day', percent: 70, resetsAt: NOW + 50 * H, at: NOW },
      { id: 'seven_day_model_fable', percent: 10, resetsAt: NOW + 50 * H, at: NOW },
    ] };
    const a = limitsGroups([acct('x', u)], null, NOW)[0]!.accounts[0]!;
    expect(a.windows.map((w) => [w.window.id, w.window.left, w.resetIn])).toEqual([['five_hour', 80, '1h'], ['seven_day', 30, '2d 2h'], ['seven_day_model_fable', 90, '2d 2h']]);
    expect(a.note).toBeUndefined();
  });
});

describe('use it or lose it', () => {
  const view = (u: AccountUsage) => limitView(u, NOW).windows[0]!;
  it('flags a weekly window with at least 50% left that resets within a day', () => {
    expect(windowUseFirst(view(usage(50, 24 * H)), NOW)).toBe(true);
    expect(windowUseFirst(view(usage(40, 10 * H)), NOW)).toBe(true);
    expect(windowUseFirst(view(usage(51, 10 * H)), NOW)).toBe(false);
    expect(windowUseFirst(view(usage(20, 25 * H)), NOW)).toBe(false);
    expect(windowUseFirst(view(usage(20, undefined)), NOW)).toBe(false);
  });
  it('never flags a 5-hour window, an old reading or a used-up window', () => {
    expect(windowUseFirst(view({ accountId: 'x', updatedAt: NOW, windows: [{ id: 'five_hour', percent: 0, resetsAt: NOW + H, at: NOW }] }), NOW)).toBe(false);
    expect(windowUseFirst(view(usage(20, 10 * H, { at: NOW - 30 * H })), NOW)).toBe(false);
    expect(windowUseFirst(view(usage(100, 10 * H)), NOW)).toBe(false);
  });
  it('lists the flagged windows soonest reset first', () => {
    const groups = limitsGroups([acct('late', usage(5, 20 * H)), acct('soon', usage(30, 10 * H)), acct('no', usage(80, 5 * H))], null, NOW);
    expect(limitsUseFirst(groups).map((i) => [i.accountId, i.left, i.resetIn])).toEqual([['soon', 70, '10h'], ['late', 95, '20h']]);
    expect(limitsUseFirst([])).toEqual([]);
  });
});

describe('limitsRow and limitChip', () => {
  const row = (u: AccountUsage | undefined) => limitsRow('Work', u ? limitView(u, NOW) : undefined, NOW);
  it('turns used into left; amber only when low and fresh; red when used up', () => {
    expect(row(usage(65, 37 * H))).toMatchObject({ left: 35, low: false, reached: false, resetIn: '1d 13h' });
    expect(row(usage(85, 30 * H))).toMatchObject({ left: 15, low: true, reached: false });
    expect(row(usage(85, 30 * H, { at: NOW - 30 * H })).low).toBe(false);
    expect(row(usage(100, H, { status: 'rejected' }))).toMatchObject({ left: 0, low: false, reached: true });
  });
  it('writes the message-box figure and leaves it out when not reported', () => {
    expect(limitChip(row(usage(65, 37 * H)))?.text).toMatch(/^Week 35% left \u00b7 resets .+ \d\d:\d\d$/);
    expect(limitChip(row(usage(61, undefined)))?.text).toBe('Week 39% left');
    expect(limitChip(row(undefined))).toBeUndefined();
    expect(limitChip(undefined)).toBeUndefined();
  });
});
