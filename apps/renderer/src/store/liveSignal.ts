import type { SessionEvent } from '../host/rpc';

/**
 * ticket 347: when the host last SAID anything about a chat (a streamed word, a step, a result, a status or a card). Kept outside the
 * store on purpose: it changes with every delta and only the live status line reads it, once a second, so nothing re-renders for it.
 */
const last = new Map<string, number>();
// ticket 839: a CLI's note about a quiet turn is the CLI's own timer firing, not a sign of work: it must not restart the quiet clock it reports on.
const counts = (ev: SessionEvent): boolean => ev.type === 'delta' || ev.type === 'alive' || ev.type === 'message' || ev.type === 'permission' || ev.type === 'status' || (ev.type === 'activity' && ev.activity.kind !== 'note') || ev.type === 'message_removed';

export function noteSignals(batch: readonly SessionEvent[], at: number = Date.now()): void {
  for (const ev of batch) if (counts(ev)) last.set(ev.sessionId, at);
}
export const lastSignal = (sessionId: string): number | undefined => last.get(sessionId);
export const clearSignal = (sessionId: string): void => { last.delete(sessionId); };
