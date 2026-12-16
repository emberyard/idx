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

/** One ticket on one local day (the worklog suggestion's numbers). `focus` already includes `review`. */
export const TimeTicketDay = z.object({
  day: z.string(),
  ticketKey: z.string(),
  focus: Ms,
  review: Ms,
  agent: Ms,
  wait: Ms,
  /** Chats that had any time on this ticket this day. */
  chats: z.number().int().nonnegative(),
});
export type TimeTicketDay = z.infer<typeof TimeTicketDay>;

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
  /** Per ticket and day, newest day first (P3 worklog suggestions). */
  ticketDays: z.array(TimeTicketDay),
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
  const ticketDays = ticketDaysOf(rows, from, to, now);
  return {
    from, to, now, since, enabled: o.enabled, idleLimitMs: o.idleLimitMs ?? TIME_LEDGER.idleLimitMs,
    totals: {
      focus: totals.focus, agent: totals.agent, agentWall: sumIv(mergeIntervals(agentIvs)), agentOutput,
      wait: totals.wait, waitWall: sumIv(mergeIntervals(waitIvs)), review: totals.review,
      notMeasured: Object.values(gapTotals).reduce((n, v) => n + v, 0), gaps: gapTotals,
      waits: totals.waits, medianWaitMs: median(waitDurations), restartClosed,
    },
    projects: sortRows(groups.projects), sessions: sortRows(groups.sessions), clis: sortRows(groups.clis), tickets: sortRows(groups.tickets),
    ticketDays,
    days,
  };
}

/** Per ticket and local day: your time (with the review part), agent time (summed per chat), waits, and how many chats. Newest day first. */
export function ticketDaysOf(rows: readonly TimeSpanRow[], from: number, to: number, now: number): TimeTicketDay[] {
  const out: TimeTicketDay[] = [];
  for (const { day, start, end } of dayBounds(from, to).reverse()) {
    const per = new Map<string, { a: Acc; chats: Set<string> }>();
    for (const r of rows) {
      if (r.kind === 'gap' || !r.ticketKey) continue;
      const iv = clip(r, start, end, now);
      if (!iv) continue;
      let g = per.get(r.ticketKey);
      if (!g) { g = { a: acc(), chats: new Set() }; per.set(r.ticketKey, g); }
      addTo(g.a, r.kind, iv[1] - iv[0]);
      if (r.sessionId) g.chats.add(r.sessionId);
    }
    const day_ = [...per.entries()].map(([ticketKey, g]) => ({ day, ticketKey, focus: g.a.focus, review: g.a.review, agent: g.a.agent, wait: g.a.wait, chats: g.chats.size }));
    day_.sort((a, b) => (b.focus + b.agent) - (a.focus + a.agent) || a.ticketKey.localeCompare(b.ticketKey));
    out.push(...day_);
  }
  return out;
}

// ---- P3: worklog suggestions (no Jira client, no token: text to copy and a link) ----

/** "1h 5m" style duration for a worklog, rounded to whole minutes; never "0m" for a real span (a minute is the floor). */
export function worklogSpent(ms: number): string {
  const total = Math.max(1, Math.round(ms / TIME_LEDGER.worklog.roundMs));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? (m > 0 ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}

/** The suggestion for one ticket day: what to log and a one-line comment, or null when too little was measured to suggest anything. */
export function worklogSuggestion(t: TimeTicketDay): { ticketKey: string; day: string; youMs: number; agentMs: number; reviewMs: number; spent: string; comment: string; copyText: string } | null {
  const W = TIME_LEDGER.worklog;
  if (t.focus < W.minMs && t.agent < W.minMs) return null;
  const C = TIME_LEDGER.copy;
  const spent = worklogSpent(t.focus >= W.minMs ? t.focus : t.agent);
  const agentText = t.agent >= W.minMs ? worklogSpent(t.agent) : '';
  const comment = C.worklogComment(t.ticketKey, t.focus >= W.minMs ? worklogSpent(t.focus) : '', agentText, Math.max(1, t.chats));
  return { ticketKey: t.ticketKey, day: t.day, youMs: t.focus, agentMs: t.agent, reviewMs: t.review, spent, comment, copyText: C.worklogCopyText(t.day, spent, comment) };
}

/** The ticket page for a key from the saved address: `{key}` is replaced, otherwise the key is appended. Null when no valid http(s) address is saved. */
export function ticketUrl(base: string | undefined | null, key: string): string | null {
  const b = (base ?? '').trim();
  if (!b || !/^[A-Z][A-Z0-9]{1,9}-\d{1,6}$/.test(key)) return null;
  const url = b.includes(TIME_LEDGER.worklog.keyToken) ? b.split(TIME_LEDGER.worklog.keyToken).join(encodeURIComponent(key)) : `${b}${b.endsWith('/') || b.endsWith('=') ? '' : '/'}${encodeURIComponent(key)}`;
  try { const u = new URL(url); return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null; } catch { return null; }
}

/** True when the text is an https address `ticketUrl` can use (the Settings field's check, and the host setting's schema since IDX-1747). */
export function validTrackerBase(base: string): boolean {
  return ticketUrl(base, 'ABC-1')?.startsWith('https://') === true;
}

// ---- P5: Diagnostics history ----

export const TimeTurn = z.object({
  id: z.string(),
  sessionId: z.string().nullable(),
  projectId: z.string().nullable(),
  cli: z.string().nullable(),
  ticketKey: z.string().nullable(),
  start: z.number(),
  end: z.number().nullable(),
  endCause: z.string().nullable(),
  basis: TimeSpanBasis,
  /** Ran at least the stuck limit and did not finish normally, or is still going. */
  stuck: z.boolean(),
  closedByRestart: z.boolean(),
});
export type TimeTurn = z.infer<typeof TimeTurn>;

export const TimeStat = z.object({ n: z.number().int().nonnegative(), median: z.number().nullable(), p90: z.number().nullable() });
export type TimeStat = z.infer<typeof TimeStat>;
const WaitWhere = z.enum(['mac', 'phone', 'dismissed', 'auto']);
export type TimeWaitWhere = z.infer<typeof WaitWhere>;

export const TimeWaits = z.object({
  total: TimeStat,
  byWhere: z.record(WaitWhere, TimeStat),
  byCause: z.record(z.enum(TIME_LEDGER.waitCauses), TimeStat),
  byDay: z.array(z.object({ day: z.string(), n: z.number().int().nonnegative(), median: z.number().nullable(), p90: z.number().nullable() })),
  /** Waits open right now and the start of the oldest. */
  open: z.number().int().nonnegative(),
  oldestOpenSince: z.number().nullable(),
});
export type TimeWaits = z.infer<typeof TimeWaits>;

export const TimeJob = z.object({
  id: z.string(),
  sessionId: z.string().nullable(),
  projectId: z.string().nullable(),
  kind: z.enum(['sdk', 'detached']),
  taskType: z.string().nullable(),
  start: z.number(),
  end: z.number().nullable(),
  outcome: z.string().nullable(),
  stuck: z.enum(['self-match']).nullable(),
  closedByRestart: z.boolean(),
});
export type TimeJob = z.infer<typeof TimeJob>;

export const ReleaseEventKind = z.enum(['started', 'installed', 'found', 'ready', 'restart', 'failed']);
export type ReleaseEventKind = z.infer<typeof ReleaseEventKind>;
export const TimeRelease = z.object({
  id: z.number().int(),
  ts: z.number(),
  kind: ReleaseEventKind,
  version: z.string(),
  fromVersion: z.string().nullable(),
  detail: z.string().nullable(),
  /** ready: found -> downloaded; installed: restart asked -> running on the new version. */
  tookMs: z.number().nullable(),
});
export type TimeRelease = z.infer<typeof TimeRelease>;

export const TimeCoverageDay = z.object({ day: z.string(), start: z.number(), elapsed: z.number(), measured: z.number() });
export type TimeCoverageDay = z.infer<typeof TimeCoverageDay>;

export const TimeInsights = z.object({
  now: z.number(),
  from: z.number(),
  to: z.number(),
  enabled: z.boolean(),
  since: z.number().nullable(),
  turns: z.array(TimeTurn),
  waits: TimeWaits,
  jobs: z.array(TimeJob),
  releases: z.array(TimeRelease),
  coverage: z.array(TimeCoverageDay),
});
export type TimeInsights = z.infer<typeof TimeInsights>;

/** Nearest-rank percentile of a list (0..1); null when empty. */
export function percentile(values: readonly number[], q: number): number | null {
  if (values.length === 0) return null;
  const v = [...values].sort((a, b) => a - b);
  return v[Math.min(v.length - 1, Math.max(0, Math.ceil(q * v.length) - 1))]!;
}

const stat = (values: readonly number[]): TimeStat => ({ n: values.length, median: median(values), p90: percentile(values, TIME_LEDGER.insights.percentile) });

/** Where a finished wait was answered: `phone`, `answered` = on the Mac, `dismissed`, or `auto` (the chat moved on). */
export function waitWhere(endCause: string | null): TimeWaitWhere {
  return endCause === 'phone' ? 'phone' : endCause === 'dismissed' ? 'dismissed' : endCause === 'answered' ? 'mac' : 'auto';
}

/** Response times of the waits that started in [from, to): median / p90 overall, by where answered, by cause, by day; plus the oldest still open. */
export function waitInsights(rows: readonly TimeSpanRow[], from: number, to: number, now: number): TimeWaits {
  const waits = rows.filter((r) => r.kind === 'wait' && r.start >= from && r.start < to);
  const done = waits.filter((r) => r.end !== null);
  const dur = (r: TimeSpanRow): number => Math.max(0, (r.end ?? now) - r.start);
  const where: Record<TimeWaitWhere, number[]> = { mac: [], phone: [], dismissed: [], auto: [] };
  const cause: Record<string, number[]> = { permission: [], question: [], error: [] };
  const day = new Map<string, number[]>();
  for (const r of done) {
    where[waitWhere(r.endCause)].push(dur(r));
    if (r.cause && r.cause in cause) cause[r.cause]!.push(dur(r));
    const d = localDay(r.start);
    if (!day.has(d)) day.set(d, []);
    day.get(d)!.push(dur(r));
  }
  const open = rows.filter((r) => r.kind === 'wait' && r.end === null);
  return {
    total: stat(done.map(dur)),
    byWhere: { mac: stat(where.mac), phone: stat(where.phone), dismissed: stat(where.dismissed), auto: stat(where.auto) },
    byCause: { permission: stat(cause['permission']!), question: stat(cause['question']!), error: stat(cause['error']!) },
    byDay: [...day.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([d, v]) => ({ day: d, n: v.length, median: median(v), p90: percentile(v, TIME_LEDGER.insights.percentile) })),
    open: open.length,
    oldestOpenSince: open.length ? Math.min(...open.map((r) => r.start)) : null,
  };
}

/** The newest agent turns (a span per working stretch), with the possibly-stuck flag. */
export function turnTimeline(rows: readonly TimeSpanRow[], now: number, limit: number): TimeTurn[] {
  return rows
    .filter((r) => r.kind === 'agent')
    .sort((a, b) => b.start - a.start || a.id.localeCompare(b.id))
    .slice(0, limit)
    .map((r) => {
      const ran = (r.end ?? now) - r.start;
      const normal = r.end !== null && (r.endCause === 'done' || r.endCause === 'needs_you');
      return {
        id: r.id, sessionId: r.sessionId, projectId: r.projectId, cli: r.cli, ticketKey: r.ticketKey, start: r.start, end: r.end, endCause: r.closedByRestart ? 'restart' : r.endCause,
        basis: r.basis, stuck: ran >= TIME_LEDGER.insights.stuckTurnMs && !normal, closedByRestart: r.closedByRestart,
      };
    });
}

/** Per day: the hours that passed since recording began (up to now) and how many of them IDX could measure. Days before recording are left out. */
export function coverageOf(s: Pick<TimeSummary, 'days' | 'now' | 'since'>): TimeCoverageDay[] {
  const out: TimeCoverageDay[] = [];
  for (const d of s.days) {
    const lower = Math.max(d.start, s.since ?? Infinity);
    const upper = Math.min(d.end, s.now);
    if (upper <= lower) continue;
    const gaps = d.lanes.gaps.filter((g) => g.cause !== 'before').reduce((n, g) => n + Math.max(0, Math.min(g.e, upper) - Math.max(g.s, lower)), 0);
    out.push({ day: d.day, start: d.start, elapsed: upper - lower, measured: Math.max(0, upper - lower - gaps) });
  }
  return out;
}

/** Release rows with the download and restart times worked out from the events around them. `events` oldest first. */
export function releaseRows(events: ReadonlyArray<Omit<TimeRelease, 'tookMs'>>): TimeRelease[] {
  const found = new Map<string, number>();
  const restart = new Map<string, number>();
  const out: TimeRelease[] = [];
  for (const e of events) {
    let tookMs: number | null = null;
    if (e.kind === 'found') found.set(e.version, found.get(e.version) ?? e.ts);
    else if (e.kind === 'restart') restart.set(e.version, e.ts);
    else if (e.kind === 'ready') tookMs = found.has(e.version) ? Math.max(0, e.ts - found.get(e.version)!) : null;
    else if (e.kind === 'installed') tookMs = restart.has(e.version) ? Math.max(0, e.ts - restart.get(e.version)!) : null;
    out.push({ ...e, tookMs });
  }
  return out;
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
