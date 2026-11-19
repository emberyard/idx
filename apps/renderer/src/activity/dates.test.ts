import { describe, expect, it } from 'vitest';
import { ACTIVITY_DAY, activityDay, activityDayRange } from './dates';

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
