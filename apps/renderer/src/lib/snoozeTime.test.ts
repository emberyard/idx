import { SNOOZE } from '#config';
import { describe, expect, it } from 'vitest';
import { pickedWakeAt, snoozeWakeAt, toLocalInput, wakeWords } from './snoozeTime';

/** IDX-698: the clock side of Snooze (local time; the clock is passed in). */
const local = (y: number, mo: number, d: number, h: number, mi = 0): number => new Date(y, mo - 1, d, h, mi, 0, 0).getTime();

describe('snoozeWakeAt', () => {
  const morning = local(2026, 10, 31, 10, 20);
  it('1 hour is an hour from now', () => { expect(snoozeWakeAt('hour', morning)).toBe(morning + 3_600_000); });
  it('This evening is 18:00 today', () => { expect(snoozeWakeAt('evening', morning)).toBe(local(2026, 10, 31, 18)); });
  it('This evening, when it is already evening (or within a minute of it), is later tonight: the fallback from now, never a time in the past', () => {
    const late = local(2026, 10, 31, 19, 5);
    expect(snoozeWakeAt('evening', late)).toBe(late + 7_200_000);
    const justBefore = local(2026, 10, 31, 17, 59, );
    expect(snoozeWakeAt('evening', justBefore + 30_000)).toBe(justBefore + 30_000 + 7_200_000);
  });
  it('Tomorrow morning is 09:00 on the next calendar day, also across a month end', () => {
    expect(snoozeWakeAt('morning', morning)).toBe(local(2026, 11, 1, 9));
    expect(snoozeWakeAt('morning', local(2026, 10, 31, 23, 59))).toBe(local(2026, 11, 1, 9));
  });
  it('Until it replies has no time; Pick a time asks', () => {
    expect(snoozeWakeAt('reply', morning)).toBeNull();
    expect(snoozeWakeAt('pick', morning)).toBe('pick');
  });
  it('every preset in the table is handled', () => {
    for (const p of SNOOZE.presets) expect(snoozeWakeAt(p.id, morning)).toBeDefined();
  });
});

describe('wakeWords', () => {
  const now = local(2026, 10, 31, 10, 20);
  it('says today, tomorrow, a weekday, a date, or until it replies', () => {
    expect(wakeWords(local(2026, 10, 31, 18), now)).toBe('Until 18:00');
    expect(wakeWords(local(2026, 11, 1, 9), now)).toBe('Until Tomorrow 09:00');
    expect(wakeWords(local(2026, 11, 4, 9), now)).toBe('Until Wed 09:00');
    expect(wakeWords(local(2026, 12, 20, 9), now)).toBe('Until 20 Dec 09:00');
    expect(wakeWords(null, now)).toBe('Until it replies');
  });
});

describe('a picked time', () => {
  const now = local(2026, 10, 31, 10, 20);
  it('round-trips through the input value', () => { expect(toLocalInput(local(2026, 11, 2, 7, 5))).toBe('2026-11-02T07:05'); });
  it('accepts a future time', () => { expect(pickedWakeAt('2026-11-02T07:05', now)).toEqual({ ok: true, at: local(2026, 11, 2, 7, 5) }); });
  it('refuses a past time, an empty value and a time too far away, with a plain reason', () => {
    expect(pickedWakeAt('2026-10-31T10:00', now)).toEqual({ ok: false, reason: SNOOZE.copy.pickPast });
    expect(pickedWakeAt('', now)).toEqual({ ok: false, reason: SNOOZE.copy.pickPast });
    expect(pickedWakeAt('2029-01-01T09:00', now)).toEqual({ ok: false, reason: SNOOZE.copy.pickFar(SNOOZE.maxDays) });
  });
});
