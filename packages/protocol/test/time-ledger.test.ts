import { describe, expect, it } from 'vitest';
import { dayBounds, mergeIntervals, rangeOf, sessionTotals, spansToCsv, summarizeSpans, TimeSummary, type TimeSpanRow } from '../src/time-ledger.js';

const H = 3_600_000;
const M = 60_000;
const DAY0 = new Date(2026, 9, 30).getTime(); // local midnight, Fri 30 Oct 2026

let n = 0;
const span = (kind: TimeSpanRow['kind'], start: number, end: number | null, over: Partial<TimeSpanRow> = {}): TimeSpanRow => ({
  id: `x${++n}`, kind, start, end, projectId: 'p1', sessionId: 's1', cli: 'claude', ticketKey: null, windowId: null, basis: 'exact', cause: null, endCause: null, closedByRestart: false, ...over,
});

describe('time ledger arithmetic (IDX-732)', () => {
  it('merges intervals and splits a range at local midnights', () => {
    expect(mergeIntervals([[5, 9], [0, 3], [3, 4], [8, 12], [20, 20]])).toEqual([[0, 4], [5, 12]]);
    const b = dayBounds(DAY0, DAY0 + 2 * 24 * H);
    expect(b.map((d) => d.day)).toEqual(['2026-10-30', '2026-10-31']);
    const w = rangeOf('week', DAY0 + 10 * H);
    expect(new Date(w.from).getDay()).toBe(1); // weeks start on Monday
    expect(dayBounds(w.from, w.to)).toHaveLength(7);
  });

  it('sums per kind, per chat, per ticket; agent time per chat AND as wall-clock; a span over midnight is split', () => {
    const rows = [
      span('focus', DAY0 + 23 * H, DAY0 + 25 * H, { ticketKey: 'IDX-1' }), // 23:00 to 01:00 next day
      span('agent', DAY0 + 10 * H, DAY0 + 11 * H),
      span('agent', DAY0 + 10 * H + 30 * M, DAY0 + 11 * H + 30 * M, { sessionId: 's2', basis: 'output', cli: 'gemini' }),
      span('wait', DAY0 + 12 * H, DAY0 + 12 * H + 10 * M, { cause: 'permission' }),
      span('wait', DAY0 + 13 * H, DAY0 + 13 * H + 2 * M, { cause: 'question' }),
      span('review', DAY0 + 23 * H, DAY0 + 23 * H + 5 * M),
    ];
    const s = summarizeSpans(rows, { from: DAY0, to: DAY0 + 48 * H, now: DAY0 + 48 * H, since: DAY0, enabled: true });
    expect(TimeSummary.safeParse(s).success).toBe(true);
    expect(s.totals).toMatchObject({ focus: 2 * H, agent: 2 * H, agentWall: 1.5 * H, agentOutput: H, wait: 12 * M, waits: 2, medianWaitMs: 6 * M, review: 5 * M });
    expect(s.days.map((d) => [d.day, d.focus])).toEqual([['2026-10-30', H], ['2026-10-31', H]]);
    expect(s.days[0]!.lanes.agents).toEqual([[DAY0 + 10 * H, DAY0 + 11 * H + 30 * M]]);
    expect(s.sessions.map((r) => r.sessionId).sort()).toEqual(['s1', 's2']);
    expect(s.tickets).toEqual([expect.objectContaining({ ticketKey: 'IDX-1', focus: 2 * H })]);
    expect(s.clis.find((c) => c.cli === 'gemini')).toMatchObject({ agent: H });
  });

  it('what nobody measured is reported by cause, never as zero: before recording, gaps, and an open span runs to now only', () => {
    const now = DAY0 + 12 * H;
    const rows = [
      span('gap', DAY0 + 9 * H, DAY0 + 10 * H, { cause: 'idle', sessionId: null }),
      span('gap', DAY0 + 10 * H, DAY0 + 10 * H + 30 * M, { cause: 'asleep', sessionId: null }),
      span('focus', DAY0 + 11 * H, null), // open
    ];
    const s = summarizeSpans(rows, { from: DAY0, to: DAY0 + 24 * H, now, since: DAY0 + 8 * H, enabled: true });
    expect(s.totals.gaps).toMatchObject({ before: 8 * H, idle: H, asleep: 30 * M, closed: 0, off: 0, locked: 0 });
    expect(s.totals.notMeasured).toBe(9.5 * H);
    expect(s.totals.focus).toBe(H); // to now, not to the end of the day
    expect(s.days[0]!.lanes.gaps.map((g) => g.cause)).toEqual(['before', 'idle', 'asleep']);
    // nothing recorded at all: the whole range so far is "before recording began"
    const none = summarizeSpans([], { from: DAY0, to: DAY0 + 24 * H, now, since: null, enabled: true });
    expect(none.totals.notMeasured).toBe(12 * H);
    expect(none.totals.focus).toBe(0);
  });

  it('session totals and CSV quoting', () => {
    const t = sessionTotals([span('focus', 0, 10), span('agent', 0, 30), span('wait', 5, 9), span('review', 2, 4), span('gap', 0, 100)], 100);
    expect(t).toEqual({ focus: 10, agent: 30, wait: 4, review: 2, waits: 1, since: 0 });
    const csv = spansToCsv([{ id: 'a', kind: 'wait', cause: 'say "hi", ok', end_ts: null }]);
    expect(csv.split('\n')[1]).toBe('a,wait,,,,,,,,,,,"say ""hi"", ok",,');
  });
});
