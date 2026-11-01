import { describe, expect, it } from 'vitest';
import { LABS, SHORTCUTS, USAGE_LEDGER, finishedLab } from '../src/config.js';
import { USAGE_TIMELINE, menuFeatureId, shortcutFeatureId } from '../src/config-usage-timeline.js';
import { coverageOf, hurdlesOf, rollupsOf, surfacesOf, winsOf, type SpanLike } from '../src/usage-timeline.js';

const MIN = 60_000;
// Monday 2026-10-26 09:00 local.
const MON9 = new Date(2026, 9, 26, 9).getTime();
const span = (kind: string, s: number, e: number | null, over: Partial<SpanLike> = {}): SpanLike => ({ kind, start: MON9 + s * MIN, end: e === null ? null : MON9 + e * MIN, projectId: 'p1', sessionId: 's1', cli: 'claude', cause: null, endCause: null, ...over });

describe('feature registry (ticket 540)', () => {
  it('every id is valid for the ledger, unique, and never a free-text name', () => {
    const ids = USAGE_TIMELINE.features.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id, id).toMatch(USAGE_LEDGER.featureIdPattern);
      expect(id.length).toBeLessThanOrEqual(USAGE_LEDGER.featureIdMaxChars);
    }
  });
  it('a new shortcut (and its menu-bar command) joins the registry by itself', () => {
    const ids = new Set(USAGE_TIMELINE.features.map((f) => f.id));
    for (const s of SHORTCUTS) {
      expect(ids.has(shortcutFeatureId(s.id)), s.id).toBe(true);
      if ('menuLabel' in s) expect(ids.has(menuFeatureId(s.id)), s.id).toBe(true);
    }
  });
  it('is finished, so it is not a Labs switch', () => {
    expect(finishedLab(USAGE_TIMELINE.labId)).toBe(true);
    expect(LABS.features.find((f) => f.id === USAGE_TIMELINE.labId)).toBeUndefined();
  });
});

describe('coverageOf', () => {
  const now = MON9 + 5 * 24 * 60 * MIN;
  const ev = (featureId: string, daysAgo: number) => ({ featureId, ts: now - daysAgo * 24 * 60 * MIN });
  it('Used = usedMin uses in the window, Rarely = fewer, Never = not once; ids outside the registry are ignored', () => {
    const rows = coverageOf([ev('panel.files', 1), ev('panel.files', 2), ev('panel.files', 3), ev('panel.diff', 1), ev('chat.new', 1)], now);
    const by = (id: string) => rows.find((r) => r.id === id)!;
    expect(by('panel.files')).toMatchObject({ state: 'used', uses: 3 });
    expect(by('panel.diff')).toMatchObject({ state: 'rarely', uses: 1 });
    expect(by('panel.browser')).toMatchObject({ state: 'never', uses: 0, lastTs: null });
    expect(rows.find((r) => r.id === 'chat.new')).toBeUndefined();
    expect(rows).toHaveLength(USAGE_TIMELINE.features.length);
  });
  it('a use older than the window is Rarely (seen once, not lately), never "Never opened"', () => {
    const rows = coverageOf([ev('panel.files', USAGE_TIMELINE.coverage.windowDays + 10)], now);
    expect(rows.find((r) => r.id === 'panel.files')).toMatchObject({ state: 'rarely', uses: 0 });
  });
  it('orders Used, then Rarely, then Never opened', () => {
    const rows = coverageOf([ev('panel.diff', 1), ev('panel.files', 1), ev('panel.files', 1), ev('panel.files', 1)], now);
    expect(rows.slice(0, 2).map((r) => r.id)).toEqual(['panel.files', 'panel.diff']);
    expect(rows[rows.length - 1]!.state).toBe('never');
  });
});

describe('rollupsOf', () => {
  it('splits a stretch across hours, puts your time on the weekday x hour map and keeps agents off it', () => {
    const spans = [span('focus', 30, 90), span('agent', 0, 30, { cli: 'gemini', projectId: null }), span('gap', 0, 600), span('wait', 0, 10)];
    const r = rollupsOf(spans, MON9 - 60 * MIN, MON9 + 24 * 60 * MIN, MON9 + 5 * 60 * MIN);
    expect(r.heat[0]![9]).toBe(30 * MIN);
    expect(r.heat[0]![10]).toBe(30 * MIN);
    expect(r.heat.flat().reduce((a, b) => a + b, 0)).toBe(60 * MIN);
    expect(r.hours.map((h) => [h.hour, h.you, h.agent])).toEqual([[9, 30 * MIN, 30 * MIN], [10, 30 * MIN, 0]]);
    expect(r.days).toEqual([{ day: '2026-10-26', you: 60 * MIN, agent: 30 * MIN }]);
    expect(r.projects[0]).toMatchObject({ projectId: 'p1', you: 60 * MIN });
    expect(r.projects[1]).toMatchObject({ projectId: null, agent: 30 * MIN });
    expect(r.clis.map((c) => c.cli)).toEqual(['claude', 'gemini']);
  });
  it('clips to the range and counts a still-open span up to now', () => {
    const r = rollupsOf([span('focus', -30, null)], MON9, MON9 + 60 * MIN, MON9 + 15 * MIN);
    expect(r.days[0]!.you).toBe(15 * MIN);
  });
  it('is all zeros, never invented, with nothing recorded', () => {
    const r = rollupsOf([], MON9, MON9 + 60 * MIN, MON9);
    expect(r.heat.flat().every((v) => v === 0)).toBe(true);
    expect(r.hours).toEqual([]);
  });
});

describe('surfacesOf', () => {
  it('counts registry uses per group in the range', () => {
    const s = surfacesOf([{ featureId: 'panel.files', ts: MON9 }, { featureId: 'panel.diff', ts: MON9 }, { featureId: 'settings.labs', ts: MON9 }, { featureId: 'panel.files', ts: MON9 - 10 * 24 * 60 * MIN }, { featureId: 'nope.x', ts: MON9 }], MON9 - MIN, MON9 + MIN);
    expect(s).toEqual([{ group: 'panel', uses: 2 }, { group: 'settings', uses: 1 }]);
  });
});

describe('hurdlesOf and winsOf', () => {
  const H = USAGE_TIMELINE.hurdles;
  const now = MON9 + 600 * MIN;
  const from = MON9 - MIN;
  const to = MON9 + 600 * MIN;
  const kind = (r: ReturnType<typeof hurdlesOf>, k: string) => r.find((h) => h.kind === k)!;
  it('an error, a retry in the same chat soon after, a stall and a long wait', () => {
    const spans = [
      span('agent', 0, 5, { endCause: 'error' }),
      span('agent', 6, 8, { endCause: 'done' }), // retry (within the window)
      span('agent', 20, 22, { endCause: 'error', sessionId: 's2' }),
      span('agent', 22 + H.retryWithinMs / MIN + 1, 50, { endCause: 'done', sessionId: 's2' }), // too late: not a retry
      span('agent', 100, 100 + H.stallMs / MIN + 1, { endCause: 'stopped', sessionId: 's3' }),
      span('wait', 200, 200 + H.longWaitMs / MIN, { cause: 'permission' }),
      span('wait', 300, 302),
    ];
    const r = hurdlesOf(spans, from, to, now);
    expect(kind(r, 'error').count).toBe(2);
    expect(kind(r, 'retry').count).toBe(1);
    expect(kind(r, 'stall').count).toBe(1);
    expect(kind(r, 'longWait').count).toBe(1);
  });
  it('a long turn that finished normally is not a stall; a still-running one past the limit is', () => {
    expect(kind(hurdlesOf([span('agent', 0, 90, { endCause: 'done' })], from, to, now), 'stall').count).toBe(0);
    expect(kind(hurdlesOf([span('agent', 0, null)], from, to, now), 'stall').count).toBe(1);
  });
  it('limits examples and lists the newest first', () => {
    const spans = Array.from({ length: H.examples + 3 }, (_, i) => span('agent', i * 10, i * 10 + 1, { endCause: 'error', sessionId: `s${i}` }));
    const e = kind(hurdlesOf(spans, from, to, now), 'error');
    expect(e.count).toBe(H.examples + 3);
    expect(e.examples).toHaveLength(H.examples);
    expect(e.examples[0]!.ts).toBeGreaterThan(e.examples[1]!.ts);
  });
  it('a win is a quick finished turn with no wait in that chat; a wait, a slow turn and an error are not', () => {
    const W = USAGE_TIMELINE.wins;
    const quick = W.minMs / MIN + 1; // minutes, so > minMs
    const spans = [
      span('agent', 0, 1, { endCause: 'done', sessionId: 'a' }),
      span('agent', 10, 11, { endCause: 'done', sessionId: 'b' }), span('wait', 10, 11, { sessionId: 'b' }), // waited on you
      span('agent', 20, 20 + W.maxMs / MIN + 1, { endCause: 'done', sessionId: 'c' }), // too slow
      span('agent', 40, 41, { endCause: 'error', sessionId: 'd' }),
      span('agent', 50, 50 + W.minMs / MIN / 2, { endCause: 'done', sessionId: 'e' }), // too fast to count (under minMs)
      span('agent', 60, 61, { endCause: 'done', sessionId: 'f' }), span('wait', 60, 61, { sessionId: 'other' }), // another chat's wait does not matter
    ];
    expect(quick).toBeGreaterThan(0);
    const r = winsOf(spans, from, to, now);
    expect(r.count).toBe(2);
    expect(r.examples.map((x) => x.sessionId)).toEqual(['f', 'a']);
  });
});
