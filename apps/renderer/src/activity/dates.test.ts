import { describe, expect, it } from 'vitest';
import { ACTIVITY_DAY, activityAxisDay, activityDay, activityDayRange } from './dates';

describe('activity dates use one locale format', () => {
  const a = new Date(2026, 10, 14, 9).getTime();
  const b = new Date(2026, 10, 20, 18).getTime();
  it('a single day and each end of a range share the same options', () => {
    const one = new Date(a).toLocaleDateString(undefined, ACTIVITY_DAY);
    expect(activityDay(a)).toBe(one);
    expect(activityDayRange(a, b)).toBe(`${one} – ${activityDay(b)}`);
    expect(activityDayRange(a, a)).toBe(one);
  });
});

describe('axis labels stay short at 30 days', () => {
  it('a day number, with the month only on the first bar and where the month changes; no year', () => {
    const d = (m: number, day: number): number => new Date(2026, m, day, 12).getTime();
    expect(activityAxisDay(d(10, 14), null)).toBe(new Date(d(10, 14)).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }));
    expect(activityAxisDay(d(10, 15), d(10, 14))).toBe(new Date(d(10, 15)).toLocaleDateString(undefined, { day: 'numeric' }));
    expect(activityAxisDay(d(11, 1), d(10, 30))).toBe(new Date(d(11, 1)).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }));
    expect(activityAxisDay(d(10, 14), null)).not.toContain('2026');
  });
});
