import type { Message } from '../host/rpc';

/**
 * ticket 340: the line of queued messages of a chat, in the order they were sent, and where a move may go. Sent-with-Send and Send-now
 * messages are read in different ways by the agent (Send now cuts in), so a message only moves among those sent the same way:
 * mixing them would look like a reorder and change nothing.
 */
export interface QueueEntry { id: string; as: 'next' | 'now' }

export const queueOf = (messages: readonly Message[] | undefined): QueueEntry[] =>
  (messages ?? []).filter((m) => m.role === 'user' && m.queued === true && !m.paused).map((m) => ({ id: m.id, as: m.queuedAs === 'now' ? 'now' as const : 'next' as const }));

/** A cheap, stable value to subscribe to (the ids and how each was sent), so a streaming delta never re-renders a queued bubble. */
export const queueKey = (messages: readonly Message[] | undefined): string => queueOf(messages).map((q) => `${q.as === 'now' ? 'n' : 'x'}${q.id}`).join('|');
export const queueFromKey = (key: string): QueueEntry[] => (key === '' ? [] : key.split('|').map((k) => ({ id: k.slice(1), as: k[0] === 'n' ? 'now' as const : 'next' as const })));

export type QueueMove = 'earlier' | 'later' | { before: string } | { after: string };

/** The wanted order after moving `id`, or null when that is no move (an end, another way of sending, an unknown id). Never reorders anything else. */
export function movedQueue(queue: readonly QueueEntry[], id: string, to: QueueMove): string[] | null {
  const from = queue.findIndex((q) => q.id === id);
  if (from < 0) return null;
  const self = queue[from]!;
  let at: number;
  if (to === 'earlier') at = from - 1;
  else if (to === 'later') at = from + 1;
  else {
    const other = queue.findIndex((q) => q.id === ('before' in to ? to.before : to.after));
    if (other < 0 || other === from) return null;
    at = 'before' in to ? (other < from ? other : other - 1) : (other < from ? other + 1 : other);
  }
  if (at < 0 || at >= queue.length || at === from) return null;
  // Everything it would pass must have been sent the same way.
  const lo = Math.min(from, at), hi = Math.max(from, at);
  if (queue.slice(lo, hi + 1).some((q) => q.as !== self.as)) return null;
  const ids = queue.map((q) => q.id);
  ids.splice(from, 1);
  ids.splice(at, 0, id);
  return ids;
}
