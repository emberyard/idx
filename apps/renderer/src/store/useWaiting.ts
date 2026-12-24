import { useMemo } from 'react';
import { useTryHideRev } from '../compare/tryHide';
import { useIdx } from './context';
import { type WaitingChat, waitingChats } from './needsYou';

/** ticket 410: the chats waiting on you (oldest first), for any component. Same rule as every other surface (`./needsYou`). */
export function useWaitingChats(projectIds?: readonly string[]): WaitingChat[] {
  const sessions = useIdx((s) => s.sessions);
  const attention = useIdx((s) => s.attention);
  const permissions = useIdx((s) => s.permissions);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const quiet = useIdx((s) => s.quiet);
  const outgoing = useIdx((s) => s.outgoing);
  const key = projectIds?.join('\n');
  const hideRev = useTryHideRev();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is `projectIds` by value
  return useMemo(() => waitingChats({ sessions, attention, permissions, pendingArchive, quiet, outgoing }, projectIds), [sessions, attention, permissions, pendingArchive, quiet, outgoing, key, hideRev]);
}
