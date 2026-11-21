import { describe, expect, it } from 'vitest';
import { SCHEDULES, cadenceError, describeCadence, fireDecision, nextFire, parseOnce } from '../src/config-schedules.js';

const at = (y: number, m: number, d: number, h: number, min: number): number => new Date(y, m - 1, d, h, min, 0, 0).getTime();

describe('schedule cadence', () => {
  it('fires every day at the clock, including the next day once that time has passed', () => {
    const daily = { kind: 'daily' as const, hour: 9, minute: 0 };
    expect(nextFire(daily, at(2026, 11, 20, 8, 0))).toBe(at(2026, 11, 20, 9, 0));
    expect(nextFire(daily, at(2026, 11, 20, 9, 0))).toBe(at(2026, 11, 21, 9, 0));
    expect(nextFire(daily, at(2026, 11, 20, 10, 0))).toBe(at(2026, 11, 21, 9, 0));
    expect(describeCadence(daily)).toBe('Every day at 09:00');
  });

  it('skips Saturday and Sunday for weekdays', () => {
    const weekdays = { kind: 'weekdays' as const, hour: 9, minute: 0 };
    expect(new Date(2026, 10, 21).getDay()).toBe(6);
    expect(nextFire(weekdays, at(2026, 11, 21, 10, 0))).toBe(at(2026, 11, 23, 9, 0));
    expect(nextFire(weekdays, at(2026, 11, 20, 8, 0))).toBe(at(2026, 11, 20, 9, 0));
    expect(describeCadence(weekdays)).toBe('Weekdays at 09:00');
  });

  it('steps every N hours from the anchor and skips the slot it is standing on', () => {
    const anchor = at(2026, 11, 20, 9, 0);
    const hours = { kind: 'hours' as const, every: 2, anchor };
    expect(nextFire(hours, anchor)).toBe(anchor + 2 * 3_600_000);
    expect(nextFire(hours, anchor + 3_600_000)).toBe(anchor + 2 * 3_600_000);
    expect(nextFire(hours, anchor + 2 * 3_600_000)).toBe(anchor + 4 * 3_600_000);
    expect(describeCadence({ kind: 'hours', every: 1 })).toBe('Every hour');
    expect(describeCadence(hours)).toBe('Every 2 hours');
    expect(cadenceError({ kind: 'hours', every: 0 }, anchor)).toBe(SCHEDULES.copy.badEvery);
  });

  it('keeps a future one-time run and rejects one that has passed', () => {
    const now = at(2026, 11, 21, 9, 0);
    expect(nextFire({ kind: 'once', at: now + 60_000 }, now)).toBe(now + 60_000);
    expect(nextFire({ kind: 'once', at: now }, now)).toBeNull();
    expect(cadenceError({ kind: 'once', at: now - 1 }, now)).toBe(SCHEDULES.copy.passed);
    expect(parseOnce('2026-11-21 09:00')).toBe(now);
    expect(parseOnce('yesterday')).toBeNull();
  });

  it('accepts a five-field cron line and rejects one this app cannot run', () => {
    const after = at(2026, 11, 21, 10, 0);
    expect(nextFire({ kind: 'cron', expr: '0 9 * * 1-5' }, after)).toBe(at(2026, 11, 23, 9, 0));
    expect(cadenceError({ kind: 'cron', expr: 'nope' }, after)).toBe(SCHEDULES.copy.badCron);
    expect(cadenceError({ kind: 'cron', expr: '0 9 * * 1-5' }, after)).toBeNull();
  });

  it('runs inside the grace, catches up once, or skips once, then jumps to the next future slot', () => {
    const cadence = { kind: 'daily' as const, hour: 9, minute: 0 };
    const due = at(2026, 11, 20, 9, 0);
    const onTime = fireDecision({ nextAt: due, now: due + 60_000, catchUp: false, cadence });
    expect(onTime).toEqual({ action: 'run', nextAt: at(2026, 11, 21, 9, 0) });

    const late = at(2026, 11, 23, 15, 0);
    const caught = fireDecision({ nextAt: due, now: late, catchUp: true, cadence });
    expect(caught.action).toBe('run');
    if (caught.action === 'run') expect(caught.nextAt).toBe(at(2026, 11, 24, 9, 0));

    const skipped = fireDecision({ nextAt: due, now: late, catchUp: false, cadence });
    expect(skipped).toEqual({ action: 'skip', nextAt: at(2026, 11, 24, 9, 0), reason: SCHEDULES.copy.missed });

    expect(fireDecision({ nextAt: due, now: due - 1, catchUp: true, cadence })).toEqual({ action: 'wait' });
    expect(fireDecision({ nextAt: null, now: late, catchUp: true, cadence })).toEqual({ action: 'wait' });

    const once = fireDecision({ nextAt: due, now: due, catchUp: true, cadence: { kind: 'once', at: due } });
    expect(once).toEqual({ action: 'run', nextAt: null });
  });
});
