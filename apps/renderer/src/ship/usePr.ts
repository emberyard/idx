import { SHIP_UI } from '@idx/protocol/config-review';
import type { PrCheck, PrInfo } from '@idx/protocol/schemas';
import { useEffect, useSyncExternalStore } from 'react';
import type { HostClient } from '../host/rpc';
import { useClient, useIdx } from '../store/context';
import { useCatchUp } from '../store/resync';

/**
 * ticket 1166 (lane E): a chat's pull request and its checks, read from the host's `pr` event (the host polls `gh`; the renderer never does).
 * A surface that opens a chat asks once (`pr.checks`, then `pr.status` for a PR the host has not polled yet); after that only the event moves
 * it. Sidebar and Inbox rows pass `ask: false`: they show what the event or another surface brought, and call nothing. One store per host
 * connection, so two windows or two tests never share a stale answer.
 */
export interface PrState { pr: PrInfo | null; checks: readonly PrCheck[]; loaded: boolean }
const NONE: PrState = { pr: null, checks: [], loaded: false };
/** A second surface of the same chat opening inside this window does not ask again. */
const ASK_AGAIN_MS = SHIP_UI.askAgainMs;

interface Store { cache: Readonly<Record<string, PrState>>; subs: Set<() => void>; askedAt: Map<string, number> }
const stores = new WeakMap<HostClient, Store>();

function storeOf(client: HostClient): Store {
  let s = stores.get(client);
  if (!s) {
    const created: Store = { cache: {}, subs: new Set(), askedAt: new Map() };
    s = created;
    stores.set(client, created);
    client.on('pr', (e) => put(client, e.sessionId, { pr: e.pr, checks: e.checks, loaded: true }));
  }
  return s;
}

function put(client: HostClient, sessionId: string, v: PrState): void {
  const s = storeOf(client);
  s.cache = { ...s.cache, [sessionId]: v };
  s.subs.forEach((f) => f());
}

/** A surface that asks does so again when the chat's turn ends (the agent may have pushed or opened a pull request). */
export function usePr(sessionId: string | null, opts: { ask?: boolean } = {}): PrState {
  const client = useClient();
  const working = useIdx((s) => (sessionId ? s.sessions[sessionId]?.status === 'working' : false));
  const ask = opts.ask !== false;
  const store = storeOf(client);
  useCatchUp('pull-request', async () => {
    if (!sessionId || !ask) return;
    store.askedAt.set(sessionId, Date.now());
    const r = await client.call('pr.checks', { sessionId });
    if (r) { put(client, sessionId, { pr: r.pr, checks: r.checks, loaded: true }); return; }
    put(client, sessionId, { pr: await client.call('pr.status', { sessionId }), checks: [], loaded: true });
  });
  useEffect(() => {
    if (!sessionId || !ask) return;
    const last = store.askedAt.get(sessionId);
    if (last !== undefined && Date.now() - last < ASK_AGAIN_MS) return;
    store.askedAt.set(sessionId, Date.now());
    client.call('pr.checks', { sessionId }).then(async (r) => {
      if (r) { put(client, sessionId, { pr: r.pr, checks: r.checks, loaded: true }); return; }
      const st = await client.call('pr.status', { sessionId }).catch(() => null);
      // An event that arrived meanwhile is newer than this read.
      if (store.cache[sessionId]?.loaded !== true) put(client, sessionId, { pr: st, checks: [], loaded: true });
    }, () => { if (store.cache[sessionId]?.loaded !== true) put(client, sessionId, { pr: null, checks: [], loaded: true }); });
  }, [client, store, sessionId, ask, working]);
  return useSyncExternalStore(
    (cb) => { store.subs.add(cb); return () => { store.subs.delete(cb); }; },
    () => (sessionId ? store.cache[sessionId] ?? NONE : NONE),
    () => NONE,
  );
}

/** The PR the owner just opened here, before the host's next event says the same. */
export function setPr(client: HostClient, sessionId: string, pr: PrInfo | null, checks: readonly PrCheck[] = []): void { put(client, sessionId, { pr, checks, loaded: true }); }
