import { describe, expect, it } from 'vitest';
import { SPEND_ALERTS, formatUsd, monthStopApplies, projectRunOut, resolveSpendLimits, spendAlerts } from '../src/config-spend.js';

const H = 3_600_000;

describe('spend alerts (IDX-747 P5)', () => {
  it('a new user gets $10 a day and $50 a month, a stored field overrides, 0 turns one off', () => {
    expect(resolveSpendLimits(undefined)).toEqual({ dayUsd: 10, monthUsd: 50, chatUsd: 0, atMonthLimit: 'warn' });
    expect(resolveSpendLimits({ dayUsd: 15, atMonthLimit: 'stop' })).toMatchObject({ dayUsd: 15, monthUsd: 50, atMonthLimit: 'stop' });
    expect(resolveSpendLimits({ dayUsd: 0 }).dayUsd).toBe(0);
  });
  it('alerts only when strictly past a line, month first, a zero line or unknown chat total never alerts', () => {
    const l = resolveSpendLimits({ chatUsd: 5 });
    expect(spendAlerts({ dayUsd: 10, monthUsd: 50, chatUsd: 5 }, l)).toEqual([]);
    expect(spendAlerts({ dayUsd: 10.01, monthUsd: 60, chatUsd: 6 }, l).map((a) => a.kind)).toEqual(['month', 'day', 'chat']);
    expect(spendAlerts({ dayUsd: 99, monthUsd: 99, chatUsd: null }, { ...l, dayUsd: 0, monthUsd: 0 })).toEqual([]);
  });
  it('stop applies only with action stop, a month line set and passed', () => {
    const stop = resolveSpendLimits({ atMonthLimit: 'stop' });
    expect(monthStopApplies(50.01, stop)).toBe(true);
    expect(monthStopApplies(50, stop)).toBe(false);
    expect(monthStopApplies(500, resolveSpendLimits({}))).toBe(false);
    expect(monthStopApplies(500, resolveSpendLimits({ atMonthLimit: 'stop', monthUsd: 0 }))).toBe(false);
  });
  it('formats dollars plainly', () => {
    expect(formatUsd(15.1)).toBe('$15.10');
    expect(formatUsd(9)).toBe('$9');
    expect(formatUsd(136.6)).toBe('$137');
  });
  it('projects the run-out time at the pace so far, and only when it is before the reset', () => {
    const now = 1_000_000_000;
    // 5h window, 3h gone (resets in 2h), 60% used: 20%/h, 40% left = 2h -> runs out exactly at the reset: not before it.
    expect(projectRunOut({ percent: 60, resetsAt: now + 2 * H, windowMs: 5 * H, now })).toBeNull();
    // 82% used after 3h: 27.3%/h, 18% left = 0.66h -> before the reset.
    const at = projectRunOut({ percent: 82, resetsAt: now + 2 * H, windowMs: 5 * H, now });
    expect(at).not.toBeNull();
    expect(at!).toBeGreaterThan(now);
    expect(at!).toBeLessThan(now + 2 * H);
    expect(Math.round((at! - now) / 60_000)).toBe(Math.round((18 / (82 / 180))));
  });
  it('says nothing when it cannot: unknown window, too early, too little used, already reset', () => {
    const now = 1_000_000_000;
    expect(projectRunOut({ percent: 90, resetsAt: now + 2 * H, windowMs: undefined, now })).toBeNull();
    expect(projectRunOut({ percent: 90, resetsAt: now + 5 * H - 1000, windowMs: 5 * H, now })).toBeNull();
    expect(projectRunOut({ percent: SPEND_ALERTS.paceMinPercent - 1, resetsAt: now + 2 * H, windowMs: 5 * H, now })).toBeNull();
    expect(projectRunOut({ percent: 90, resetsAt: now - 1, windowMs: 5 * H, now })).toBeNull();
  });
});
