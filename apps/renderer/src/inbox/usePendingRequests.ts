import { HOME_PAGE } from '@idx/protocol/config-home';
import { useEffect, useRef, useState } from 'react';
import { useClient, useIdxStore } from '../store/context';
import type { NeedsYouEntry } from '../store/attention';
import { useResync } from '../store/resync';

/**
 * ticket 1163: a waiting chat whose request is not in the store yet (this window never opened the chat) would show a row with nothing to
 * answer. For each such chat ask the host for its newest page of ONE message (`session.messages`, limit 1) and merge only
 * `pendingPermissions` into `state.permissions`; messages are never touched, so this cannot disturb a transcript. At most
 * `HOME_PAGE.requestFetchMax` asks are in flight. Returns the chats already asked, so an empty answer reads as a terminal prompt
 * and not as "still loading".
 */
export function usePendingRequests(list: readonly NeedsYouEntry[]): ReadonlySet<string> {
  const client = useClient();
  const store = useIdxStore();
  const asked = useRef(new Set<string>());
  const inFlight = useRef(0);
  const [fetched, setFetched] = useState<ReadonlySet<string>>(new Set());
  // After a reconnect every card is worth asking for again.
  const sync = useResync('home-requests');
  const synced = useRef(sync);
  if (synced.current !== sync) { synced.current = sync; asked.current.clear(); }
  const missing = list.filter((e) => e.waiting.requests.length === 0 && e.waiting.attention !== undefined && e.reason !== 'error' && !asked.current.has(e.sessionId)).map((e) => e.sessionId);
  const key = missing.join(',');
  useEffect(() => {
    const pump = (): void => {
      for (const id of missing) {
        if (inFlight.current >= HOME_PAGE.requestFetchMax) return;
        if (asked.current.has(id)) continue;
        asked.current.add(id);
        inFlight.current += 1;
        client.call('session.messages', { sessionId: id, limit: 1 })
          .then((r) => {
            const pending = r.pendingPermissions.filter((p) => !p.resolvedAs);
            if (pending.length > 0) store.setState((s) => ({ permissions: { ...s.permissions, [id]: pending } }));
          })
          .catch(() => undefined)
          .finally(() => {
            inFlight.current -= 1;
            setFetched((prev) => new Set(prev).add(id));
            pump();
          });
      }
    };
    pump();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, client, store]);
  return fetched;
}
