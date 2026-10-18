import type { BrowserTabMove } from '../../shared/bridge';

/**
 * ticket 341: the order of a project's browser tabs after one move, or null when that is no move (an end, itself, a tab of another
 * project, an unknown tab). Only the moved tab changes place; the rest keep their order. Pure: the manager applies it.
 */
export function movedTabs(ids: readonly string[], id: string, to: BrowserTabMove): string[] | null {
  const from = ids.indexOf(id);
  if (from < 0) return null;
  let at: number;
  if ('by' in to) at = from + to.by;
  else {
    const other = ids.indexOf('before' in to ? to.before : to.after);
    if (other < 0 || other === from) return null;
    at = 'before' in to ? (other < from ? other : other - 1) : (other < from ? other + 1 : other);
  }
  if (at < 0 || at >= ids.length || at === from) return null;
  const next = [...ids];
  next.splice(from, 1);
  next.splice(at, 0, id);
  return next;
}
