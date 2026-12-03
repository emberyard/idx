import { clampWindowBounds, type Rect, type Size } from './bounds';
import type { SavedWindow, ViewRecord } from './types';

export interface RestorePlan {
  open: SavedWindow[];
  skipped: Array<{ id: string; reason: string }>;
  notes: string[];
  /** IDX-7: popped-out views whose target is gone (or whose window is not restored): closed on the host, logged. */
  dropViews: Array<{ id: string; reason: string }>;
}

/** IDX-7 inputs: the host's popped-out views and the sessions that still exist (null = unknown, keep them all). */
export interface ViewRestoreInput { views: readonly ViewRecord[]; liveSessionIds: ReadonlySet<string> | null }

/**
 * Two passes: project windows first, exactly as before IDX-7 (drop missing or archived
 * projects; a project claimed by two windows goes to the first), then view windows. A view is dropped, with a
 * reason, when its target is gone; a view window with no live view left is skipped, like a window with no projects.
 * A view window restores even when its home project window does not ("Dock back" then finds another way home).
 */
export function planRestore(
  saved: readonly SavedWindow[],
  liveProjectIds: ReadonlySet<string>,
  workAreas: readonly Rect[],
  opts: { min: Size; topBarPx: number; viewMin?: Size },
  v: ViewRestoreInput = { views: [], liveSessionIds: null },
): RestorePlan {
  const plan: RestorePlan = { open: [], skipped: [], notes: [], dropViews: [] };
  const claimed = new Set<string>();
  for (const w of saved) {
    if (w.kind === 'view') continue;
    if (w.projectIds.length === 0) {
      // Polish A: a Home window whose tabs were all closed was open at quit: it comes back (on Home). One the user
      // closed carries the closed mark; a record saved before the mark existed (`emptyHome` absent) was a close too.
      const layout = (w.layout && typeof w.layout === 'object' ? w.layout : {}) as Record<string, unknown>;
      if (layout.closedByUser === true || layout.emptyHome !== true) {
        plan.skipped.push({ id: w.id, reason: 'window has no projects (closed by user)' });
        continue;
      }
      plan.open.push({ ...w, activeProjectId: null, bounds: clampWindowBounds(w.bounds, workAreas, opts.min, opts.topBarPx) });
      continue;
    }
    const missing = w.projectIds.filter((p) => !liveProjectIds.has(p));
    const dupes = w.projectIds.filter((p) => liveProjectIds.has(p) && claimed.has(p));
    const kept = [...new Set(w.projectIds.filter((p) => liveProjectIds.has(p) && !claimed.has(p)))];
    if (kept.length === 0) {
      plan.skipped.push({
        id: w.id,
        reason: missing.length > 0
          ? `all projects missing: ${missing.join(', ')}`
          : `all projects already open in another window: ${dupes.join(', ')}`,
      });
      continue;
    }
    if (missing.length > 0) plan.notes.push(`window ${w.id}: dropped missing projects ${missing.join(', ')}`);
    if (dupes.length > 0) plan.notes.push(`window ${w.id}: dropped projects already restored elsewhere ${dupes.join(', ')}`);
    for (const p of kept) claimed.add(p);
    // null = the window was on Home (IDX-25): it restores to Home with its tabs. A missing active id falls back.
    const active = w.activeProjectId === null || kept.includes(w.activeProjectId) ? w.activeProjectId : (kept[0] ?? null);
    plan.open.push({
      ...w,
      projectIds: kept,
      activeProjectId: active,
      bounds: clampWindowBounds(w.bounds, workAreas, opts.min, opts.topBarPx),
    });
  }
  const deadReason = (view: ViewRecord): string | null => {
    if (!liveProjectIds.has(view.projectId)) return `project ${view.projectId} is missing or archived`;
    if (view.kind === 'session' && view.ref.master === undefined && v.liveSessionIds !== null && !v.liveSessionIds.has(view.ref.sessionId ?? '')) return `session ${view.ref.sessionId ?? '?'} is archived or gone`;
    return null;
  };
  const restoredViewWindows = new Set<string>();
  for (const w of saved) {
    if (w.kind !== 'view') continue;
    const mine = v.views.filter((x) => x.windowId === w.id);
    const live = mine.filter((x) => {
      const reason = deadReason(x);
      if (reason !== null) plan.dropViews.push({ id: x.id, reason });
      return reason === null;
    });
    if (live.length === 0) {
      plan.skipped.push({ id: w.id, reason: mine.length === 0 ? 'view window has no views (docked back)' : 'view window has no live views' });
      continue;
    }
    restoredViewWindows.add(w.id);
    plan.open.push({ ...w, projectIds: [], activeProjectId: null, bounds: clampWindowBounds(w.bounds, workAreas, opts.viewMin ?? opts.min, opts.topBarPx) });
  }
  for (const x of v.views) {
    if (!restoredViewWindows.has(x.windowId) && !plan.dropViews.some((d) => d.id === x.id)) plan.dropViews.push({ id: x.id, reason: `its window ${x.windowId} is not restored` });
  }
  return plan;
}
