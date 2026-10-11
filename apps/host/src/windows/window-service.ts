import type { Bounds, PanelLayout, AppWindow } from '@idx/protocol/schemas';
import type { HostDeps } from '../context.js';
import { notFound } from '../errors.js';
import { newId } from '../util/ids.js';

interface WindowRow { id: string; bounds: string; project_ids: string; active_project_id: string | null; layout: string; updated_at: number }

export interface RegisterWindowInput {
  id?: string | undefined;
  bounds: Bounds;
  projectIds: string[];
  activeProjectId: string | null;
  layout: PanelLayout;
}

export interface SaveLayoutInput {
  id: string;
  bounds?: Bounds | undefined;
  projectIds?: string[] | undefined;
  activeProjectId?: string | null | undefined;
  layout?: PanelLayout | undefined;
}

const toWindow = (r: WindowRow): AppWindow => ({
  id: r.id,
  bounds: JSON.parse(r.bounds) as Bounds,
  projectIds: JSON.parse(r.project_ids) as string[],
  activeProjectId: r.active_project_id,
  layout: JSON.parse(r.layout) as PanelLayout,
});

/**
 * Dedupes the strip. `activeProjectId: null` is explicit ("no project in front" = the renderer's Home,
 * IDX-25) and is kept; only an active id that is no longer in the strip falls back to its first project.
 */
function normalize(w: AppWindow): AppWindow {
  const projectIds = [...new Set(w.projectIds)];
  const activeProjectId = w.activeProjectId === null || projectIds.includes(w.activeProjectId) ? w.activeProjectId : (projectIds[0] ?? null);
  return { ...w, projectIds, activeProjectId };
}

export class WindowService {
  constructor(private readonly deps: HostDeps) {}

  list(): AppWindow[] {
    return (this.deps.db.prepare('SELECT * FROM windows ORDER BY rowid').all() as WindowRow[]).map(toWindow);
  }

  get(id: string): AppWindow {
    const row = this.deps.db.prepare('SELECT * FROM windows WHERE id = ?').get(id) as WindowRow | undefined;
    if (!row) throw notFound('window', id);
    return toWindow(row);
  }

  register(input: RegisterWindowInput): AppWindow {
    return this.save(normalize({
      id: input.id ?? newId(),
      bounds: input.bounds,
      projectIds: input.projectIds,
      activeProjectId: input.activeProjectId,
      layout: input.layout,
    }));
  }

  saveLayout(input: SaveLayoutInput): AppWindow {
    const current = this.get(input.id);
    return this.save(normalize({
      id: current.id,
      bounds: input.bounds ?? current.bounds,
      projectIds: input.projectIds ?? current.projectIds,
      activeProjectId: input.activeProjectId !== undefined ? input.activeProjectId : current.activeProjectId,
      layout: input.layout ?? current.layout,
    }));
  }

  unregister(id: string): void {
    const row = this.deps.db.prepare('SELECT * FROM windows WHERE id = ?').get(id) as WindowRow | undefined;
    this.deps.db.prepare('DELETE FROM windows WHERE id = ?').run(id);
    // Tell other windows (spec §8); the payload is the last known record of the closed window.
    if (row) this.deps.broadcast('window.changed', { window: toWindow(row) });
  }

  private save(w: AppWindow): AppWindow {
    this.deps.db
      .prepare(`INSERT INTO windows (id, bounds, project_ids, active_project_id, layout, updated_at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET bounds = excluded.bounds, project_ids = excluded.project_ids,
        active_project_id = excluded.active_project_id, layout = excluded.layout, updated_at = excluded.updated_at`)
      .run(w.id, JSON.stringify(w.bounds), JSON.stringify(w.projectIds), w.activeProjectId, JSON.stringify(w.layout), this.deps.now());
    // Every window write is broadcast so all windows (and the source of a moved project) stay in sync.
    this.deps.broadcast('window.changed', { window: w });
    return w;
  }
}
