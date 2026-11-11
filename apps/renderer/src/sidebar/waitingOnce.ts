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

/** `chats` without the ones that wait. Returns the same array when none waits (no new identity, no re-render of memoised lists). */
export function withoutWaiting<T extends { id: string }>(chats: readonly T[], waiting: ReadonlySet<string>): readonly T[] {
  return waiting.size === 0 || !chats.some((c) => waiting.has(c.id)) ? chats : chats.filter((c) => !waiting.has(c.id));
}
