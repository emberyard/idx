import { describe, expect, it } from 'vitest';
import type { TimeDay } from '@idx/protocol/time-ledger';
import { splitBeforeRecording, timeTiles } from './timeModel';

const DAY = 86_400_000;
const T0 = new Date(2026, 10, 5).getTime();
const day = (i: number): TimeDay => ({ day: `d${i}`, start: T0 + i * DAY, end: T0 + (i + 1) * DAY, focus: 0, agent: 0, wait: 0, review: 0, notMeasured: DAY, lanes: { you: [], agents: [], waits: [], gaps: [] } }) as unknown as TimeDay;

describe('IDX-1183: days before recording began are one note, not seven hatched rows', () => {
  const days = [0, 1, 2, 3, 4, 5, 6].map(day);
  it('splits the leading run of days that ended before the first record', () => {
    const r = splitBeforeRecording(days, T0 + 6 * DAY + 1000);
    expect(r.before.map((d) => d.day)).toEqual(['d0', 'd1', 'd2', 'd3', 'd4', 'd5']);
    expect(r.shown.map((d) => d.day)).toEqual(['d6']);
  });
  it('keeps every day when recording began before the range, and when nothing was ever recorded (the region says so itself)', () => {
    expect(splitBeforeRecording(days, T0 - DAY).shown).toHaveLength(7);
    expect(splitBeforeRecording(days, null).shown).toHaveLength(7);
  });
  it('keeps the legend order (You, Agents, Waiting) whatever the sizes, and hides only a zero', () => {
    expect(timeTiles({ focus: 0, agent: 150_000, wait: 407_000 })).toEqual(['agent', 'wait']);
    expect(timeTiles({ focus: 1_000_000, agent: 3_000, wait: 90_000 })).toEqual(['focus', 'agent', 'wait']);
    expect(timeTiles({ focus: 3_000, agent: 9_000_000, wait: 0 })).toEqual(['focus', 'agent']);
    expect(timeTiles({ focus: 0, agent: 0, wait: 0 })).toEqual(['focus', 'agent', 'wait']);
  });
  it('all days before: nothing is drawn, all are named', () => {
    const r = splitBeforeRecording(days, T0 + 30 * DAY);
    expect(r.shown).toEqual([]);
    expect(r.before).toHaveLength(7);
  });
});
