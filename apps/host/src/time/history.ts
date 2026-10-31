import { TIME_LEDGER } from '@idx/protocol/config-time-ledger';
import { releaseRows, type TimeJob, type TimeRelease } from '@idx/protocol/time-ledger';
import type { Db } from '../db/database.js';

/**
 * IDX-732 P5: history the Diagnostics cards keep across restarts. Background jobs (one row per job IDX saw start: ids, kind, times,
 * outcome, never the command text) and release events (versions this Mac ran, each update step). Local only. A write that fails is
 * logged and dropped: history must never break a chat or an update.
 */
export interface JobStart { id: string; sessionId: string; kind: 'sdk' | 'detached'; taskType: string | null; at: number; stuck: 'self-match' | null }

export type JobOutcome = 'completed' | 'failed' | 'stopped' | 'ended';

interface JobDbRow {
  id: string; session_id: string | null; project_id: string | null; kind: 'sdk' | 'detached'; task_type: string | null; start_ts: number; end_ts: number | null;
  outcome: string | null; stuck: 'self-match' | null; closed_by_restart: number;
}
interface ReleaseDbRow { id: number; ts: number; kind: TimeRelease['kind']; version: string; from_version: string | null; detail: string | null }

export class DiagHistory {
  constructor(private readonly d: { db: Db; now: () => number; log: (msg: string, err?: unknown) => void; enabled?: (() => boolean) | undefined }) {}

  private guard(fn: () => void): void {
    try { fn(); } catch (err) { this.d.log('diagnostics history write failed', err); }
  }

  /** Same switch as the usage and time ledgers: off records nothing new. */
  private on(): boolean { return this.d.enabled?.() ?? true; }

  // ---- background jobs ----

  /** A job started (INSERT OR IGNORE: a replayed row of a job already known changes nothing). */
  jobStart(j: JobStart): void {
    if (!this.on()) return;
    this.guard(() => {
      const project = (this.d.db.prepare('SELECT project_id AS p FROM sessions WHERE id = ?').get(j.sessionId) as { p: string } | undefined)?.p ?? null;
      this.d.db.prepare('INSERT OR IGNORE INTO job_history (id, session_id, project_id, kind, task_type, start_ts, stuck) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(j.id, j.sessionId, project, j.kind, j.taskType, j.at, j.stuck);
    });
  }

  /** A job ended; only the first end counts. */
  jobEnd(id: string, outcome: JobOutcome, at: number): void {
    this.guard(() => { this.d.db.prepare('UPDATE job_history SET end_ts = MAX(start_ts, ?), outcome = ? WHERE id = ? AND end_ts IS NULL').run(at, outcome, id); });
  }

  /** A detached job a previous host was watching is watched again: it is not "closed by the restart" after all. */
  jobResume(id: string): void {
    this.guard(() => { this.d.db.prepare('UPDATE job_history SET end_ts = NULL, outcome = NULL, closed_by_restart = 0 WHERE id = ? AND closed_by_restart = 1').run(id); });
  }

  /** Host start: jobs left open by the last run end at the last heartbeat (outcome `interrupted`); watched ones are resumed right after. */
  recover(now: number): number {
    let n = 0;
    this.guard(() => {
      const hb = (this.d.db.prepare('SELECT heartbeat_ts AS h FROM time_state WHERE id = 1').get() as { h: number | null } | undefined)?.h ?? null;
      n = this.d.db.prepare(`UPDATE job_history SET end_ts = MAX(start_ts, COALESCE(?, start_ts)), outcome = 'interrupted', closed_by_restart = 1 WHERE end_ts IS NULL`).run(hb ?? now).changes;
    });
    return n;
  }

  jobs(limit: number): TimeJob[] {
    const rows = this.d.db.prepare('SELECT * FROM job_history ORDER BY start_ts DESC, id LIMIT ?').all(limit) as JobDbRow[];
    return rows.map((r) => ({
      id: r.id, sessionId: r.session_id, projectId: r.project_id, kind: r.kind, taskType: r.task_type, start: r.start_ts, end: r.end_ts,
      outcome: r.outcome, stuck: r.stuck, closedByRestart: r.closed_by_restart === 1,
    }));
  }

  // ---- releases and updates ----

  /**
   * Desktop main's report. `started` writes a row only when the version differs from the last one that started (then also an `installed`
   * row naming the version it came from); other kinds are written as they come, once per kind and version in a row.
   */
  release(kind: Exclude<TimeRelease['kind'], 'installed'>, version: string, detail: string | undefined, at: number): void {
    if (!this.on()) return;
    this.guard(() => {
      const db = this.d.db;
      if (kind === 'started') {
        const last = db.prepare(`SELECT version FROM release_events WHERE kind = 'started' ORDER BY id DESC LIMIT 1`).get() as { version: string } | undefined;
        if (last?.version === version) return;
        db.prepare('INSERT INTO release_events (ts, kind, version, from_version, detail) VALUES (?, ?, ?, ?, ?)').run(at, 'started', version, last?.version ?? null, null);
        if (last) db.prepare('INSERT INTO release_events (ts, kind, version, from_version, detail) VALUES (?, ?, ?, ?, ?)').run(at, 'installed', version, last.version, null);
        return;
      }
      const prev = db.prepare('SELECT kind, version, detail FROM release_events ORDER BY id DESC LIMIT 1').get() as { kind: string; version: string; detail: string | null } | undefined;
      if (prev && prev.kind === kind && prev.version === version && (prev.detail ?? undefined) === detail) return;
      db.prepare('INSERT INTO release_events (ts, kind, version, from_version, detail) VALUES (?, ?, ?, ?, ?)').run(at, kind, version, null, detail ?? null);
    });
  }

  /** Newest first, with the download and restart times worked out. */
  releases(limit: number): TimeRelease[] {
    const all = (this.d.db.prepare('SELECT * FROM release_events ORDER BY id').all() as ReleaseDbRow[])
      .map((r) => ({ id: r.id, ts: r.ts, kind: r.kind, version: r.version, fromVersion: r.from_version, detail: r.detail }));
    return releaseRows(all).reverse().slice(0, limit || TIME_LEDGER.insights.releaseRows);
  }

  reset(): void {
    this.guard(() => { this.d.db.exec('DELETE FROM job_history; DELETE FROM release_events;'); });
  }
}
