import { ATTENTION } from '@idx/protocol/config';
import { plainChatText } from '@idx/protocol/config-chat-links';
import type { Attention, AttentionKind, Session, SessionStatus } from '@idx/protocol/schemas';
import type { HostDeps } from '../context.js';

interface AttentionRow { session_id: string; project_id: string; kind: AttentionKind; since: number }

const toAttention = (r: AttentionRow): Attention => ({ sessionId: r.session_id, projectId: r.project_id, kind: r.kind, since: r.since });

export function attentionKindFor(status: SessionStatus, hasPendingPermission: boolean): AttentionKind | null {
  switch (status) {
    case 'needs_you':
      return hasPendingPermission ? 'permission' : 'question';
    case 'done':
      return 'done';
    case 'error':
      return 'error';
    default:
      return null;
  }
}

/**
 * IDX-686: `turnSeen` = a turn that began after the failure has started (a user send, or the agent going on). When that turn ends
 * without a request or an error, the failure is history (it stays in the transcript) and the item goes. `workingAtRaise` = the job
 * failed during a turn already running: that turn is not "later".
 */
interface JobError { summary: string | undefined; jobId: string | undefined; jobName: string | undefined; turnSeen: boolean; workingAtRaise: boolean }

export class AttentionService {
  /**
   * IDX-403: chats whose error item came from a failed background job, with its one line ("Background job failed: pull2.py"). Such an
   * item is not derived from the chat's status, so a status re-sync alone does not clear it; a request (permission, question) replaces it,
   * a later turn that ends well clears it (IDX-686), and Dismiss / opening it ends it. Kept in memory: after a restart the item stays, without its line.
   */
  private readonly jobErrors = new Map<string, JobError>();

  constructor(private readonly deps: HostDeps) {}

  /**
   * ticket 1879: chats the person marked unread. Their New reply item is not derived from the status, so a re-sync never takes it; it ends
   * when the chat is opened (dismiss), works again, or asks for the person. Kept in `settings`, so it survives a restart.
   */
  private readonly sets = new Map<string, Set<string>>();
  private idsIn(key: string): Set<string> {
    const had = this.sets.get(key);
    if (had) return had;
    let ids: unknown = [];
    const row = this.deps.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    try { if (row) ids = JSON.parse(row.value); } catch { /* an unreadable row is no ids */ }
    const set = new Set(Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : []);
    this.sets.set(key, set);
    return set;
  }
  private save(key: string): void {
    this.deps.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify([...this.idsIn(key)]));
  }
  private marks(): Set<string> { return this.idsIn(ATTENTION.markedKey); }
  private drop(key: string, sessionId: string): boolean {
    if (!this.idsIn(key).delete(sessionId)) return false;
    this.save(key);
    return true;
  }
  private unmark(sessionId: string): void { this.drop(ATTENTION.markedKey, sessionId); }

  /** ticket 1918: the finished reply was in front of the person. The unread mark goes; the item stays until they judge it (`dismiss`). */
  seen(sessionId: string): void {
    const current = this.deps.db.prepare('SELECT * FROM attention WHERE session_id = ?').get(sessionId) as AttentionRow | undefined;
    if (current?.kind !== 'done') return;
    this.unmark(sessionId);
    this.idsIn(ATTENTION.seenKey).add(sessionId);
    this.save(ATTENTION.seenKey);
    this.changed();
  }

  /** ticket 1879: the chat gets its New reply mark again. Never for a chat that works or holds a request or an error. */
  markUnread(session: Pick<Session, 'id' | 'projectId' | 'status'>): boolean {
    if (session.status === 'working' || session.status === 'needs_you') return false;
    const current = this.deps.db.prepare('SELECT * FROM attention WHERE session_id = ?').get(session.id) as AttentionRow | undefined;
    if (current && current.kind !== 'done') return false;
    this.marks().add(session.id);
    this.save(ATTENTION.markedKey);
    this.drop(ATTENTION.seenKey, session.id);
    this.deps.db
      .prepare(`INSERT INTO attention (session_id, project_id, kind, since) VALUES (?, ?, 'done', ?)
        ON CONFLICT(session_id) DO UPDATE SET since = excluded.since`)
      .run(session.id, session.projectId, this.deps.now());
    this.changed();
    return true;
  }

  list(): Attention[] {
    // ticket 1959: a chat whose limit wait will continue it needs nothing from the person: its error item is not listed. A wait that
    // gives up or is cancelled brings it back; a failed background job's item is its own news and stays.
    const rows = this.deps.db.prepare(`SELECT a.*, EXISTS (SELECT 1 FROM limit_resumes l WHERE l.session_id = a.session_id
      AND (l.state = 'waiting' OR (l.state = 'sent' AND a.since <= l.sent_at))) AS waits FROM attention a ORDER BY a.since ASC, a.session_id ASC`)
      .all() as Array<AttentionRow & { waits: number }>;
    return rows.filter((r) => !(r.kind === 'error' && r.waits && this.jobErrors.get(r.session_id)?.jobId === undefined)).map((r) => {
      const a = { ...toAttention(r), ...(r.kind === 'done' && this.marks().has(r.session_id) ? { marked: true } : {}), ...(r.kind === 'done' && this.idsIn(ATTENTION.seenKey).has(r.session_id) ? { seen: true } : {}) };
      const job = r.kind === 'error' ? this.jobErrors.get(r.session_id) : undefined;
      return job?.summary === undefined ? a : { ...a, summary: job.summary, ...(job.jobId === undefined ? {} : { jobId: job.jobId }), ...(job.jobName === undefined ? {} : { jobName: job.jobName }) };
    });
  }

  /**
   * IDX-403: a background job ended while nothing else holds the chat's attention. `error` (it failed) needs the person: it replaces a
   * finished-reply item and stays until dismissed. `done` (it finished) is only the quiet New reply mark: it never replaces anything,
   * and not while the chat is working (that turn's own end will mark it).
   */
  raise(session: Pick<Session, 'id' | 'projectId' | 'status'>, kind: 'error' | 'done', summary?: string, jobId?: string, jobName?: string): boolean {
    const current = this.deps.db.prepare('SELECT * FROM attention WHERE session_id = ?').get(session.id) as AttentionRow | undefined;
    if (kind === 'done') {
      // A job that ends on a result already seen makes it unread again.
      if (current?.kind === 'done' && session.status !== 'working' && this.drop(ATTENTION.seenKey, session.id)) { this.changed(); return true; }
      if (current || session.status === 'working') return false;
    } else {
      if (current && current.kind !== 'done' && current.kind !== 'error') return false;
      this.jobErrors.set(session.id, { summary: summary === undefined ? undefined : plainChatText(summary), jobId, jobName, turnSeen: false, workingAtRaise: session.status === 'working' });
    }
    this.deps.db
      .prepare(`INSERT INTO attention (session_id, project_id, kind, since) VALUES (?, ?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET project_id = excluded.project_id, kind = excluded.kind, since = excluded.since`)
      .run(session.id, session.projectId, kind, this.deps.now());
    this.changed();
    return true;
  }

  /** IDX-1644: chats whose error item says a restart cut them off and they were not carried on (ended by Continue or Dismiss, not by status). */
  private readonly restartItems = new Set<string>();

  /** IDX-1644: a chat a restart cut off that was not carried on by itself asks for the person; the line is the plain reason. */
  raiseRestart(session: Pick<Session, 'id' | 'projectId' | 'status'>, line: string): boolean {
    if (session.status === 'working') return false;
    const ok = this.raise(session, 'error', line);
    if (ok) this.restartItems.add(session.id);
    return ok;
  }

  /** IDX-1644: ends the item raised by `raiseRestart` (nothing else's). */
  clearRestart(sessionId: string): void {
    if (!this.restartItems.delete(sessionId)) return;
    this.remove(sessionId);
  }

  /** ticket 1972: the app is about to carry this chat on after a passing error, so the error asks for nobody yet. */
  retrying: ((sessionId: string) => boolean) | null = null;

  /**
   * Re-derive the attention item for a session. `reported` is the kind the driver attached to its
   * status event (contract `StatusEvent.attention`); it wins over the derived kind, except that
   * idle/working never hold attention — unless the driver reports `error`, which always does.
   */
  sync(
    session: Pick<Session, 'id' | 'projectId' | 'status'>,
    hasPendingPermission: boolean,
    reported?: AttentionKind | undefined,
  ): void {
    const derived = attentionKindFor(session.status, hasPendingPermission);
    // A driver-reported error always needs the user, even on an otherwise idle session.
    const kind = reported === 'error' ? 'error' : derived === null ? null : (reported ?? derived);
    let current = this.deps.db.prepare('SELECT * FROM attention WHERE session_id = ?').get(session.id) as AttentionRow | undefined;
    // IDX-403: a failed background job's item is not derived from the status, so it holds against re-syncs and a request replaces it...
    // IDX-686: ...until a later turn runs and ends well (a user send or the agent going on), which clears it; the failure stays in the transcript.
    const job = this.jobErrors.get(session.id);
    if (current?.kind === 'error' && job) {
      if (session.status === 'working') {
        if (!job.workingAtRaise) job.turnSeen = true;
        return;
      }
      // ticket 1921: a later turn (or the one the job failed during) that fails is the news now: a new item, without the job's line.
      if (session.status === 'error' && (job.turnSeen || job.workingAtRaise)) {
        this.remove(session.id);
        current = undefined;
      } else {
        job.workingAtRaise = false;
        const turnEndedWell = job.turnSeen && reported !== 'error' && (session.status === 'done' || session.status === 'idle');
        if (kind !== 'permission' && kind !== 'question' && !turnEndedWell) return;
        this.forgetJob(session.id);
      }
    }
    if (kind === 'error' && this.retrying?.(session.id)) {
      if (current && current.kind !== 'done') this.remove(session.id);
      return;
    }
    if (kind === null) {
      // ticket 1918: a finished reply stays to review until the person judges it, answers, or the chat works again (a resume is not a judgement).
      if (current?.kind === 'done' && session.status !== 'working') return;
      if (current) this.remove(session.id);
      return;
    }
    if (current?.kind === kind) return;
    this.drop(ATTENTION.seenKey, session.id);
    if (kind !== 'done') this.unmark(session.id);
    this.deps.db
      .prepare(`INSERT INTO attention (session_id, project_id, kind, since) VALUES (?, ?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET project_id = excluded.project_id, kind = excluded.kind, since = excluded.since`)
      .run(session.id, session.projectId, kind, this.deps.now());
    this.changed();
  }

  /** IDX-732: told before a dismiss removes the item (the time ledger records the wait as dismissed). */
  onDismiss: ((sessionId: string) => void) | null = null;

  dismiss(sessionId: string): void {
    try { this.onDismiss?.(sessionId); } catch { /* a listener never blocks a dismiss */ }
    this.remove(sessionId);
  }

  /** IDX-1627: told when a failed job's item ends (dismissed, answered by a later turn), so the job row stops saying it needs the person. */
  onJobCleared: ((sessionId: string, jobId: string) => void) | null = null;

  private forgetJob(sessionId: string): void {
    const job = this.jobErrors.get(sessionId);
    this.jobErrors.delete(sessionId);
    if (job?.jobId !== undefined) { try { this.onJobCleared?.(sessionId, job.jobId); } catch { /* a listener never blocks attention */ } }
  }

  private remove(sessionId: string): void {
    this.forgetJob(sessionId);
    this.unmark(sessionId);
    this.drop(ATTENTION.seenKey, sessionId);
    const res = this.deps.db.prepare('DELETE FROM attention WHERE session_id = ?').run(sessionId);
    if (res.changes > 0) this.changed();
  }

  /** ticket 1959: the limit waits changed, so what is listed may have. */
  refresh(): void { this.changed(); }

  private changed(): void {
    this.deps.broadcast('attention.changed', { items: this.list() });
  }
}
