import { describe, expect, it } from 'vitest';
import { clockDay, relTime } from '../src/time.ts';

const now = new Date(2026, 10, 20, 15, 0, 0).getTime();

describe('one relative time for every phone surface', () => {
  it('says just now, minutes, hours, days in plain words', () => {
    expect(relTime(now - 20_000, now)).toBe('just now');
    expect(relTime(now - 60_000, now)).toBe('1 min ago');
    expect(relTime(now - 5 * 60_000, now)).toBe('5 min ago');
    expect(relTime(now - 3_600_000, now)).toBe('1 hr ago');
    expect(relTime(now - 3 * 3_600_000, now)).toBe('3 hr ago');
    expect(relTime(now - 2 * 86_400_000, now)).toBe('2 days ago');
  });
  it('names the day on a clock time', () => {
    expect(clockDay(new Date(2026, 10, 20, 9, 5).getTime(), now)).toMatch(/today$/);
    expect(clockDay(new Date(2026, 10, 19, 22, 5).getTime(), now)).toMatch(/yesterday$/);
    expect(clockDay(new Date(2026, 10, 10, 9, 5).getTime(), now)).not.toMatch(/today|yesterday/);
  });
});
