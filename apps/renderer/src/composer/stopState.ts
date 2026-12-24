import type { Message } from '../host/rpc';
import { sendingCopyFor } from '#config';

/** ticket 1956: waiting, and the app can still send it now or take it back (not already inside a turn that cannot give it back). */
const takeable = (m: Message, kind: string | undefined): boolean => m.role === 'user' && m.queued === true && !m.paused && (m.heldBy === 'host' || !sendingCopyFor(kind).steerOnly);

/** The messages sent mid-turn that the turn has not taken yet and Esc or ⌃↵ can send now. */
export const queuedMessages = (messages: readonly Message[], kind: string | undefined): Message[] => messages.filter((m) => takeable(m, kind));

/** How many are waiting. A count, not a new array, so a token does not allocate. */
export function queuedCount(messages: readonly Message[], kind: string | undefined): number {
  let n = 0;
  for (let i = 0; i < messages.length; i++) if (takeable(messages[i]!, kind)) n += 1;
  return n;
}
