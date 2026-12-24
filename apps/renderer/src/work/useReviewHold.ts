import { useEffect } from 'react';
import { useIdx } from '../store/context';
import { selectActiveSessionId } from '../store/selectors';
import { noteFront } from './review';

/** ticket 1903: keeps the result in front in To review while it is in front (its unread mark goes after a moment). Mounted once per window. */
export function useReviewHold(): void {
  const front = useIdx((s) => (s.view === 'chat' ? selectActiveSessionId(s) : null));
  const unreadAt = useIdx((s) => (front === null ? null : s.attention.find((a) => a.sessionId === front && a.kind === 'done')?.since ?? null));
  useEffect(() => { noteFront(front, unreadAt); }, [front, unreadAt]);
}
