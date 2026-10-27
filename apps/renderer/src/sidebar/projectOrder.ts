import type { Project } from '../host/rpc';
import type { Actions } from '../store/actions';
import { effectiveProjectSort, type NavState } from '../store/nav';
import { byPinRank, stripOrder } from '../store/selectors';
import type { IdxState } from '../store/store';
import { applyManualOrder } from './manualOrder';

/**
 * ticket 383 one project order per window, shared by the tab strip and the sidebar.
 *   Pinned projects first (their rank, shared by every window), then
 *   Manual: the projects you moved, in your order, then the rest in the place's own order (recency in the sidebar, opening order in the strip);
 *   Recent: the place's own order (most recent activity in the sidebar; the strip keeps the order tabs were opened or dragged in).
 * A move anywhere (sidebar drag, tab drag, Move up / down / to top) writes the same manual list and switches the window to Manual.
 */
export function sharedProjectOrder(ids: readonly string[], projects: Record<string, Project>, nav: Pick<NavState, 'projectSort' | 'order'>): string[] {
  const pinned = ids.filter((id) => projects[id]?.pinned).sort((a, b) => byPinRank(projects[a]!, projects[b]!));
  const rest = ids.filter((id) => !projects[id]?.pinned);
  return [...pinned, ...(effectiveProjectSort(nav) === 'manual' ? applyManualOrder(rest, nav.order.projects) : rest)];
}

/**
 * ticket 638: the project tabs exactly as the strip shows them (pinned first, then Manual or opening order). ⌘1…⌘9 pick from this list,
 * so the slot numbers shown while ⌘ is held are the keys that open them.
 */
export const shownStripOrder = (s: Pick<IdxState, 'windowProjectIds' | 'projects'> & { nav: Pick<NavState, 'projectSort' | 'order'> }): string[] =>
  sharedProjectOrder(stripOrder(s), s.projects, { projectSort: s.nav.projectSort, order: { projects: s.nav.order.projects, chats: {} } });

/**
 * ticket 383: a tab dropped in its own window's strip at `at` (an insertion index into `shown`, the strip as shown): the same move the
 * sidebar makes, so both places agree. A pinned tab moves among the pinned ones (their shared rank); any other among the rest.
 */
export function moveTab(actions: Pick<Actions, 'moveManual' | 'movePinnedProjectTo'>, shown: readonly string[], projects: Record<string, Project>, id: string, at: number): void {
  const pinned = projects[id]?.pinned === true;
  const group = shown.filter((x) => (projects[x]?.pinned === true) === pinned);
  if (!group.includes(id)) return;
  // The first tab of the same group at or after the drop point is the one it goes before; none = after the group's last.
  const before = shown.slice(at).find((x) => x !== id && group.includes(x));
  const after = group.filter((x) => x !== id).at(-1);
  const to = before ? { before } : after ? { after } : null;
  if (!to) return;
  if (pinned) void actions.movePinnedProjectTo(id, to);
  else actions.moveManual({ kind: 'projects' }, group, id, to);
}
