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
  constructor(private readonly deps: HostDeps) {}

  list(): Attention[] {
    return (this.deps.db.prepare('SELECT * FROM attention ORDER BY since ASC, session_id ASC').all() as AttentionRow[]).map(toAttention);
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
    const res = this.deps.db.prepare('DELETE FROM attention WHERE session_id = ?').run(sessionId);
    if (res.changes > 0) this.changed();
  }

  private changed(): void {
    this.deps.broadcast('attention.changed', { items: this.list() });
  }
}
