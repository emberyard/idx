import { describe, expect, it } from 'vitest';
import {
  addDays,
  dayInRange,
  formatMonth,
  formatWhen,
  fromDate,
  interpret,
  monthCells,
  parseClock,
  parseDateTimeText,
  parseDay,
  quickWhen,
  timeAllowed,
  timeIds,
  toDay,
  weekStartsOn,
  weekdayHeads,
  withinBounds,
} from './dateTimeParse';

const NOW = new Date(2026, 10, 13, 15, 0, 0);
const around = fromDate(NOW, true);

describe('parseDateTimeText', () => {
  it('reads ISO locally, and a zone as a local clock', () => {
    expect(parseDateTimeText('2026-11-13T14:41', around)).toMatchObject({ y: 2026, mo: 11, d: 13, hh: 14, mm: 41, hasTime: true });
    expect(parseDateTimeText('2026-11-13 09:05:09', around)).toMatchObject({ hh: 9, mm: 5, hasTime: true });
    expect(parseDateTimeText('2026-11-13', around)).toMatchObject({ y: 2026, mo: 11, d: 13, hasTime: false });
    const abs = new Date('2026-11-13T22:30:00Z');
    expect(parseDateTimeText('2026-11-13T22:30:00Z', around)).toMatchObject({
      y: abs.getFullYear(), mo: abs.getMonth() + 1, d: abs.getDate(), hh: abs.getHours(), mm: abs.getMinutes(), hasTime: true,
    });
  });

  it('rejects impossible dates, bare hours, zero offsets and blanks', () => {
    for (const text of ['2026-11-31', '2026-02-29', '31 Nov 2026', '14', '25:00', 'in 0 hours', 'tomorrow 9', '', '   ', 'nope']) {
      expect(parseDateTimeText(text, around), text).toBeNull();
    }
    expect(parseDateTimeText('2024-02-29', around)).toMatchObject({ y: 2024, mo: 2, d: 29, hasTime: false });
  });

  it('reads clocks, relative words and named days', () => {
    expect(parseClock('12am')).toEqual({ hh: 0, mm: 0 });
    expect(parseClock('12pm')).toEqual({ hh: 12, mm: 0 });
    expect(parseClock('12:30 pm')).toEqual({ hh: 12, mm: 30 });
    expect(parseClock('1pm')).toEqual({ hh: 13, mm: 0 });
    expect(parseClock('9am')).toEqual({ hh: 9, mm: 0 });
    expect(parseDateTimeText('tomorrow', around)?.hasTime).toBe(false);
    expect(parseDateTimeText('13th Nov 2026', around)).toMatchObject({ y: 2026, mo: 11, d: 13, hasTime: false });
    expect(parseDateTimeText('November 13, 2026', around)).toMatchObject({ y: 2026, mo: 11, d: 13, hasTime: false });
    expect(parseDateTimeText('29 Feb 2024', around)).toMatchObject({ y: 2024, mo: 2, d: 29 });
  });

  it('keeps the surrounding clock when the text has no time', () => {
    expect(interpret('tomorrow', around, 'datetime')).toMatchObject({ ok: true, stored: '2026-11-14T15:00', outOfRange: false });
    expect(interpret('tomorrow 9am', around, 'datetime')).toMatchObject({ ok: true, stored: '2026-11-14T09:00' });
    expect(interpret('14:30', around, 'datetime')).toMatchObject({ ok: true, stored: '2026-11-13T14:30' });
    expect(interpret('yesterday', around, 'datetime')).toMatchObject({ ok: true, stored: '2026-11-12T15:00' });
    expect(interpret('next week', around, 'datetime')).toMatchObject({ ok: true, stored: '2026-11-20T09:00' });
    expect(interpret('in 1 hour', around, 'datetime')).toMatchObject({ ok: true, stored: '2026-11-13T16:00' });
    expect(interpret('in an hour', around, 'datetime')).toMatchObject({ ok: true, stored: '2026-11-13T16:00' });
    expect(interpret('in a minute', around, 'datetime')).toMatchObject({ ok: true, stored: '2026-11-13T15:01' });
    expect(interpret('in 90 minutes', around, 'datetime')).toMatchObject({ ok: true, stored: '2026-11-13T16:30' });
    expect(interpret('Nov 13 2026 2:30 pm', around, 'datetime')).toMatchObject({ ok: true, stored: '2026-11-13T14:30' });
    expect(interpret('tomorrow 9am', around, 'date')).toMatchObject({ ok: true, stored: '2026-11-14' });
    expect(interpret('nope', around, 'datetime')).toEqual({ ok: false });
  });
});

describe('bounds and quick choices', () => {
  const min = '2026-11-13T16:00';
  const max = '2026-11-20T09:00';

  it('compares a time at its minute and a day by overlap', () => {
    expect(withinBounds('2026-11-13T14:30', 'datetime', min, max)).toBe(false);
    expect(withinBounds('2026-11-14T09:00', 'datetime', min, max)).toBe(true);
    expect(withinBounds('2026-11-13T00:00', 'datetime', '2026-11-13')).toBe(true);
    expect(withinBounds('2026-11-20T23:59', 'datetime', undefined, '2026-11-20')).toBe(true);
    expect(withinBounds('2026-11-21T00:00', 'datetime', undefined, '2026-11-20')).toBe(false);
    expect(dayInRange('2026-11-12', '2026-11-13')).toBe(false);
    expect(dayInRange('2026-11-13', min)).toBe(true);
    expect(timeAllowed('2026-11-13', '09:00', min)).toBe(false);
    expect(timeAllowed('2026-11-13', '16:00', min)).toBe(true);
    expect(interpret('14:30', around, 'datetime', { min, max })).toMatchObject({ ok: true, stored: '2026-11-13T14:30', outOfRange: true });
  });

  it('offers the four snooze shortcuts from a fixed clock', () => {
    expect(quickWhen('hour', NOW)).toMatchObject({ d: 13, hh: 16, mm: 0 });
    expect(quickWhen('evening', NOW)).toMatchObject({ d: 13, hh: 18, mm: 0 });
    expect(quickWhen('morning', NOW)).toMatchObject({ d: 14, hh: 9, mm: 0 });
    expect(quickWhen('week', NOW)).toMatchObject({ d: 20, hh: 9, mm: 0 });
    expect(quickWhen('evening', new Date(2026, 10, 13, 19, 30, 0))).toMatchObject({ d: 14, hh: 18, mm: 0 });
    expect(quickWhen('evening', new Date(2026, 10, 13, 17, 59, 0))).toMatchObject({ d: 13, hh: 18, mm: 0 });
    expect(quickWhen('evening', new Date(2026, 10, 13, 17, 59, 30))).toMatchObject({ d: 14, hh: 18, mm: 0 });
  });

  it('inserts an off-grid clock into the half-hour list', () => {
    const ids = timeIds('14:41');
    expect(ids).toContain('14:30');
    expect(ids).toContain('14:41');
    expect(ids).toContain('15:00');
    expect(ids.indexOf('14:41')).toBe(ids.indexOf('14:30') + 1);
    expect(timeIds(null)).toHaveLength(48);
  });
});

describe('locale grid', () => {
  it('formats a human value and not the stored stamp', () => {
    const gb = formatWhen('2026-11-13T14:41', 'en-GB', 'datetime');
    const us = formatWhen('2026-11-13T14:41', 'en-US', 'datetime');
    expect(gb).not.toBe('2026-11-13T14:41');
    expect(gb).not.toBe(us);
    expect(gb).toMatch(/13/);
    expect(gb).toMatch(/14:41/);
    expect(us).toMatch(/2:41/);
    expect(formatWhen('2026-11-13T14:41', 'en-GB', 'date')).not.toMatch(/14:41/);
    expect(formatMonth(new Date(2026, 10, 1), 'en-GB')).toBe('November 2026');
  });

  it('starts the week where the locale says, and still covers the month', () => {
    const start = weekStartsOn('en-GB');
    expect(start).toBeGreaterThanOrEqual(0);
    expect(start).toBeLessThanOrEqual(6);
    expect(weekdayHeads('en-GB', start)).toHaveLength(7);
    const cells = monthCells(new Date(2026, 10, 1), start);
    expect(cells.length % 7).toBe(0);
    expect(cells.filter((c) => c.iso).map((c) => c.iso)).toContain('2026-11-01');
    expect(cells.filter((c) => c.iso)).toHaveLength(30);
    const first = parseDay('2026-11-01')!;
    const lead = (first.getDay() - start + 7) % 7;
    expect(cells[lead]?.iso).toBe('2026-11-01');
    expect(toDay(addDays(first, 29))).toBe('2026-11-30');
  });
});
