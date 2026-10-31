import type { Bounds, PanelLayout, AppWindow, WindowKind } from '@idx/protocol/schemas';
import type { HostDeps } from '../context.js';
import { notFound } from '../errors.js';
import { newId } from '../util/ids.js';
import { decodeRows, expect } from '../util/tolerant.js';
import type { ViewService } from '../views/view-service.js';

interface WindowRow { id: string; kind?: string; bounds: string; project_ids: string; active_project_id: string | null; layout: string; updated_at: number }

export interface RegisterWindowInput {
  id?: string | undefined;
  kind?: WindowKind | undefined;
  bounds: Bounds;
  projectIds: string[];
  activeProjectId: string | null;
  layout: PanelLayout;
}

export interface SaveLayoutInput {
  id: string;
  kind?: WindowKind | undefined;
  bounds?: Bounds | undefined;
  projectIds?: string[] | undefined;
  activeProjectId?: string | null | undefined;
  layout?: PanelLayout | undefined;
  /** IDX-576: echoed on `window.changed` for this save; not written to the row. */
  seq?: number | undefined;
  rev?: number | undefined;
}

const toWindow = (r: WindowRow): AppWindow => ({
  id: r.id,
  // IDX-7: only view windows carry a kind on the wire; absent = a project window (every pre-IDX-7 record).
  ...(r.kind === 'view' ? { kind: 'view' as const } : {}),
  bounds: json<Bounds>(r.bounds, 'windows.bounds', (b) => typeof b === 'object' && b !== null && !Array.isArray(b)),
  projectIds: json<string[]>(r.project_ids, 'windows.project_ids', (v) => Array.isArray(v) && v.every((x) => typeof x === 'string')),
  activeProjectId: r.active_project_id,
  layout: json<PanelLayout>(r.layout, 'windows.layout', (b) => typeof b === 'object' && b !== null && !Array.isArray(b)),
});

/** IDX-550: parses a stored column and checks its shape; a bad value throws, and `list()` then skips the whole row. */
function json<T>(raw: string, what: string, shaped: (v: unknown) => boolean): T {
  const v: unknown = JSON.parse(raw);
  expect(shaped(v), what);
  return v as T;
}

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
  /** `views` (IDX-7): a window leaving the restore set takes its popped-out views with it. */
  constructor(private readonly deps: HostDeps, private readonly views?: ViewService, private readonly onProjectSwitch?: () => void) {}

  list(): AppWindow[] {
    // IDX-550: a window row that cannot be read is skipped (and logged); the others still restore.
    return decodeRows('windows', this.deps.db.prepare('SELECT * FROM windows ORDER BY rowid').all() as WindowRow[], toWindow);
  }

  get(id: string): AppWindow {
    const row = this.deps.db.prepare('SELECT * FROM windows WHERE id = ?').get(id) as WindowRow | undefined;
    if (!row) throw notFound('window', id);
    return toWindow(row);
  }

  register(input: RegisterWindowInput): AppWindow {
    return this.save(normalize({
      id: input.id ?? newId(),
      ...(input.kind === 'view' ? { kind: 'view' as const } : {}),
      bounds: input.bounds,
      projectIds: input.projectIds,
      activeProjectId: input.activeProjectId,
      layout: input.layout,
    }));
  }

  saveLayout(input: SaveLayoutInput): AppWindow {
    const current = this.get(input.id);
    const kind = input.kind ?? current.kind;
    // IDX-67: a different project brought to the front of a window counts as a project switch (metrics only).
    if (input.activeProjectId != null && input.activeProjectId !== current.activeProjectId) this.onProjectSwitch?.();
    return this.save(normalize({
      id: current.id,
      ...(kind === 'view' ? { kind } : {}),
      bounds: input.bounds ?? current.bounds,
      projectIds: input.projectIds ?? current.projectIds,
      activeProjectId: input.activeProjectId !== undefined ? input.activeProjectId : current.activeProjectId,
      layout: input.layout ?? current.layout,
      ...(input.seq !== undefined ? { seq: input.seq } : {}),
      ...(input.rev !== undefined ? { rev: input.rev } : {}),
    }));
  }

  unregister(id: string): void {
    const row = this.deps.db.prepare('SELECT * FROM windows WHERE id = ?').get(id) as WindowRow | undefined;
    this.deps.db.prepare('DELETE FROM windows WHERE id = ?').run(id);
    this.views?.closeForWindow(id);
    // Tell other windows (spec §8); the payload is the last known record of the closed window.
    if (row) this.deps.broadcast('window.changed', { window: toWindow(row) });
  }

  private save(w: AppWindow): AppWindow {
    this.deps.db
      .prepare(`INSERT INTO windows (id, kind, bounds, project_ids, active_project_id, layout, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, bounds = excluded.bounds, project_ids = excluded.project_ids,
        active_project_id = excluded.active_project_id, layout = excluded.layout, updated_at = excluded.updated_at`)
      .run(w.id, w.kind ?? 'project', JSON.stringify(w.bounds), JSON.stringify(w.projectIds), w.activeProjectId, JSON.stringify(w.layout), this.deps.now());
    // Every window write is broadcast so all windows (and the source of a moved project) stay in sync.
    // seq/rev ride on this echo only (IDX-576); the stored row has no columns for them.
    const { seq, rev, ...stored } = w;
    this.deps.broadcast('window.changed', { window: { ...stored, ...(seq !== undefined ? { seq } : {}), ...(rev !== undefined ? { rev } : {}) } });
    return stored;
  }
}
