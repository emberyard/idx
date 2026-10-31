import { USAGE_TIMELINE } from '@idx/protocol/config-usage-timeline';
import { coverageOf, hurdlesOf, rollupsOf, surfacesOf, winsOf, type FeatureEvent, type SpanLike, type UsageTimeline } from '@idx/protocol/usage-timeline';
import type { Db } from '../db/database.js';

export interface TimelineDeps {
  db: Db;
  now: () => number;
  /** The Labs switch (`usage.timeline`). Off = nothing is read. */
  on: () => boolean;
  /** The usage ledger's recording switch. */
  recording: () => boolean;
  log: (msg: string, err?: unknown) => void;
}

interface SpanDb {
  kind: string; start_ts: number; end_ts: number | null; project_id: string | null; session_id: string | null; cli: string | null; cause: string | null; end_cause: string | null;
}

const DAY_MS = USAGE_TIMELINE.dayMs;
const REGISTRY_IDS = new Set(USAGE_TIMELINE.features.map((f) => f.id));

/**
 * ticket 540: "How I use IDX". Read-only over `usage_events` (feature events) and `time_spans`; no table of its own, so no migration and
 * an older build opens the same file. Hourly and daily rollups are worked out per request from the spans (the same rows the time view
 * reads), never stored. Off = the answer says so and no row is read.
 */
export class UsageTimelineService {
  constructor(private readonly d: TimelineDeps) {}

  /** True for an id in the registry: the router drops a registry event while the switch is Off, so nothing is counted before it is on. */
  static isRegistered(featureId: string): boolean { return REGISTRY_IDS.has(featureId); }

  timeline(from: number, to: number): UsageTimeline {
    const now = this.d.now();
    const maxSpan = USAGE_TIMELINE.maxDays * DAY_MS;
    const hi = Math.min(Math.max(to, from + 1), now + DAY_MS);
    const lo = Math.max(from, hi - maxSpan);
    const base = { from: lo, to: hi, now, recording: this.d.recording() };
    if (!this.d.on()) return { on: false, ...base, since: null, coverage: [], heat: [], hours: [], days: [], projects: [], clis: [], surfaces: [], hurdles: [], wins: { count: 0, examples: [] } };
    const events = this.d.db.prepare(`SELECT feature_id AS featureId, ts FROM usage_events WHERE feature_id IS NOT NULL ORDER BY ts`).all() as FeatureEvent[];
    const rows = this.d.db.prepare('SELECT kind, start_ts, end_ts, project_id, session_id, cli, cause, end_cause FROM time_spans WHERE start_ts < ? AND (end_ts IS NULL OR end_ts > ?) ORDER BY start_ts, id').all(hi, lo) as SpanDb[];
    const spans: SpanLike[] = rows.map((r) => ({ kind: r.kind, start: r.start_ts, end: r.end_ts, projectId: r.project_id, sessionId: r.session_id, cli: r.cli, cause: r.cause, endCause: r.end_cause }));
    const registered = events.filter((e) => REGISTRY_IDS.has(e.featureId));
    return {
      on: true, ...base,
      since: registered.length > 0 ? registered[0]!.ts : null,
      coverage: coverageOf(registered, now),
      ...rollupsOf(spans, lo, hi, now),
      surfaces: surfacesOf(registered, lo, hi),
      hurdles: hurdlesOf(spans, lo, hi, now),
      wins: winsOf(spans, lo, hi, now),
    };
  }
}
