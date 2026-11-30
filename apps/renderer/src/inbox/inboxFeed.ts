import { orderByProjectNewest } from '@idx/protocol/attention-inbox';
import { ATTENTION_INBOX } from '@idx/protocol/config-attention-inbox';
import type { NeedsYouEntry } from '../store/attention';

/** A finished reply that ran long enough to be worth a line of its own. */
export function isLongRun(row: { outcome: string; workedMs: number | null }): boolean {
  return row.outcome === 'done' && row.workedMs !== null && row.workedMs >= ATTENTION_INBOX.longRunMs;
}

export interface WorkerStamp {
  childId: string;
  mainId: string;
  sessionId?: string | undefined;
  projectId: string;
  task: string;
  state: 'queued' | 'needs_you';
  createdAt: number;
}

export interface FeedItem {
  id: string;
  projectId: string;
  at: number;
  kind: 'needs' | 'longRun' | 'limit' | 'worker';
  /** The chat to open. A queued worker opens its lead chat. */
  sessionId: string;
  title: string;
  body: string;
}

/**
 * Needs you, finished long runs, usage limits and waiting workers, newest inside each project.
 * A limit, a long run, or a worker that already has a needs-you row is not listed twice.
 */
export function feedOf(input: {
  needs: readonly NeedsYouEntry[];
  results: readonly { sessionId: string; projectId: string; finishedAt: number; outcome: string; workedMs: number | null; spokenSummary?: string | null }[];
  limits: readonly { sessionId: string; projectId: string; state: string; since: number }[];
  workers: readonly WorkerStamp[];
}): FeedItem[] {
  const waiting = new Set(input.needs.map((e) => e.sessionId));
  const rows: FeedItem[] = input.needs.map((e) => ({
    id: e.sessionId, projectId: e.projectId, at: e.since, kind: 'needs', sessionId: e.sessionId, title: '', body: '',
  }));
  for (const r of input.results) {
    if (!isLongRun(r) || waiting.has(r.sessionId)) continue;
    rows.push({
      id: `long:${r.sessionId}`, projectId: r.projectId, at: r.finishedAt, kind: 'longRun', sessionId: r.sessionId,
      title: ATTENTION_INBOX.copy.longRun, body: r.spokenSummary ?? '',
    });
  }
  for (const l of input.limits) {
    if (l.state !== 'waiting' || waiting.has(l.sessionId)) continue;
    rows.push({
      id: `limit:${l.sessionId}`, projectId: l.projectId, at: l.since, kind: 'limit', sessionId: l.sessionId,
      title: ATTENTION_INBOX.copy.limit, body: '',
    });
  }
  for (const w of input.workers) {
    if (w.sessionId && waiting.has(w.sessionId)) continue;
    rows.push({
      id: `worker:${w.childId}`, projectId: w.projectId, at: w.createdAt, kind: 'worker', sessionId: w.sessionId ?? w.mainId,
      title: w.state === 'queued' ? ATTENTION_INBOX.copy.workerQueued : ATTENTION_INBOX.copy.workerNeeds, body: w.task,
    });
  }
  return orderByProjectNewest(rows);
}
