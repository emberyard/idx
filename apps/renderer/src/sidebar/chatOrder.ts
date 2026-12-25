import { effectiveChatSort } from '../store/nav';
import { chatListLimits } from './ChatListTail';
import type { IdxState } from '../store/store';
import { chatSections, type ChatRow, focusedProjectId, isQuickChat, poppedSession, projectChats, selectActiveSessionId, sidebarChats } from '../store/selectors';
import { settledNow } from './settled';
import { sectionIndex } from './sections';
import { applyManualOrder } from './manualOrder';
import { usePrefs } from '../theme/prefs';
import { sortByTurn, turnRanks } from './turnSort';
import { keepListed } from './listKeep';
import { orderedActive } from './useChatOrder';
import { idleCheckNow } from './useIdleHide';

/**
 * ticket 339: the chats of a project in the order the sidebar's "This project" lists them: pinned chats first, then the recent ones,
 * each group in the order the person set by hand (manual order) with everything else in recency order after it. This is the ONE
 * order Previous Chat / Next Chat (⌥⌘↑ / ⌥⌘↓) walk, so the key and the list never disagree. Chats that need you are NOT moved to the
 * front here (they have their own section and ⌘⇧U); the order is the one you arranged. Only chats the sidebar shows are in it (the
 * ones past the list's cap are one "All N chats" away), and the chat in front is always shown.
 */
export function visibleChatIds(st: IdxState, projectId: string, now: number): string[] {
  // Design v5: a chat that waits on you stays in its project's rows (it wears the amber dot there), so the keys walk it too (⌘⇧U walks only the waiting ones).
  // ticket 1728: pinned chats are the first rows of their project.
  // ticket 1264: in a project's own window settled chats are in their own folded group; the main window lists them in their project (design v5: no Earlier group).
  const settled = focusedProjectId(st) ? settledNow(st) : new Set<string>();
  const sectioned = sectionIndex(usePrefs.getState().chatSections);
  const chats = projectChats(st, projectId).filter((c) => !settled.has(c.id) && !sectioned.has(c.id));
  const current = st.activeProjectId === projectId ? selectActiveSessionId(st) : null;
  const { cap } = chatListLimits();
  // ticket 1650: unpinned chats follow the sort; pinned chats keep the order they were moved into (the same rule as the sidebar list).
  const sort = effectiveChatSort(st.nav, projectId, usePrefs.getState().chatOrder);
  const sections = chatSections(chats, st, current, { cap, parked: usePrefs.getState().parked, snoozed: st.snoozes, keep: keepListed(projectId, chats, st, current), sort, ...idleCheckNow(st, projectId, now) });
  const manual = st.nav.order.chats[projectId]; // ticket 1650: read for the pinned group only
  const recent = orderedActive(sections.active, sort);
  // ticket 599: the same "Your turn first" order the list shows.
  const ordered = sort === 'turn' ? sortByTurn(recent, turnRanks(recent, st, usePrefs.getState().turnMarks)) : recent;
  return [...applyManualOrder(sections.pinned.map((x) => x.id), manual), ...ordered];
}

/** The chats with no project in the order the sidebar's Chats list draws them: pinned first, the rest by the chosen sort; your own sections aside. */
export function orderQuickRows(byActivity: readonly ChatRow[], sort: string, manual: readonly string[] | undefined, sectioned: { has(id: string): boolean }): ChatRow[] {
  const all = sort === 'recent' ? byActivity : [...byActivity].sort((a, b) => b.project.createdAt - a.project.createdAt || a.project.id.localeCompare(b.project.id));
  const by = new Map(all.map((r) => [r.project.id, r]));
  const pinnedIds = new Set(all.filter((r) => r.project.pinned).map((r) => r.project.id));
  const ordered = applyManualOrder(all.map((r) => r.project.id), manual?.filter((id) => pinnedIds.has(id))).flatMap((id) => { const r = by.get(id); return r ? [r] : []; });
  // ticket 1728: a pinned chat with no project is first in Chats (its pin mark shows on the row); the rest keep the sort.
  const pin = (r: ChatRow) => r.project.pinned || r.session?.pinned === true;
  // ticket 1923: a chat moved into your own section is listed there only.
  const elsewhere = (r: ChatRow) => r.session !== undefined && sectioned.has(r.session.id);
  return [...ordered.filter(pin), ...ordered.filter((r) => !pin(r))].filter((r) => !elsewhere(r));
}

/**
 * ticket 2005: where to go when the chat in front is archived, as when a tab closes: the next chat in its list, else the one before.
 * The list is the project's rows, or (a chat with no project) the Chats list. Ask BEFORE the chat is hidden. null = nowhere to go.
 */
export function archiveNeighbour(st: IdxState, sessionId: string, now: number): WalkStop | null {
  const session = st.sessions[sessionId];
  // A popped-out chat's window shows that one chat: it closes with it, and nothing else opens.
  if (!session || st.windowKind === 'view') return null;
  let order: WalkStop[];
  if (isQuickChat(st.projects[session.projectId])) {
    // A project's own window stays on its project.
    if (focusedProjectId(st)) return null;
    const sort = effectiveChatSort(st.nav, 'quick', usePrefs.getState().chatOrder);
    const rows = orderQuickRows(sidebarChats(st), sort, st.nav.order.chats.quick, sectionIndex(usePrefs.getState().chatSections));
    const idle = idleCheckNow(st, 'quick', now).idle;
    const parked = usePrefs.getState().parked;
    order = rows.flatMap((r) => {
      const x = r.session;
      if (!x) return [];
      // Only rows the list shows: not put away, and not left out as idle.
      if (x.id !== sessionId && (st.snoozes[x.id] !== undefined || parked[x.id] !== undefined || (!x.pinned && !r.project.pinned && idle(x)))) return [];
      return [{ projectId: r.project.id, sessionId: x.id }];
    });
  } else {
    order = visibleChatIds(st, session.projectId, now).map((id) => ({ projectId: session.projectId, sessionId: id }));
  }
  const at = order.findIndex((o) => o.sessionId === sessionId);
  if (at < 0) return null;
  // Never pull another window forward.
  const here = (o: WalkStop): boolean => !st.pendingArchive[o.sessionId] && poppedSession(st, o.projectId, o.sessionId) === null
    && !Object.entries(st.openByWindow).some(([window, ids]) => window !== st.windowId && ids.includes(o.projectId));
  return order.slice(at + 1).find(here) ?? order.slice(0, at).reverse().find(here) ?? null;
}

/** The chat before / after `current` in that order, wrapping at the ends; none in front = the first / last. null = no chats. */
export function adjacentChat(order: readonly string[], current: string | null, dir: 1 | -1): string | null {
  if (order.length === 0) return null;
  const at = current ? order.indexOf(current) : -1;
  if (at < 0) return order.at(dir === 1 ? 0 : -1) ?? null;
  return order[(at + dir + order.length) % order.length] ?? null;
}

/** One stop of the walk: a chat and its project. */
export interface WalkStop { projectId: string; sessionId: string }

/** The chats ⌥⌘↑ / ⌥⌘↓ walk: the rows of the project in front, in the order the sidebar shows them. */
export function walkOrder(st: IdxState, projectId: string | null, now: number): WalkStop[] {
  return projectId ? visibleChatIds(st, projectId, now).map((sessionId) => ({ projectId, sessionId })) : [];
}

/** The stop before / after the chat in front in a walk; wraps; none in front = the first / last. */
export function adjacentStop(order: readonly WalkStop[], current: string | null, dir: 1 | -1): WalkStop | null {
  const id = adjacentChat(order.map((o) => o.sessionId), current, dir);
  return order.find((o) => o.sessionId === id) ?? null;
}
