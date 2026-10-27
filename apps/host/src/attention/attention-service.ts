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

export class AttentionService {
  /**
   * IDX-403: chats whose error item came from a failed background job, with its one line ("Background job failed: pull2.py"). Such an
   * item is not derived from the chat's status, so a later turn (the agent going on by itself) does not clear it; only a request
   * (permission, question) replaces it, and Dismiss / opening it ends it. Kept in memory: after a restart the item stays, without its line.
   */
  private readonly jobErrors = new Map<string, string | undefined>();

  constructor(private readonly deps: HostDeps) {}

  list(): Attention[] {
    return (this.deps.db.prepare('SELECT * FROM attention ORDER BY since ASC, session_id ASC').all() as AttentionRow[]).map((r) => {
      const a = toAttention(r);
      const summary = r.kind === 'error' ? this.jobErrors.get(r.session_id) : undefined;
      return summary === undefined ? a : { ...a, summary };
    });
  }

  /**
   * IDX-403: a background job ended while nothing else holds the chat's attention. `error` (it failed) needs the person: it replaces a
   * finished-reply item and stays until dismissed. `done` (it finished) is only the quiet New reply mark: it never replaces anything,
   * and not while the chat is working (that turn's own end will mark it).
   */
  raise(session: Pick<Session, 'id' | 'projectId' | 'status'>, kind: 'error' | 'done', summary?: string): void {
    const current = this.deps.db.prepare('SELECT * FROM attention WHERE session_id = ?').get(session.id) as AttentionRow | undefined;
    if (kind === 'done') {
      if (current || session.status === 'working') return;
    } else {
      if (current && current.kind !== 'done' && current.kind !== 'error') return;
      this.jobErrors.set(session.id, summary);
    }
    this.deps.db
      .prepare(`INSERT INTO attention (session_id, project_id, kind, since) VALUES (?, ?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET project_id = excluded.project_id, kind = excluded.kind, since = excluded.since`)
      .run(session.id, session.projectId, kind, this.deps.now());
    this.changed();
  }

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
    const current = this.deps.db.prepare('SELECT * FROM attention WHERE session_id = ?').get(session.id) as AttentionRow | undefined;
    // IDX-403: a failed background job's item outlives the turns after it; only a request replaces it.
    if (current?.kind === 'error' && this.jobErrors.has(session.id)) {
      if (kind !== 'permission' && kind !== 'question') return;
      this.jobErrors.delete(session.id);
    }
    if (kind === null) {
      if (current) this.remove(session.id);
      return;
    }
    if (current?.kind === kind) return;
    this.deps.db
      .prepare(`INSERT INTO attention (session_id, project_id, kind, since) VALUES (?, ?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET project_id = excluded.project_id, kind = excluded.kind, since = excluded.since`)
      .run(session.id, session.projectId, kind, this.deps.now());
    this.changed();
  }

  dismiss(sessionId: string): void {
    this.remove(sessionId);
  }

  private remove(sessionId: string): void {
    this.jobErrors.delete(sessionId);
    const res = this.deps.db.prepare('DELETE FROM attention WHERE session_id = ?').run(sessionId);
    if (res.changes > 0) this.changed();
  }

  private changed(): void {
    this.deps.broadcast('attention.changed', { items: this.list() });
  }
}
