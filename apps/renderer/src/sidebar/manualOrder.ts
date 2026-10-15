import { SIDEBAR_NAV } from '#config';

/**
 * ticket 298 manual order. The sidebar lists in a stable recency order; the user can put things where they want them. A manual list
 * (per window, saved with the layout) holds only the ids the user moved: those come first, in that order; everything else keeps the
 * recency order below them. So an item never moved is never pinned in place, and a manual move never archives or deletes anything.
 */

/** `wanted` (recency order) with the manual ids that are in it first, in manual order. */
export function applyManualOrder(wanted: readonly string[], manual: readonly string[] | undefined): string[] {
  if (!manual || manual.length === 0) return [...wanted];
  const have = new Set(wanted);
  const first = manual.filter((id, i) => have.has(id) && manual.indexOf(id) === i);
  const taken = new Set(first);
  return [...first, ...wanted.filter((id) => !taken.has(id))];
}

export type MoveTo = 'top' | 'up' | 'down' | { before: string } | { after: string };

/** Where `id` would land in `visible` (the group as shown now), or null when that is where it already is. */
function target(visible: readonly string[], id: string, to: MoveTo): { from: number; at: number } | null {
  const from = visible.indexOf(id);
  if (from < 0) return null;
  let at: number;
  if (to === 'top') at = 0;
  else if (to === 'up') at = from - 1;
  else if (to === 'down') at = from + 1;
  else {
    const other = visible.indexOf('before' in to ? to.before : to.after);
    if (other < 0 || visible[other] === id) return null;
    const slot = 'before' in to ? other : other + 1; // a gap in the list with `id` still in it
    at = slot > from ? slot - 1 : slot;
  }
  at = Math.max(0, Math.min(visible.length - 1, at));
  return at === from ? null : { from, at };
}

/** True when the move would change anything (a menu item is disabled when it would not). */
export const canMove = (visible: readonly string[], id: string, to: MoveTo): boolean => target(visible, id, to) !== null;

/**
 * The new manual list after moving `id` inside its group `visible`. Move to top records just that id. Any other move records the
 * group's order down to the lower of the two positions, so the neighbours it swapped with keep their new places too. Ids of other
 * groups already in `manual` are kept (after these). Null = nothing to change.
 */
export function moveWithin(visible: readonly string[], manual: readonly string[], id: string, to: MoveTo): string[] | null {
  const t = target(visible, id, to);
  if (!t) return null;
  const next = [...visible];
  next.splice(t.from, 1);
  next.splice(t.at, 0, id);
  const recorded = to === 'top' ? [id] : next.slice(0, Math.max(t.from, t.at) + 1);
  const taken = new Set(recorded);
  return [...recorded, ...manual.filter((x) => !taken.has(x))].slice(0, SIDEBAR_NAV.manualMax);
}

/** Forget ids that no longer exist (a deleted chat, a removed project), so the list cannot grow without end. */
export const pruneManual = (manual: readonly string[], exists: (id: string) => boolean): string[] => manual.filter(exists).slice(0, SIDEBAR_NAV.manualMax);
