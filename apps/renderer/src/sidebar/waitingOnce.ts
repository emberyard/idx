import { useMemo } from 'react';
import { useNeedsYouList } from '../store/attention';

/**
 * ticket 1183: a chat that waits on you is listed once, in the pinned Needs you group; the project lists leave it out while it waits (it returns to
 * its place when answered). The ids come from the same list the group draws (`useNeedsYouList`), so the two can never disagree.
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
