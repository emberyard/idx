import { clampWindowBounds, type Rect, type Size } from './bounds';
import type { SavedWindow } from './types';

export interface RestorePlan {
  open: SavedWindow[];
  skipped: Array<{ id: string; reason: string }>;
  notes: string[];
}

export function planRestore(
  saved: readonly SavedWindow[],
  liveProjectIds: ReadonlySet<string>,
  workAreas: readonly Rect[],
  opts: { min: Size; topBarPx: number },
): RestorePlan {
  const plan: RestorePlan = { open: [], skipped: [], notes: [] };
  const claimed = new Set<string>();
  for (const w of saved) {
    if (w.projectIds.length === 0) {
      plan.skipped.push({ id: w.id, reason: 'window has no projects (closed by user)' });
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
  return plan;
}
