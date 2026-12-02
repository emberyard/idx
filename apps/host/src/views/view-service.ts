import { type View, type ViewKind, type ViewRef, type ViewSpec, viewTargetKey } from '@idx/protocol/schemas';
import type { HostDeps } from '../context.js';
import { invalid, notFound } from '../errors.js';
import { newId } from '../util/ids.js';
import { decodeRows } from '../util/tolerant.js';

interface ViewRow {
  id: string; kind: string; project_id: string; ref: string; target_key: string;
  window_id: string; home_window_id: string | null; created_at: number;
}

const toView = (r: ViewRow): View => ({
  id: r.id,
  kind: r.kind as ViewKind,
  projectId: r.project_id,
  ref: JSON.parse(r.ref) as ViewRef,
  windowId: r.window_id,
  homeWindowId: r.home_window_id,
  createdAt: r.created_at,
});

/**
 * IDX-7: popped-out views. The host owns them; a window only places them.
 * Hard rule, enforced by the UNIQUE `target_key`: one row per session / terminal / diff / file, so a view is never in
 * two windows at once. Moving a view is one row update; the thing behind it (driver, PTY, file) never restarts.
 */
export class ViewService {
  constructor(private readonly deps: HostDeps) {}

  list(): View[] {
    return decodeRows('views', this.deps.db.prepare('SELECT * FROM views ORDER BY created_at, rowid').all() as ViewRow[], toView); // IDX-550: a bad row is skipped, not fatal
  }

  get(id: string): View {
    const row = this.deps.db.prepare('SELECT * FROM views WHERE id = ?').get(id) as ViewRow | undefined;
    if (!row) throw notFound('view', id);
    return toView(row);
  }

  /** Where `spec`'s target is placed now, or null when it is at home in its project window. */
  find(spec: Pick<ViewSpec, 'kind' | 'projectId' | 'ref'>): View | null {
    const key = viewTargetKey(spec);
    if (key === null) return null;
    const row = this.deps.db.prepare('SELECT * FROM views WHERE target_key = ?').get(key) as ViewRow | undefined;
    return row ? toView(row) : null;
  }

  locate(q: { sessionId?: string | undefined; terminalId?: string | undefined }): View | null {
    const key = q.sessionId ? `session:${q.sessionId}` : q.terminalId ? `terminal:${q.terminalId}` : null;
    if (key === null) return null;
    const row = this.deps.db.prepare('SELECT * FROM views WHERE target_key = ?').get(key) as ViewRow | undefined;
    if (row) return toView(row);
    // IDX-1587: a CEO or Team Lead chat is popped out by role (`master:app` / `master:<project>`), so a window found by chat id also finds it.
    if (q.sessionId) {
      const m = this.deps.db.prepare('SELECT project_id FROM master_chats WHERE session_id = ?').get(q.sessionId) as { project_id: string } | undefined;
      if (m) {
        const byRole = this.deps.db.prepare('SELECT * FROM views WHERE target_key = ?').get(`master:${m.project_id === '*' ? 'app' : m.project_id}`) as ViewRow | undefined;
        if (byRole) return toView(byRole);
      }
    }
    return null;
  }

  /** Places a view; an already placed target comes back untouched (`existing`), never as a second copy. */
  open(input: { spec: ViewSpec; windowId: string; homeWindowId: string | null }): { view: View; existing: boolean } {
    const key = viewTargetKey(input.spec);
    if (key === null) throw invalid('view spec names no target');
    const found = this.find(input.spec);
    if (found) return { view: found, existing: true };
    const view: View = {
      id: newId(),
      kind: input.spec.kind,
      projectId: input.spec.projectId,
      ref: input.spec.ref,
      windowId: input.windowId,
      homeWindowId: input.homeWindowId,
      createdAt: this.deps.now(),
    };
    this.deps.db
      .prepare('INSERT INTO views (id, kind, project_id, ref, target_key, window_id, home_window_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(view.id, view.kind, view.projectId, JSON.stringify(view.ref), key, view.windowId, view.homeWindowId, view.createdAt);
    this.deps.broadcast('view.changed', { view, removed: false });
    return { view, existing: false };
  }

  move(id: string, windowId: string): View {
    const view = { ...this.get(id), windowId };
    this.deps.db.prepare('UPDATE views SET window_id = ? WHERE id = ?').run(windowId, id);
    this.deps.broadcast('view.changed', { view, removed: false });
    return view;
  }

  /** Dock back / close: idempotent (a second dock of the same view is a no-op). */
  close(id: string): void {
    const row = this.deps.db.prepare('SELECT * FROM views WHERE id = ?').get(id) as ViewRow | undefined;
    if (!row) return;
    this.deps.db.prepare('DELETE FROM views WHERE id = ?').run(id);
    try {
      this.deps.broadcast('view.changed', { view: toView(row), removed: true });
    } catch {
      // A stored ref that is not JSON must not keep the rest of this window's views on disk.
    }
  }

  /** IDX-7: an archived session's / project's popped-out views close (their view windows close themselves). */
  closeForSession(sessionId: string): void {
    const v = this.locate({ sessionId });
    if (v) this.close(v.id);
  }

  closeForProject(projectId: string): void {
    const rows = this.deps.db.prepare('SELECT id FROM views WHERE project_id = ?').all(projectId) as Array<{ id: string }>;
    for (const r of rows) this.close(r.id);
  }

  /** A window left the restore set: its views go with it (they would otherwise point at a window that is gone). */
  closeForWindow(windowId: string): void {
    const rows = this.deps.db.prepare('SELECT * FROM views WHERE window_id = ?').all(windowId) as ViewRow[];
    for (const r of rows) this.close(r.id);
  }
}
