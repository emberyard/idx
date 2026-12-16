import { describe, expect, it } from 'vitest';
import { coverageOf, dayBounds, mergeIntervals, percentile, rangeOf, releaseRows, sessionTotals, spansToCsv, summarizeSpans, ticketUrl, TimeSummary, turnTimeline, validTrackerBase, waitInsights, worklogSpent, worklogSuggestion, type TimeRelease, type TimeSpanRow } from '../src/time-ledger.js';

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
    expect(s.totals).toMatchObject({ focus: 2 * H, agent: 2 * H, agentWall: 1.5 * H, agentOutput: H, wait: 12 * M, waitWall: 12 * M, waits: 2, medianWaitMs: 6 * M, review: 5 * M });
    expect(s.days.map((d) => [d.day, d.focus])).toEqual([['2026-10-30', H], ['2026-10-31', H]]);
    expect(s.days[0]!.lanes.agents).toEqual([[DAY0 + 10 * H, DAY0 + 11 * H + 30 * M]]);
    const overlap = summarizeSpans([
      span('wait', DAY0 + 12 * H, DAY0 + 12 * H + 10 * M, { sessionId: 's1' }),
      span('wait', DAY0 + 12 * H, DAY0 + 12 * H + 10 * M, { sessionId: 's2' }),
      span('agent', DAY0 + 12 * H, DAY0 + 12 * H + 4 * M),
    ], { from: DAY0, to: DAY0 + 24 * H, now: DAY0 + 24 * H, since: DAY0, enabled: true });
    // Chats waiting at the same time count once. The sum would be longer than the agents worked; the wall time is not.
    expect(overlap.totals.wait).toBe(20 * M);
    expect(overlap.totals.waitWall).toBe(10 * M);
    expect(overlap.totals.waitWall).toBeLessThanOrEqual(overlap.totals.agent + 10 * M);
    expect(overlap.totals.waitWall).toBeLessThan(overlap.totals.wait);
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

describe('worklog suggestions (IDX-732 P3)', () => {
  it('ticketDays: per ticket and local day, newest first; a span over midnight is split; review is part of focus; chats counted once', () => {
    const rows = [
      span('focus', DAY0 + 23 * H, DAY0 + 25 * H, { ticketKey: 'IDX-1' }),
      span('review', DAY0 + 23 * H, DAY0 + 23 * H + 10 * M, { ticketKey: 'IDX-1' }),
      span('agent', DAY0 + 10 * H, DAY0 + 11 * H, { ticketKey: 'IDX-1' }),
      span('agent', DAY0 + 10 * H, DAY0 + 10 * H + 30 * M, { ticketKey: 'IDX-1', sessionId: 's2' }),
      span('agent', DAY0 + 12 * H, DAY0 + 12 * H + 20 * M, { ticketKey: 'IDX-2' }),
      span('agent', DAY0 + 12 * H, DAY0 + 13 * H, { ticketKey: null }), // no key: no card
    ];
    const s = summarizeSpans(rows, { from: DAY0, to: DAY0 + 48 * H, now: DAY0 + 48 * H, since: DAY0, enabled: true });
    expect(TimeSummary.safeParse(s).success).toBe(true);
    expect(s.ticketDays.map((t) => [t.day, t.ticketKey, t.focus, t.review, t.agent, t.chats])).toEqual([
      ['2026-10-31', 'IDX-1', H, 0, 0, 1],
      ['2026-10-30', 'IDX-1', H, 10 * M, 90 * M, 2],
      ['2026-10-30', 'IDX-2', 0, 0, 20 * M, 1],
    ]);
  });

  it('a suggestion: your time and agent time apart, a one-line comment, minutes rounded; too little measured = no card', () => {
    const day = { day: '2026-10-30', ticketKey: 'IDX-732', focus: 42 * M + 20_000, review: 12 * M, agent: 70 * M, wait: 5 * M, chats: 2 };
    const w = worklogSuggestion(day)!;
    expect(w).toMatchObject({ spent: '42m', youMs: day.focus, agentMs: 70 * M, reviewMs: 12 * M });
    expect(w.comment).toBe('IDX-732: 42m of my time, agents worked 1h 10m across 2 chats.');
    expect(w.comment).not.toContain('\n');
    expect(w.copyText).toBe(`2026-10-30 · 42m\n${w.comment}`);
    expect(worklogSuggestion({ ...day, focus: 0 })).toMatchObject({ spent: '1h 10m', comment: 'IDX-732: agents worked 1h 10m across 2 chats.' });
    expect(worklogSuggestion({ ...day, focus: 30_000, agent: 20_000 })).toBeNull();
    expect(worklogSpent(3 * H)).toBe('3h');
    expect(worklogSpent(61 * M)).toBe('1h 1m');
  });

  it('ticketUrl: {key} is replaced, otherwise the key is appended; only http(s); a bad key or empty base gives null', () => {
    expect(ticketUrl('https://x.atlassian.net/browse/', 'IDX-732')).toBe('https://x.atlassian.net/browse/IDX-732');
    expect(ticketUrl('https://x.atlassian.net/browse', 'IDX-732')).toBe('https://x.atlassian.net/browse/IDX-732');
    expect(ticketUrl('https://t.example/issues?id={key}&x=1', 'IDX-732')).toBe('https://t.example/issues?id=IDX-732&x=1');
    expect(ticketUrl('', 'IDX-732')).toBeNull();
    expect(ticketUrl(undefined, 'IDX-732')).toBeNull();
    expect(ticketUrl('javascript:alert(1)//{key}', 'IDX-732')).toBeNull();
    expect(ticketUrl('file:///etc/', 'IDX-732')).toBeNull();
    expect(ticketUrl('https://x.test/', '../etc')).toBeNull();
    expect(validTrackerBase('https://x.test/browse/')).toBe(true);
    expect(validTrackerBase('x.test/browse')).toBe(false);
    expect(validTrackerBase('http://x.test/browse/')).toBe(false); // IDX-1747: https only
  });
});

describe('Diagnostics history arithmetic (IDX-732 P5)', () => {
  it('turn timeline: newest first, capped; possibly stuck = 30 min or more and not done / needs_you, or still running; a restart close is named', () => {
    const rows = [
      span('agent', DAY0 + 1 * H, DAY0 + 1 * H + 5 * M, { endCause: 'done' }),
      span('agent', DAY0 + 2 * H, DAY0 + 3 * H, { endCause: 'done' }), // long but finished normally
      span('agent', DAY0 + 4 * H, DAY0 + 5 * H, { endCause: 'stopped' }), // long, stopped
      span('agent', DAY0 + 6 * H, null), // still running, long
      span('agent', DAY0 + 7 * H, DAY0 + 7 * H + 40 * M, { closedByRestart: true, endCause: null }),
      span('focus', DAY0 + 6 * H, DAY0 + 7 * H),
    ];
    const t = turnTimeline(rows, DAY0 + 8 * H, 4);
    expect(t).toHaveLength(4);
    expect(t.map((x) => [x.start - DAY0, x.stuck, x.endCause])).toEqual([[7 * H, true, 'restart'], [6 * H, true, null], [4 * H, true, 'stopped'], [2 * H, false, 'done']]);
    expect(turnTimeline(rows, DAY0 + 8 * H, 50).find((x) => x.start === DAY0 + 6 * H)?.stuck).toBe(true);
    expect(turnTimeline([span('agent', DAY0, null)], DAY0 + 10 * M, 5)[0]!.stuck).toBe(false);
  });

  it('needs-you response times: median and p90 overall, by where answered (Mac vs phone), by cause, by day; the oldest open wait', () => {
    const w = (min: number, endCause: string | null, cause = 'permission', at = 9 * H): TimeSpanRow => span('wait', DAY0 + at, endCause === null ? null : DAY0 + at + min * M, { cause, endCause });
    const rows = [
      w(1, 'answered'), w(2, 'answered', 'question'), w(3, 'answered'), w(4, 'answered'), w(50, 'answered', 'error'),
      w(10, 'phone', 'permission', 9 * H + 10 * M), w(20, 'phone'), w(5, 'dismissed'), w(7, 'auto'),
      w(0, null, 'question', 11 * H),
    ];
    const s = waitInsights(rows, DAY0, DAY0 + 24 * H, DAY0 + 12 * H);
    expect(s.total).toMatchObject({ n: 9, median: 5 * M });
    expect(s.total.p90).toBe(50 * M); // nearest rank: the 9th of 9
    expect(s.byWhere.mac).toEqual({ n: 5, median: 3 * M, p90: 50 * M });
    expect(s.byWhere.phone).toEqual({ n: 2, median: 15 * M, p90: 20 * M });
    expect(s.byWhere.dismissed.n).toBe(1);
    expect(s.byWhere.auto.median).toBe(7 * M);
    expect(s.byCause.permission).toMatchObject({ n: 7, median: 5 * M });
    expect(s.byCause.question).toMatchObject({ n: 1, median: 2 * M });
    expect(s.byCause.error).toMatchObject({ n: 1, p90: 50 * M });
    expect(s.byDay).toEqual([expect.objectContaining({ day: '2026-10-30', n: 9, median: 5 * M })]);
    expect(s.open).toBe(1);
    expect(s.oldestOpenSince).toBe(DAY0 + 11 * H);
    expect(waitInsights([], DAY0, DAY0 + H, DAY0).total).toEqual({ n: 0, median: null, p90: null });
    expect(percentile([], 0.9)).toBeNull();
  });

  it('coverage: per day, the hours that passed since recording began and how many were measured; days before recording are left out; "before" is not a gap', () => {
    const rows = [span('gap', DAY0 + 12 * H, DAY0 + 14 * H, { cause: 'asleep', sessionId: null }), span('gap', DAY0 + 20 * H, DAY0 + 21 * H, { cause: 'idle', sessionId: null })];
    const s = summarizeSpans(rows, { from: DAY0 - 24 * H, to: DAY0 + 24 * H, now: DAY0 + 22 * H, since: DAY0 + 8 * H, enabled: true });
    const c = coverageOf(s);
    expect(c).toEqual([{ day: '2026-10-30', start: DAY0, elapsed: 14 * H, measured: 11 * H }]); // 08:00 to 22:00 = 14 h, minus 2 h asleep and 1 h idle
    expect(coverageOf({ days: [], now: DAY0, since: null })).toEqual([]);
  });

  it('release rows: download time = found to downloaded, restart time = restart asked to running on the new version', () => {
    const e = (id: number, kind: TimeRelease['kind'], version: string, ts: number, fromVersion: string | null = null) => ({ id, ts, kind, version, fromVersion, detail: null });
    const r = releaseRows([e(1, 'started', '0.1.56', 0), e(2, 'found', '0.1.57', 10 * M), e(3, 'ready', '0.1.57', 14 * M), e(4, 'restart', '0.1.57', 60 * M), e(5, 'started', '0.1.57', 61 * M, '0.1.56'), e(6, 'installed', '0.1.57', 61 * M, '0.1.56')]);
    expect(r.find((x) => x.kind === 'ready')?.tookMs).toBe(4 * M);
    expect(r.find((x) => x.kind === 'installed')?.tookMs).toBe(M);
    expect(r.find((x) => x.kind === 'started')?.tookMs).toBeNull();
  });
});
