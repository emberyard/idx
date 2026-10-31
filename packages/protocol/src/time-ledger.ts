import { z } from 'zod';
import { TIME_LEDGER } from './config-time-ledger.js';
import { localDay } from './observability.js';

/**
 * IDX-732 time ledger: the wire shapes and the pure arithmetic over stored spans (clip to a range, split into local days, sum per
 * project / chat / CLI / ticket, merge into swimlanes). The host stores and serves; the renderer only draws. A stretch nobody
 * measured is reported as such (by cause), never as zero time.
 */

export const TimeSpanKind = z.enum(TIME_LEDGER.kinds);
export const TimeSpanBasis = z.enum(TIME_LEDGER.bases);

/** One stored span (the `time_spans` row, camelCase). `end` null = still open. */
export const TimeSpanRow = z.object({
  id: z.string(),
  kind: TimeSpanKind,
  start: z.number(),
  end: z.number().nullable(),
  projectId: z.string().nullable(),
  sessionId: z.string().nullable(),
  cli: z.string().nullable(),
  ticketKey: z.string().nullable(),
  windowId: z.string().nullable(),
  basis: TimeSpanBasis,
  /** wait: permission / question / error; gap: idle / locked / asleep / closed / off. */
  cause: z.string().nullable(),
  /** wait: answered / phone / dismissed / auto; agent: done / needs_you / error / stopped / asleep / off. */
  endCause: z.string().nullable(),
  /** The span was left open by a crash or a hard quit and closed at its last heartbeat on the next start. */
  closedByRestart: z.boolean(),
});
export type TimeSpanRow = z.infer<typeof TimeSpanRow>;

export const TimeStatus = z.object({
  enabled: z.boolean(),
  rows: z.number().int().nonnegative(),
  /** Local day of the oldest span; null when empty. */
  since: z.string().nullable(),
  idleLimitMs: z.number().int().positive(),
  open: z.number().int().nonnegative(),
});
export type TimeStatus = z.infer<typeof TimeStatus>;

const Ms = z.number().nonnegative();
const Interval = z.tuple([z.number(), z.number()]);
const GapCauseOrBefore = z.enum([...TIME_LEDGER.gapCauses, 'before']);
export type TimeGapKey = z.infer<typeof GapCauseOrBefore>;

export const TimeTotals = z.object({
  focus: Ms,
  /** Agent time summed per chat (two chats working side by side for 10 min = 20 min). */
  agent: Ms,
  /** Wall-clock with at least one agent working. */
  agentWall: Ms,
  /** Agent time judged from terminal output (CLIs without hooks), part of `agent`. */
  agentOutput: Ms,
  wait: Ms,
  waitWall: Ms,
  review: Ms,
  /** Every stretch of the range nobody measured (gaps + before recording began); `gaps` says why. */
  notMeasured: Ms,
  gaps: z.record(GapCauseOrBefore, Ms),
  waits: z.number().int().nonnegative(),
  medianWaitMs: z.number().nullable(),
  restartClosed: z.number().int().nonnegative(),
});
export type TimeTotals = z.infer<typeof TimeTotals>;

export const TimeGroupRow = z.object({
  key: z.string(),
  projectId: z.string().nullable(),
  sessionId: z.string().nullable(),
  cli: z.string().nullable(),
  ticketKey: z.string().nullable(),
  focus: Ms,
  agent: Ms,
  wait: Ms,
  review: Ms,
  waits: z.number().int().nonnegative(),
});
export type TimeGroupRow = z.infer<typeof TimeGroupRow>;

export const TimeDay = z.object({
  day: z.string(),
  start: z.number(),
  end: z.number(),
  focus: Ms,
  agent: Ms,
  agentWall: Ms,
  wait: Ms,
  review: Ms,
  notMeasured: Ms,
  lanes: z.object({
    you: z.array(Interval),
    agents: z.array(Interval),
    waits: z.array(Interval),
    gaps: z.array(z.object({ s: z.number(), e: z.number(), cause: GapCauseOrBefore })),
  }),
});
export type TimeDay = z.infer<typeof TimeDay>;

export const TimeSummary = z.object({
  from: z.number(),
  to: z.number(),
  now: z.number(),
  /** When recording began (oldest span start); null = nothing recorded yet. */
  since: z.number().nullable(),
  enabled: z.boolean(),
  idleLimitMs: z.number(),
  totals: TimeTotals,
  projects: z.array(TimeGroupRow),
  sessions: z.array(TimeGroupRow),
  clis: z.array(TimeGroupRow),
  tickets: z.array(TimeGroupRow),
  days: z.array(TimeDay),
});
export type TimeSummary = z.infer<typeof TimeSummary>;

/** `time.session`: one chat's totals over everything recorded (the chat header tooltip line). */
export const TimeSessionTotals = z.object({
  focus: Ms, review: Ms, agent: Ms, wait: Ms,
  waits: z.number().int().nonnegative(),
  since: z.number().nullable(),
});
export type TimeSessionTotals = z.infer<typeof TimeSessionTotals>;

export const TimeSummaryParams = z.object({ from: z.number().int(), to: z.number().int() })
  .refine((p) => p.to > p.from && p.to - p.from <= TIME_LEDGER.rangeMaxDays * 86_400_000 + 3_600_000, { message: `A range is 1 ms to ${TIME_LEDGER.rangeMaxDays} days` });

// ---- arithmetic ----

type Iv = [number, number];

/** Sorted, merged copy of the intervals (touching ones join). */
export function mergeIntervals(list: readonly Iv[]): Iv[] {
  const sorted = list.filter(([s, e]) => e > s).map(([s, e]) => [s, e] as Iv).sort((a, b) => a[0] - b[0]);
  const out: Iv[] = [];
  for (const iv of sorted) {
    const last = out.at(-1);
    if (last && iv[0] <= last[1]) last[1] = Math.max(last[1], iv[1]);
    else out.push(iv);
  }
  return out;
}

const sumIv = (list: readonly Iv[]): number => list.reduce((n, [s, e]) => n + (e - s), 0);

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const v = [...values].sort((a, b) => a - b);
  const m = Math.floor(v.length / 2);
  return v.length % 2 === 1 ? v[m]! : (v[m - 1]! + v[m]!) / 2;
}

/** Local midnights that split [from, to) into calendar days (the user's own day boundaries). */
export function dayBounds(from: number, to: number): Array<{ day: string; start: number; end: number }> {
  const out: Array<{ day: string; start: number; end: number }> = [];
  let s = from;
  while (s < to) {
    const d = new Date(s);
    const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
    const e = Math.min(next, to);
    out.push({ day: localDay(s), start: s, end: e });
    s = e;
  }
  return out;
}

/** The part of a span inside [from, to), with an open span running to `now`. Null when nothing is inside. */
export function clip(row: Pick<TimeSpanRow, 'start' | 'end'>, from: number, to: number, now: number): Iv | null {
  const s = Math.max(row.start, from);
  const e = Math.min(row.end ?? now, to, now);
  return e > s ? [s, e] : null;
}

const emptyGaps = (): Record<TimeGapKey, number> => ({ idle: 0, locked: 0, asleep: 0, closed: 0, off: 0, before: 0 });

/** Gap spans plus "before recording began", clipped and merged, with their causes (an earlier gap wins an overlap). */
function gapIntervals(rows: readonly TimeSpanRow[], from: number, to: number, now: number, since: number | null): Array<{ s: number; e: number; cause: TimeGapKey }> {
  const end = Math.min(to, now);
  const raw: Array<{ s: number; e: number; cause: TimeGapKey }> = [];
  const beforeEnd = since === null ? end : Math.min(since, end);
  if (beforeEnd > from) raw.push({ s: from, e: beforeEnd, cause: 'before' });
  for (const r of rows) {
    if (r.kind !== 'gap') continue;
    const iv = clip(r, from, to, now);
    if (!iv) continue;
    const cause = (TIME_LEDGER.gapCauses as readonly string[]).includes(r.cause ?? '') ? (r.cause as TimeGapKey) : 'closed';
    raw.push({ s: iv[0], e: iv[1], cause });
  }
  raw.sort((a, b) => a.s - b.s);
  const out: Array<{ s: number; e: number; cause: TimeGapKey }> = [];
  for (const g of raw) {
    const last = out.at(-1);
    const s = last ? Math.max(g.s, last.e) : g.s;
    if (g.e <= s) continue;
    if (last && last.cause === g.cause && s === last.e) last.e = g.e;
    else out.push({ s, e: g.e, cause: g.cause });
  }
  return out;
}

interface Acc { focus: number; agent: number; wait: number; review: number; waits: number }
const acc = (): Acc => ({ focus: 0, agent: 0, wait: 0, review: 0, waits: 0 });

function addTo(acc: Acc, kind: TimeSpanRow['kind'], ms: number): void {
  if (kind === 'focus') acc.focus += ms;
  else if (kind === 'agent') acc.agent += ms;
  else if (kind === 'review') acc.review += ms;
  else if (kind === 'wait') { acc.wait += ms; acc.waits += 1; }
}

/** Everything the "Where did my time go" view shows for [from, to). `since` = when recording began (null = never). */
export function summarizeSpans(rows: readonly TimeSpanRow[], o: { from: number; to: number; now: number; since: number | null; enabled: boolean; idleLimitMs?: number }): TimeSummary {
  const { from, to, now, since } = o;
  const groups = { projects: new Map<string, TimeGroupRow>(), sessions: new Map<string, TimeGroupRow>(), clis: new Map<string, TimeGroupRow>(), tickets: new Map<string, TimeGroupRow>() };
  const bump = (map: Map<string, TimeGroupRow>, key: string, r: TimeSpanRow, ms: number, ids: Partial<TimeGroupRow>): void => {
    let g = map.get(key);
    if (!g) { g = { key, projectId: null, sessionId: null, cli: null, ticketKey: null, focus: 0, agent: 0, wait: 0, review: 0, waits: 0, ...ids }; map.set(key, g); }
    addTo(g, r.kind, ms);
  };
  const totals = acc();
  let agentOutput = 0;
  let restartClosed = 0;
  const waitDurations: number[] = [];
  const agentIvs: Iv[] = [];
  const waitIvs: Iv[] = [];
  for (const r of rows) {
    if (r.kind === 'gap') continue;
    const iv = clip(r, from, to, now);
    if (!iv) continue;
    const ms = iv[1] - iv[0];
    if (r.closedByRestart) restartClosed++;
    addTo(totals, r.kind, ms);
    if (r.kind === 'agent') { agentIvs.push(iv); if (r.basis === 'output') agentOutput += ms; }
    if (r.kind === 'wait') { waitIvs.push(iv); if (r.end !== null) waitDurations.push(r.end - r.start); }
    bump(groups.projects, r.projectId ?? '', r, ms, { projectId: r.projectId });
    if (r.sessionId) bump(groups.sessions, r.sessionId, r, ms, { sessionId: r.sessionId, projectId: r.projectId, cli: r.cli, ticketKey: r.ticketKey });
    if (r.cli) bump(groups.clis, r.cli, r, ms, { cli: r.cli });
    if (r.ticketKey) bump(groups.tickets, r.ticketKey, r, ms, { ticketKey: r.ticketKey });
  }
  const gaps = gapIntervals(rows, from, to, now, since);
  const gapTotals = emptyGaps();
  for (const g of gaps) gapTotals[g.cause] += g.e - g.s;
  const sortRows = (m: Map<string, TimeGroupRow>): TimeGroupRow[] => [...m.values()].sort((a, b) => (b.focus + b.agent + b.wait) - (a.focus + a.agent + a.wait) || a.key.localeCompare(b.key));
  const days = dayBounds(from, to).map(({ day, start, end }) => {
    const d = acc();
    const lane = { you: [] as Iv[], agents: [] as Iv[], waits: [] as Iv[] };
    for (const r of rows) {
      if (r.kind === 'gap') continue;
      const iv = clip(r, start, end, now);
      if (!iv) continue;
      addTo(d, r.kind, iv[1] - iv[0]);
      if (r.kind === 'focus') lane.you.push(iv);
      else if (r.kind === 'agent') lane.agents.push(iv);
      else if (r.kind === 'wait') lane.waits.push(iv);
    }
    const dayGaps = gaps.filter((g) => g.e > start && g.s < end).map((g) => ({ s: Math.max(g.s, start), e: Math.min(g.e, end), cause: g.cause }));
    const agents = mergeIntervals(lane.agents);
    return {
      day, start, end, focus: d.focus, agent: d.agent, agentWall: sumIv(agents), wait: d.wait, review: d.review,
      notMeasured: dayGaps.reduce((n, g) => n + (g.e - g.s), 0),
      lanes: { you: mergeIntervals(lane.you), agents, waits: mergeIntervals(lane.waits), gaps: dayGaps },
    };
  });
  return {
    from, to, now, since, enabled: o.enabled, idleLimitMs: o.idleLimitMs ?? TIME_LEDGER.idleLimitMs,
    totals: {
      focus: totals.focus, agent: totals.agent, agentWall: sumIv(mergeIntervals(agentIvs)), agentOutput,
      wait: totals.wait, waitWall: sumIv(mergeIntervals(waitIvs)), review: totals.review,
      notMeasured: Object.values(gapTotals).reduce((n, v) => n + v, 0), gaps: gapTotals,
      waits: totals.waits, medianWaitMs: median(waitDurations), restartClosed,
    },
    projects: sortRows(groups.projects), sessions: sortRows(groups.sessions), clis: sortRows(groups.clis), tickets: sortRows(groups.tickets),
    days,
  };
}

/** One chat's totals over every stored span of it. */
export function sessionTotals(rows: readonly TimeSpanRow[], now: number): TimeSessionTotals {
  const a = acc();
  let since: number | null = null;
  for (const r of rows) {
    if (r.kind === 'gap') continue;
    const e = r.end ?? now;
    if (e <= r.start) continue;
    addTo(a, r.kind, e - r.start);
    since = since === null ? r.start : Math.min(since, r.start);
  }
  return { focus: a.focus, review: a.review, agent: a.agent, wait: a.wait, waits: a.waits, since };
}

/** The local-midnight start of the day / week (Monday) holding `ts`, and its end. */
export function rangeOf(kind: 'day' | 'week', ts: number): { from: number; to: number } {
  const d = new Date(ts);
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  if (kind === 'week') start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  const end = new Date(start);
  end.setDate(end.getDate() + (kind === 'week' ? 7 : 1));
  return { from: start.getTime(), to: end.getTime() };
}

/** CSV of stored spans (RFC 4180 quoting), the same columns as the table. */
export function spansToCsv(rows: ReadonlyArray<Record<string, unknown>>): string {
  const cols = ['id', 'kind', 'start_ts', 'end_ts', 'hb_ts', 'day', 'project_id', 'session_id', 'cli', 'ticket_key', 'window_id', 'basis', 'cause', 'end_cause', 'closed_by_restart'];
  const cell = (v: unknown): string => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n') + '\n';
}
