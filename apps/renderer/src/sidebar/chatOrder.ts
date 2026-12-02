import { effectiveChatSort } from '../store/nav';
import { chatListLimits } from './ChatListTail';
import type { IdxState } from '../store/store';
import { chatSections, focusedProjectId, projectChats, selectActiveSessionId } from '../store/selectors';
import { pinnedChatIds } from './pinned';
import { settledNow } from './settled';
import { sectionIndex } from './sections';
import { applyManualOrder } from './manualOrder';
import { usePrefs } from '../theme/prefs';
import { waitingChats } from '../store/needsYou';
import { sortByTurn, turnRanks } from './turnSort';
import { keepListed } from './listKeep';
import { tuckMsOf } from '../store/tuckAway';
import { orderedActive } from './useChatOrder';

/**
 * ticket 339: the chats of a project in the order the sidebar's "This project" lists them: pinned chats first, then the recent ones,
 * each group in the order the person set by hand (manual order) with everything else in recency order after it. This is the ONE
 * order Previous Chat / Next Chat (⌥⌘↑ / ⌥⌘↓) walk, so the key and the list never disagree. Chats that need you are NOT moved to the
 * front here (they have their own section and ⌘⇧U); the order is the one you arranged. Only chats the sidebar shows are in it (the
 * ones past the list's cap are one "All N chats" away), and the chat in front is always shown.
 */
export function visibleChatIds(st: IdxState, projectId: string, now: number): string[] {
  // Design v5: a chat that waits on you stays in its project's rows (it wears the amber dot there), so the keys walk it too (⌘⇧U walks only the waiting ones).
  // ticket 1264: pinned chats are in the Pinned group, walked before the project's rows.
  // ticket 1264: in a project's own window settled chats are in their own folded group; the main window lists them in their project (design v5: no Earlier group).
  const settled = focusedProjectId(st) ? settledNow(st) : new Set<string>();
  const sectioned = sectionIndex(usePrefs.getState().chatSections);
  const chats = projectChats(st, projectId).filter((c) => !c.pinned && !settled.has(c.id) && !sectioned.has(c.id));
  const current = st.activeProjectId === projectId ? selectActiveSessionId(st) : null;
  const { cap } = chatListLimits();
  void now;
  // ticket 563: Recent ignores the hand-set order, Manual applies it (the same rule as the sidebar list).
  const sort = effectiveChatSort(st.nav, projectId, usePrefs.getState().chatOrder);
  // ticket 1571: the walk skips the chats tucked into the "N older" fold, the same as the list.
  const afterMs = tuckMsOf(usePrefs.getState().tuckAwayDays);
  const marks = usePrefs.getState().turnMarks;
  const flagged = new Set(Object.keys(marks).filter((id) => marks[id]?.flagAt !== undefined));
  const sections = chatSections(chats, st, current, { cap, parked: usePrefs.getState().parked, snoozed: st.snoozes, keep: keepListed(projectId, chats, st, current), sort, ...(afterMs !== null ? { tuck: { afterMs, now: Date.now(), flagged } } : {}) });
  const manual = sort === 'manual' ? st.nav.order.chats[projectId] : undefined;
  const recent = applyManualOrder(orderedActive(sections.active, sort), manual);
  // ticket 599: the same "Your turn first" order the list shows.
  const ordered = sort === 'turn' ? sortByTurn(recent, turnRanks(recent, st, usePrefs.getState().turnMarks)) : recent;
  return [...applyManualOrder(sections.pinned.map((x) => x.id), manual), ...ordered];
}

/** The chat before / after `current` in that order, wrapping at the ends; none in front = the first / last. null = no chats. */
export function adjacentChat(order: readonly string[], current: string | null, dir: 1 | -1): string | null {
  if (order.length === 0) return null;
  const at = current ? order.indexOf(current) : -1;
  if (at < 0) return order.at(dir === 1 ? 0 : -1) ?? null;
  return order[(at + dir + order.length) % order.length] ?? null;
}

/** One stop of the walk: a chat and its project (the Needs you group holds chats of every project). */
export interface WalkStop { projectId: string; sessionId: string }

/**
 * ticket 1183 (R2A2): the chats ⌥⌘↑ / ⌥⌘↓ walk, in the order the sidebar shows them: the Needs you group first (every project, oldest wait first), then the
 * rows of the project in front. A waiting chat is listed once (in the group), so it appears once here; no chat the sidebar shows is skipped.
 */
export function walkOrder(st: IdxState, projectId: string | null, now: number): WalkStop[] {
  const waiting = waitingChats(st);
  const group: WalkStop[] = waiting.map((w) => ({ projectId: w.projectId, sessionId: w.sessionId }));
  // ticket 1264: then the Pinned group (every project, newest activity first), then the rows of the project in front.
  const pinned: WalkStop[] = pinnedChatIds(st, new Set(waiting.map((w) => w.sessionId)), null, focusedProjectId(st)).map((sessionId) => ({ projectId: st.sessions[sessionId]!.projectId, sessionId }));
  const inGroup = new Set(waiting.map((w) => w.sessionId));
  const rows: WalkStop[] = projectId ? visibleChatIds(st, projectId, now).filter((sessionId) => !inGroup.has(sessionId)).map((sessionId) => ({ projectId, sessionId })) : [];
  return [...group, ...pinned, ...rows];
}

/** The stop before / after the chat in front in a walk; wraps; none in front = the first / last. */
export function adjacentStop(order: readonly WalkStop[], current: string | null, dir: 1 | -1): WalkStop | null {
  const id = adjacentChat(order.map((o) => o.sessionId), current, dir);
  return order.find((o) => o.sessionId === id) ?? null;
}
