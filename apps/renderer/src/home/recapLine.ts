import { useEffect, useReducer } from 'react';
import { recapView } from '../chat/recap';
import { useClient } from '../store/context';

/**
 * ticket 727 Pick up where you left: the ticket 705 recap's last (else first) ask of a chat, quoted, for one line under its row. Read-only host
 * call (`session.recap`), once per chat per change (`at` = its last event); kept per run so reopening Today does not ask again.
 * undefined = still reading; null = nothing said yet (or the host could not answer).
 */
const cache = new Map<string, { at: number; line: string | null }>();

export function useRecapLine(sessionId: string, at: number): string | null | undefined {
  const client = useClient();
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const hit = cache.get(sessionId);
  const fresh = hit?.at === at;
  useEffect(() => {
    if (fresh) return undefined;
    let live = true;
    void client.call('session.recap', { id: sessionId }).then(
      (r) => { const v = recapView(r); cache.set(sessionId, { at, line: v.lastAsked ?? v.started }); },
      () => { cache.set(sessionId, { at, line: null }); },
    ).finally(() => { if (live) bump(); });
    return () => { live = false; };
  }, [client, sessionId, at, fresh]);
  return hit ? hit.line : undefined;
}

/** Tests only. */
export const resetRecapLines = (): void => cache.clear();
