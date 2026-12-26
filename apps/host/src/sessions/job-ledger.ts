import type { Db } from '../db/database.js';
import { hideSecrets } from '@idx/protocol/secret-mask';

/** IDX-566: one detached background job as recorded in `background_jobs`. */
export interface LedgerJob {
  id: string;
  sessionId: string;
  messageId: string;
  pid: number;
  command: string;
  cwd: string | null;
  logPath: string | null;
  startedAt: number;
  /** When the process itself started (from ps), to tell it from a later program that reused the pid. Null when ps could not say. */
  procStartedAt: number | null;
  /** The process group read from ps at record time (null when ps could not say). Stop signals the group only when it equals the pid. */
  pgid: number | null;
  status: 'running' | 'ended' | 'stopped';
  endedAt: number | null;
  endReason: string | null;
  lastOutput: string | null;
}

interface Row {
  id: string; session_id: string; message_id: string; pid: number; command: string; cwd: string | null; log_path: string | null;
  started_at: number; proc_started_at: number | null; pgid: number | null; status: LedgerJob['status']; ended_at: number | null; end_reason: string | null; last_output: string | null;
}
const toJob = (r: Row): LedgerJob => ({
  id: r.id, sessionId: r.session_id, messageId: r.message_id, pid: r.pid, command: r.command, cwd: r.cwd, logPath: r.log_path,
  startedAt: r.started_at, procStartedAt: r.proc_started_at, pgid: r.pgid, status: r.status, endedAt: r.ended_at, endReason: r.end_reason, lastOutput: r.last_output,
});

/** The record of detached jobs (IDX's own table only; nothing outside the database is read or written here). */
export class JobLedger {
  constructor(private readonly db: Db) {}

  /** Insert, or refresh the process columns while the row is still running. A finished row keeps the process that actually ran. */
  record(j: Omit<LedgerJob, 'status' | 'endedAt' | 'endReason' | 'lastOutput'>): void {
    this.db.prepare(
      `INSERT INTO background_jobs (id, session_id, message_id, pid, command, cwd, log_path, started_at, proc_started_at, pgid, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running')
       ON CONFLICT(id) DO UPDATE SET pid = excluded.pid, command = excluded.command, cwd = excluded.cwd, log_path = excluded.log_path, proc_started_at = excluded.proc_started_at, pgid = excluded.pgid
       WHERE background_jobs.status = 'running'`,
    ).run(j.id, j.sessionId, j.messageId, j.pid, hideSecrets(j.command), j.cwd, j.logPath, j.startedAt, j.procStartedAt, j.pgid);
  }

  get(id: string): LedgerJob | undefined {
    const r = this.db.prepare('SELECT * FROM background_jobs WHERE id = ?').get(id) as Row | undefined;
    return r ? toJob(r) : undefined;
  }

  running(): LedgerJob[] {
    return (this.db.prepare(`SELECT * FROM background_jobs WHERE status = 'running' ORDER BY started_at`).all() as Row[]).map(toJob);
  }

  /** Mark a job finished (only a running one changes; a finished row keeps its first outcome). */
  finish(id: string, status: 'ended' | 'stopped', at: number, reason: string | null, lastOutput: string | null): void {
    this.db.prepare(`UPDATE background_jobs SET status = ?, ended_at = ?, end_reason = ?, last_output = ? WHERE id = ? AND status = 'running'`).run(status, at, reason, lastOutput === null ? null : hideSecrets(lastOutput), id);
  }

  /** Drop finished rows older than `before` (running rows are never pruned). */
  prune(before: number): number {
    return this.db.prepare(`DELETE FROM background_jobs WHERE status != 'running' AND ended_at IS NOT NULL AND ended_at < ?`).run(before).changes;
  }
}
