import type { WindowPatch } from '../../shared/bridge';
import type { Rect } from './bounds';
import type { SavedWindow } from './types';

const copy = (w: SavedWindow): SavedWindow => ({ ...w, bounds: { ...w.bounds }, projectIds: [...w.projectIds] });

export class WindowModel {
  private readonly records = new Map<string, SavedWindow>();

  /**
   * One project, one window (IDX-165): a project another window already holds is dropped from the incoming record, so
   * no path (restore, a racing drop, a stale renderer patch) can ever put it in two. Returns the dropped ids.
   */
  upsert(w: SavedWindow): string[] {
    const dropped = w.projectIds.filter((p) => this.heldElsewhere(p, w.id));
    const rec = copy(w);
    if (dropped.length > 0) {
      rec.projectIds = rec.projectIds.filter((p) => !dropped.includes(p));
      if (rec.activeProjectId !== null && !rec.projectIds.includes(rec.activeProjectId)) rec.activeProjectId = rec.projectIds[0] ?? null;
    }
    this.records.set(w.id, rec);
    return dropped;
  }
  private heldElsewhere(projectId: string, except: string): boolean {
    for (const [id, r] of this.records) if (id !== except && r.projectIds.includes(projectId)) return true;
    return false;
  }
  get(id: string): SavedWindow | undefined { const r = this.records.get(id); return r ? copy(r) : undefined; }
  remove(id: string): void { this.records.delete(id); }
  all(): SavedWindow[] { return [...this.records.values()].map(copy); }

  windowOf(projectId: string): string | undefined {
    for (const [id, r] of this.records) if (r.projectIds.includes(projectId)) return id;
    return undefined;
  }

  setBounds(id: string, b: Rect): void {
    const r = this.records.get(id);
    if (r) r.bounds = { ...b };
  }

  patch(id: string, p: WindowPatch): SavedWindow | undefined {
    const r = this.records.get(id);
    if (!r) return undefined;
    if (p.projectIds !== undefined) r.projectIds = [...new Set(p.projectIds)].filter((x) => !this.heldElsewhere(x, id));
    if (p.activeProjectId !== undefined) r.activeProjectId = p.activeProjectId;
    if (p.layout !== undefined) r.layout = p.layout;
    if (r.activeProjectId !== null && !r.projectIds.includes(r.activeProjectId)) r.activeProjectId = r.projectIds[0] ?? null;
    return copy(r);
  }

  detachProject(projectId: string): { from: string; sourceEmpty: boolean } | null {
    const from = this.windowOf(projectId);
    const r = from === undefined ? undefined : this.records.get(from);
    if (from === undefined || !r) return null;
    const idx = r.projectIds.indexOf(projectId);
    r.projectIds.splice(idx, 1);
    if (r.activeProjectId === projectId) r.activeProjectId = r.projectIds[Math.min(idx, r.projectIds.length - 1)] ?? null;
    return { from, sourceEmpty: r.projectIds.length === 0 };
  }

  attachProject(windowId: string, projectId: string, index?: number): void {
    const r = this.records.get(windowId);
    if (!r) return;
    for (const [id, o] of this.records) if (id !== windowId && o.projectIds.includes(projectId)) this.detachProject(projectId);
    const without = r.projectIds.filter((p) => p !== projectId);
    const at = index === undefined ? without.length : Math.max(0, Math.min(index, without.length));
    without.splice(at, 0, projectId);
    r.projectIds = without;
    r.activeProjectId = projectId;
  }
}
