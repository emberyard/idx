import { describe, expect, it } from 'vitest';
import { USAGE_ACTIVITY } from '#config';
import { ACTIVITY_DAY, activityDay, activityDayRange, activityLaneDay, axisLabels, rangeCrossesYear } from './dates';

const at = (y: number, m: number, d: number): number => new Date(y, m, d, 12).getTime();
const fmt = (ts: number, o: Intl.DateTimeFormatOptions): string => new Date(ts).toLocaleDateString(undefined, o);

describe('activity dates use one locale format', () => {
  const a = new Date(2026, 10, 14, 9).getTime();
  const b = new Date(2026, 10, 20, 18).getTime();
  it('a single day keeps its year; a range inside one year does not repeat it on every end', () => {
    expect(activityDay(a)).toBe(fmt(a, ACTIVITY_DAY));
    expect(activityDayRange(a, a)).toBe(activityDay(a));
    const r = activityDayRange(a, b);
    expect(r).not.toContain('2026');
    expect(r).toBe(`${fmt(a, { day: 'numeric' })} – ${fmt(b, { day: 'numeric', month: 'short' })}`);
    expect(activityDayRange(at(2026, 9, 29), at(2026, 10, 4))).toBe(`${fmt(at(2026, 9, 29), { day: 'numeric', month: 'short' })} – ${fmt(at(2026, 10, 4), { day: 'numeric', month: 'short' })}`);
  });
  it('the year appears only when the range crosses a year', () => {
    const r = activityDayRange(at(2026, 11, 30), at(2027, 0, 2));
    expect(r).toContain('2026');
    expect(r).toContain('2027');
    expect(rangeCrossesYear([at(2026, 11, 30), at(2027, 0, 2)])).toBe(true);
    expect(rangeCrossesYear([a, b])).toBe(false);
  });
  it('a lane row reads "Wed 18" and adds the year only across a year', () => {
    expect(activityLaneDay(at(2026, 10, 18), false)).toBe(fmt(at(2026, 10, 18), { weekday: 'short', day: 'numeric' }));
    expect(activityLaneDay(at(2026, 10, 18), false)).not.toContain('2026');
    expect(activityLaneDay(at(2026, 10, 18), true)).toContain('2026');
  });
});

describe('axis labels never need an ellipsis', () => {
  const thirty = Array.from({ length: 30 }, (_, i) => at(2026, 9, 22 + i));
  it('the month is its own line, on the first bar and where it changes (22 Oct, 1 Nov), never joined to the day number', () => {
    const l = axisLabels(thirty, USAGE_ACTIVITY.page.dailyLabelsMax);
    expect(l[0]).toEqual({ day: '22', month: fmt(thirty[0]!, { month: 'short' }) });
    const nov = thirty.findIndex((t) => new Date(t).getDate() === 1);
    expect(l[nov]).toEqual({ day: '1', month: fmt(thirty[nov]!, { month: 'short' }) });
    expect(l.filter((x) => x.month !== null)).toHaveLength(2);
    for (const x of l) { expect(x.day).not.toMatch(/[^0-9]/); expect(x.day.length).toBeLessThanOrEqual(2); }
  });
  it('thirty bars show at most the configured number of day numbers, and a short range shows every one', () => {
    const l = axisLabels(thirty, USAGE_ACTIVITY.page.dailyLabelsMax);
    expect(l.filter((x) => x.day !== '').length).toBeLessThanOrEqual(USAGE_ACTIVITY.page.dailyLabelsMax + 2);
    expect(axisLabels(thirty.slice(0, 7), USAGE_ACTIVITY.page.dailyLabelsMax).every((x) => x.day !== '')).toBe(true);
  });
});
