import { useMemo } from 'react';
import { useNeedsYouList } from '../store/attention';

/**
 * A chat that waits is pinned in Needs you, and it also stays in its project list so its place is not lost when that group is out of view.
 * The approval mark is drawn once, on the Needs you row. These ids come from the same list that group draws.
 */
export function useWaitingIds(): ReadonlySet<string> {
  const list = useNeedsYouList();
  return useMemo(() => new Set(list.map((e) => e.sessionId)), [list]);
}

/**
 * `chats` without the ones that wait. The open chat stays in its project list (the fill can show in both places) even while it also
 * sits in Needs you. The Needs you row is the one current item. Returns the same array when none waits (no new identity, no re-render of memoised lists).
 */
export function withoutWaiting<T extends { id: string }>(chats: readonly T[], waiting: ReadonlySet<string>, openId?: string | null): readonly T[] {
  if (waiting.size === 0 || !chats.some((c) => waiting.has(c.id) && c.id !== openId)) return chats;
  return chats.filter((c) => c.id === openId || !waiting.has(c.id));
}

/** ticket 1264: a pinned chat is listed in the Pinned group, not in its project group (one row per chat). */
export const notPinned = (x: { pinned: boolean }): boolean => !x.pinned;
