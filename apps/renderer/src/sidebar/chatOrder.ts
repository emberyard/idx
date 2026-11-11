import { effectiveChatSort } from '../store/nav';
import { chatListLimits } from './ChatListTail';
import type { IdxState } from '../store/store';
import { chatSections, projectChats, selectActiveSessionId } from '../store/selectors';
import { applyManualOrder } from './manualOrder';
import { usePrefs } from '../theme/prefs';
import { sortByTurn, turnRanks } from './turnSort';
import { keepListed } from './listKeep';
import { waitingChats } from '../store/needsYou';
import { orderedActive } from './useChatOrder';

/**
 * ticket 339: the chats of a project in the order the sidebar's "This project" lists them: pinned chats first, then the recent ones,
 * each group in the order the person set by hand (manual order) with everything else in recency order after it. This is the ONE
 * order Previous Chat / Next Chat (⌥⌘↑ / ⌥⌘↓) walk, so the key and the list never disagree. Chats that need you are NOT moved to the
 * front here (they have their own section and ⌘⇧U); the order is the one you arranged. Only chats the sidebar shows are in it (the
 * ones past the list's cap are one "All N chats" away), and the chat in front is always shown.
 */
export function visibleChatIds(st: IdxState, projectId: string, now: number): string[] {
  // ticket 1183: a chat that waits on you is in the Needs you group, not in the project's rows: the keys walk the rows (⌘⇧U walks the waiting ones).
  const waiting = new Set(waitingChats(st).map((w) => w.sessionId));
  const chats = projectChats(st, projectId).filter((c) => !waiting.has(c.id));
  const current = st.activeProjectId === projectId ? selectActiveSessionId(st) : null;
  const { cap } = chatListLimits();
  void now;
  // ticket 563: Recent ignores the hand-set order, Manual applies it (the same rule as the sidebar list).
  const sort = effectiveChatSort(st.nav, projectId, usePrefs.getState().chatOrder);
  const sections = chatSections(chats, st, current, { cap, parked: usePrefs.getState().parked, snoozed: st.snoozes, keep: keepListed(projectId, chats, st, current), sort });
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
