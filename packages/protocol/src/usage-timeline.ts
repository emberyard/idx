import { z } from 'zod';
import { USAGE_TIMELINE, type FeatureGroup, type FeatureRow } from './config-usage-timeline.js';
import { localDay } from './observability.js';

/**
 * ticket 540: the pure arithmetic of "How I use IDX": feature coverage, hourly and daily rollups, the weekday x hour heatmap,
 * hurdles and wins. Inputs are rows the host already keeps (feature events of the usage ledger, spans of the time ledger); the
 * host reads, this module counts, the renderer draws. Nothing here invents a number: a thing never seen is "Never opened", a
 * stretch nobody measured is not in any total.
 */

const G = USAGE_TIMELINE.groups;
const FeatureGroupZ = z.enum(G);
const Ms = z.number().nonnegative();

export const CoverageState = z.enum(['used', 'rarely', 'never']);
export type CoverageState = z.infer<typeof CoverageState>;

export const CoverageRow = z.object({
  id: z.string(), group: FeatureGroupZ, label: z.string(), state: CoverageState,
  /** Uses inside the coverage window. */
  uses: z.number().int().nonnegative(),
  /** Last use ever recorded, null = never. */
  lastTs: z.number().nullable(),
});
export type CoverageRow = z.infer<typeof CoverageRow>;

export const HurdleKind = z.enum(['error', 'retry', 'stall', 'longWait']);
export type HurdleKind = z.infer<typeof HurdleKind>;
export const Example = z.object({ ts: z.number(), ms: Ms, sessionId: z.string().nullable(), projectId: z.string().nullable() });
export type Example = z.infer<typeof Example>;

export const UsageTimeline = z.object({
  /** False while the Labs switch is Off (no data is read then). */
  on: z.boolean(),
  from: z.number(), to: z.number(), now: z.number(),
  /** Whether the usage ledger is recording at all (it also feeds the time ledger). */
  recording: z.boolean(),
  /** Oldest feature event kept (counting began), null = none yet. */
  since: z.number().nullable(),
  coverage: z.array(CoverageRow),
  /** Your own time, `heat[weekday 0 = Monday][hour]` in ms. */
  heat: z.array(z.array(Ms)),
  hours: z.array(z.object({ day: z.string(), hour: z.number().int(), you: Ms, agent: Ms })),
  days: z.array(z.object({ day: z.string(), you: Ms, agent: Ms })),
  projects: z.array(z.object({ projectId: z.string().nullable(), you: Ms, agent: Ms })),
  clis: z.array(z.object({ cli: z.string().nullable(), you: Ms, agent: Ms })),
  surfaces: z.array(z.object({ group: FeatureGroupZ, uses: z.number().int().nonnegative() })),
  hurdles: z.array(z.object({ kind: HurdleKind, count: z.number().int().nonnegative(), examples: z.array(Example) })),
  wins: z.object({ count: z.number().int().nonnegative(), examples: z.array(Example) }),
});
export type UsageTimeline = z.infer<typeof UsageTimeline>;

export const UsageTimelineParams = z.object({ from: z.number(), to: z.number() });

export interface FeatureEvent { featureId: string; ts: number }
export interface SpanLike {
  kind: string; start: number; end: number | null; projectId: string | null; sessionId: string | null; cli: string | null; cause: string | null; endCause: string | null;
}

const DAY_MS = 86_400_000;

/** Used / Rarely / Never opened for every registry row. Events with ids outside the registry are ignored. */
export function coverageOf(events: readonly FeatureEvent[], now: number, registry: readonly FeatureRow[] = USAGE_TIMELINE.features): CoverageRow[] {
  const cfg = USAGE_TIMELINE.coverage;
  const windowStart = now - cfg.windowDays * DAY_MS;
  const stat = new Map<string, { uses: number; last: number }>();
  for (const e of events) {
    const s = stat.get(e.featureId) ?? { uses: 0, last: 0 };
    if (e.ts >= windowStart && e.ts <= now) s.uses += 1;
    if (e.ts > s.last) s.last = e.ts;
    stat.set(e.featureId, s);
  }
  const rows = registry.map((f): CoverageRow => {
    const s = stat.get(f.id);
    const uses = s?.uses ?? 0;
    const state: CoverageState = !s ? 'never' : uses >= cfg.usedMin ? 'used' : 'rarely';
    return { id: f.id, group: f.group, label: f.label, state, uses, lastTs: s ? s.last : null };
  });
  const rank = { used: 0, rarely: 1, never: 2 } as const;
  return rows.sort((a, b) => rank[a.state] - rank[b.state] || b.uses - a.uses || (b.lastTs ?? 0) - (a.lastTs ?? 0));
}

/** Calls `fn(hourStart, ms)` for each local hour a [s, e) stretch touches (steps by real hour boundaries, so DST is safe). */
function eachHour(s: number, e: number, fn: (hourStart: number, ms: number) => void): void {
  let t = s;
  while (t < e) {
    const d = new Date(t);
    const next = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + 1).getTime();
    const end = Math.min(Math.max(next, t + 1), e);
    fn(new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()).getTime(), end - t);
    t = end;
  }
}

const clip = (s: SpanLike, from: number, to: number, now: number): [number, number] | null => {
  const a = Math.max(s.start, from);
  const b = Math.min(s.end ?? now, to);
  return b > a ? [a, b] : null;
};

/** Heatmap (weekday x hour of your own time), hourly and daily rollups, and time by project and CLI, over [from, to). */
export function rollupsOf(spans: readonly SpanLike[], from: number, to: number, now: number): Pick<UsageTimeline, 'heat' | 'hours' | 'days' | 'projects' | 'clis'> {
  const heat = Array.from({ length: USAGE_TIMELINE.heatmap.weekdays }, () => Array.from({ length: USAGE_TIMELINE.heatmap.hours }, () => 0));
  const hours = new Map<number, { day: string; hour: number; you: number; agent: number }>();
  const days = new Map<string, { day: string; you: number; agent: number }>();
  const projects = new Map<string, { projectId: string | null; you: number; agent: number }>();
  const clis = new Map<string, { cli: string | null; you: number; agent: number }>();
  for (const s of spans) {
    const lane = s.kind === 'focus' ? 'you' : s.kind === 'agent' ? 'agent' : null;
    if (!lane) continue;
    const c = clip(s, from, to, now);
    if (!c) continue;
    eachHour(c[0], c[1], (hourStart, ms) => {
      const d = new Date(hourStart);
      if (lane === 'you') heat[(d.getDay() + 6) % 7]![d.getHours()]! += ms;
      const h = hours.get(hourStart) ?? { day: localDay(hourStart), hour: d.getHours(), you: 0, agent: 0 };
      h[lane] += ms;
      hours.set(hourStart, h);
      const day = days.get(h.day) ?? { day: h.day, you: 0, agent: 0 };
      day[lane] += ms;
      days.set(h.day, day);
    });
    const ms = c[1] - c[0];
    const p = projects.get(s.projectId ?? '') ?? { projectId: s.projectId, you: 0, agent: 0 };
    p[lane] += ms;
    projects.set(s.projectId ?? '', p);
    const k = clis.get(s.cli ?? '') ?? { cli: s.cli, you: 0, agent: 0 };
    k[lane] += ms;
    clis.set(s.cli ?? '', k);
  }
  const total = (r: { you: number; agent: number }): number => r.you + r.agent;
  return {
    heat,
    hours: [...hours.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v),
    days: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)),
    projects: [...projects.values()].sort((a, b) => total(b) - total(a)),
    clis: [...clis.values()].sort((a, b) => total(b) - total(a)),
  };
}

/** Feature uses in [from, to) per group ("by part of the app"). Ids outside the registry are not counted. */
export function surfacesOf(events: readonly FeatureEvent[], from: number, to: number, registry: readonly FeatureRow[] = USAGE_TIMELINE.features): UsageTimeline['surfaces'] {
  const group = new Map<string, FeatureGroup>(registry.map((f) => [f.id, f.group]));
  const n = new Map<FeatureGroup, number>();
  for (const e of events) {
    const g = group.get(e.featureId);
    if (g && e.ts >= from && e.ts < to) n.set(g, (n.get(g) ?? 0) + 1);
  }
  return G.filter((g) => n.has(g)).map((g) => ({ group: g, uses: n.get(g)! })).sort((a, b) => b.uses - a.uses);
}

/**
 * Hurdles from spans only: a turn that ended in an error; the same chat started again within `retryWithinMs` (a retry); a turn that ran
 * `stallMs` or more without finishing normally (a long step and a hang look alike from outside); a wait on you of `longWaitMs` or more.
 */
export function hurdlesOf(spans: readonly SpanLike[], from: number, to: number, now: number): UsageTimeline['hurdles'] {
  const H = USAGE_TIMELINE.hurdles;
  const agent = spans.filter((s) => s.kind === 'agent').sort((a, b) => a.start - b.start);
  const out: Record<HurdleKind, Example[]> = { error: [], retry: [], stall: [], longWait: [] };
  const ex = (s: SpanLike): Example => ({ ts: s.start, ms: (s.end ?? now) - s.start, sessionId: s.sessionId, projectId: s.projectId });
  agent.forEach((s, i) => {
    if (s.start < from || s.start >= to) return;
    if (s.endCause === 'error') {
      out.error.push(ex(s));
      const again = agent.slice(i + 1).find((n) => n.sessionId !== null && n.sessionId === s.sessionId && n.start >= (s.end ?? s.start) && n.start - (s.end ?? s.start) <= H.retryWithinMs);
      if (again) out.retry.push(ex(again));
    }
    if ((s.end ?? now) - s.start >= H.stallMs && s.endCause !== 'done') out.stall.push(ex(s));
  });
  for (const s of spans) {
    if (s.kind === 'wait' && s.start >= from && s.start < to && (s.end ?? now) - s.start >= H.longWaitMs) out.longWait.push(ex(s));
  }
  const kinds: HurdleKind[] = ['error', 'retry', 'stall', 'longWait'];
  return kinds.map((kind) => ({ kind, count: out[kind].length, examples: out[kind].sort((a, b) => b.ts - a.ts).slice(0, H.examples) }));
}

/** Wins: a turn that finished normally in a short time while nothing in that chat waited on you. */
export function winsOf(spans: readonly SpanLike[], from: number, to: number, now: number): UsageTimeline['wins'] {
  const W = USAGE_TIMELINE.wins;
  const waits = spans.filter((s) => s.kind === 'wait' && s.sessionId !== null);
  const found: Example[] = [];
  for (const s of spans) {
    if (s.kind !== 'agent' || s.endCause !== 'done' || s.end === null || s.start < from || s.start >= to) continue;
    const ms = s.end - s.start;
    if (ms < W.minMs || ms > W.maxMs) continue;
    if (waits.some((w) => w.sessionId === s.sessionId && w.start < s.end! && (w.end ?? now) > s.start)) continue;
    found.push({ ts: s.start, ms, sessionId: s.sessionId, projectId: s.projectId });
  }
  return { count: found.length, examples: found.sort((a, b) => b.ts - a.ts).slice(0, W.examples) };
}
