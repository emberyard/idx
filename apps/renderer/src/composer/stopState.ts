import type { Message } from '../host/rpc';

/** The messages sent mid-turn that the turn has not taken yet. */
export const queuedMessages = (messages: readonly Message[]): Message[] => messages.filter((m) => m.role === 'user' && m.queued === true && !m.paused);

/** How many are waiting. A count, not a new array, so a token does not allocate. */
export function queuedCount(messages: readonly Message[]): number {
  let n = 0;
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]!;
    if (m.role === 'user' && m.queued === true && !m.paused) n += 1;
  }
  return n;
}
