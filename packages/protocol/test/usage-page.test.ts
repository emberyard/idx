import { describe, expect, it } from 'vitest';
import { attributeShares, creditOutlook, projectRunOut } from '../src/observability.js';
import { DAY_MS, USAGE_PAGE } from '../src/config.js';

const H = 3_600_000;
const T = Date.UTC(2026, 9, 31, 12, 0, 0);
const R = T + 2 * DAY_MS;

describe('attributeShares (IDX-747 P4)', () => {
  it('splits a rise by the tokens that ran in the gap; a gap with no chat is unassigned', () => {
    const readings = [{ percent: 10, resetsAt: R, at: T }, { percent: 20, resetsAt: R, at: T + H }, { percent: 25, resetsAt: R, at: T + 2 * H }];
    const turns = [{ sessionId: 'a', at: T + 10 * 60_000, tokens: 300 }, { sessionId: 'b', at: T + 20 * 60_000, tokens: 100 }];
    const r = attributeShares(readings, turns);
    expect(r.bySession.get('a')).toBeCloseTo(7.5);
    expect(r.bySession.get('b')).toBeCloseTo(2.5);
    expect(r.unassigned).toBe(5);
  });
  it('a fall (window reset) or a changed reset time credits nobody', () => {
    const turns = [{ sessionId: 'a', at: T + 30 * 60_000, tokens: 100 }];
    expect(attributeShares([{ percent: 90, resetsAt: R, at: T }, { percent: 3, resetsAt: R + DAY_MS, at: T + H }], turns)).toEqual({ bySession: new Map(), unassigned: 0 });
    expect(attributeShares([{ percent: 5, resetsAt: R, at: T }, { percent: 8, resetsAt: R + DAY_MS, at: T + H }], turns).bySession.size).toBe(0);
  });
  it('a turn with no tokens reported takes no share', () => {
    const r = attributeShares([{ percent: 1, resetsAt: R, at: T }, { percent: 3, resetsAt: R, at: T + H }], [{ sessionId: 'a', at: T + 1, tokens: 0 }]);
    expect(r.bySession.size).toBe(0);
    expect(r.unassigned).toBe(2);
  });
});

describe('projectRunOut', () => {
  const rd = (p: number, at: number) => ({ percent: p, resetsAt: R, at });
  it('runs out at the pace of the last day; fine when it resets first or is not rising', () => {
    const now = T + 4 * H;
    const out = projectRunOut({ percent: 60, resetsAt: R, now, readings: [rd(20, T), rd(60, now)] });
    expect(out).toEqual({ kind: 'runs-out', at: now + 4 * H });
    expect(projectRunOut({ percent: 22, resetsAt: R, now, readings: [rd(20, T), rd(22, now)] }).kind).toBe('fine');
    expect(projectRunOut({ percent: 30, resetsAt: R, now, readings: [rd(30, T), rd(30, now)] }).kind).toBe('fine');
  });
  it('unknown with no percent, too little history or readings of another window; reached = now', () => {
    const now = T + 4 * H;
    expect(projectRunOut({ percent: undefined, resetsAt: R, now, readings: [] }).kind).toBe('unknown');
    expect(projectRunOut({ percent: 50, resetsAt: R, now, readings: [rd(50, now - USAGE_PAGE.projectionMinSpanMs / 2), rd(51, now)] }).kind).toBe('unknown');
    expect(projectRunOut({ percent: 50, resetsAt: R, now, readings: [{ percent: 1, resetsAt: R + 1, at: T }, { percent: 50, resetsAt: R + 1, at: now }] }).kind).toBe('unknown');
    expect(projectRunOut({ percent: 100, resetsAt: R, now, readings: [] })).toEqual({ kind: 'runs-out', at: now });
  });
});

describe('creditOutlook', () => {
  it('left = start - spent (not below 0); runs out by the recent daily average; no spend = no date', () => {
    const o = creditOutlook({ start: 100, spent: 30, spentLastDays: 14, days: 7, now: T });
    expect(o.left).toBe(70);
    expect(o.perDay).toBe(2);
    expect(o.runsOutAt).toBe(T + 35 * DAY_MS);
    expect(creditOutlook({ start: 10, spent: 40, spentLastDays: 0, days: 7, now: T })).toEqual({ left: 0, perDay: null, runsOutAt: null });
  });
});
