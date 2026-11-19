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


