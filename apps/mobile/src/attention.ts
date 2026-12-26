import { useMemo, useSyncExternalStore } from 'react';
import { attentionLoad, failingCheckIds, type NeedsYouFacts } from '@idx/phone-core';
import { sendQueue } from './sender';
import { usePrs } from './ship';
import { useApp } from './store';

/**
 * Ticket 1375: what opening a chat clears: a failed run. It waits in Needs you until the person has opened that chat, then drops back to the list with its
 * Failed mark. ticket 1904: a finished result keeps its mark until it is judged (Good, a message sent, Mark all): see `review.ts`.
 */
export const SEEN_ON_OPEN: ReadonlySet<string> = new Set(['error']);
/** The attention list without the items that opening `sessionId` clears. */
export function afterOpen<A extends { sessionId: string; kind: string }>(attention: readonly A[], sessionId: string): A[] {
  return attention.filter((a) => a.sessionId !== sessionId || !SEEN_ON_OPEN.has(a.kind));
}

export function useNeedsFacts(): NeedsYouFacts {
  const items = useSyncExternalStore(sendQueue.subscribe, sendQueue.items);
  const conn = useApp((x) => x.conn);
  const prs = usePrs((x) => x.byChat);
  return useMemo((): NeedsYouFacts => ({
    failingChecks: failingCheckIds(prs),
    failedSends: new Set(items.flatMap((m) => (m.state === 'failed' ? [m.chatId] : []))),
    macOffline: conn === 'offline',
  }), [prs, conn, items]);
}

export function useAttentionCount(): number {
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const projects = useApp((x) => x.projects);
  const snoozes = useApp((x) => x.snoozes);
  const facts = useNeedsFacts();
  // Ticket 1970: the rows of the Inbox's Needs you, nothing else (a Mac that is away is said on the page, not counted).
  return useMemo(() => attentionLoad({ sessions, attention, projects, snoozes }, facts).rows.length, [sessions, attention, projects, snoozes, facts]);
}
