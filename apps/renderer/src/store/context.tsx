import { createContext, type ReactNode, useContext, useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from 'react';
import { useStore } from 'zustand';
import type { HostClient } from '../host/rpc';
import { useToastSession } from '../ui/toastSession';
import { type Actions, createActions } from './actions';
import { noteReading, readingStore } from './reading';
import { selectActiveSessionId } from './selectors';
import type { IdxState, IdxStore } from './store';

interface Ctx { store: IdxStore; client: HostClient; actions: Actions }
const IdxContext = createContext<Ctx | null>(null);

export function IdxProvider({ store, client, children }: { store: IdxStore; client: HostClient; children: ReactNode }) {
  const actions = useMemo(() => createActions(client, store), [client, store]);
  const activeId = useStore(store, selectActiveSessionId);
  useLayoutEffect(() => {
    useToastSession.setState({ present: true, id: activeId });
    return () => useToastSession.setState({ present: false, id: null });
  }, [activeId]);
  useEffect(() => () => actions.dispose(), [actions]);
  const value = useMemo(() => ({ store, client, actions }), [store, client, actions]);
  return <IdxContext.Provider value={value}>{children}</IdxContext.Provider>;
}
/** ticket 2035: a chat read beside the Inbox list (store/reading.ts): everything under it takes that chat for the one in front. */
export function ReadingProvider({ projectId, sessionId, children }: { projectId: string; sessionId: string; children: ReactNode }) {
  const { store, client, actions } = useCtx();
  const value = useMemo(() => { const r = { projectId, sessionId }; return { store: readingStore(store, r), client, actions: actions.reading(r) }; }, [store, client, actions, projectId, sessionId]);
  useLayoutEffect(() => noteReading(store, { projectId, sessionId }), [store, projectId, sessionId]);
  return <IdxContext.Provider value={value}>{children}</IdxContext.Provider>;
}
function useCtx(): Ctx {
  const c = useContext(IdxContext);
  if (!c) throw new Error('IdxProvider missing');
  return c;
}
export const useIdx = <T,>(selector: (s: IdxState) => T): T => useStore(useCtx().store, selector);
export const useActions = (): Actions => useCtx().actions;
/** A row rendered on its own (no IdxProvider) has no actions. Same idea as useIdxOr. */
export function useActionsOr(): Actions | null {
  return useContext(IdxContext)?.actions ?? null;
}
export const useClient = (): HostClient => useCtx().client;
/** ticket 1497: the host client, or null outside an IdxProvider (same idea as useActionsOr). */
export function useClientOr(): HostClient | null {
  return useContext(IdxContext)?.client ?? null;
}
export const useIdxStore = (): IdxStore => useCtx().store;
export function useIdxStoreOr(): IdxStore | null {
  return useContext(IdxContext)?.store ?? null;
}
const noSubscribe = (): (() => void) => () => undefined;
/** ticket 155: a store read that yields `fallback` outside an IdxProvider (leaf rows rendered on their own). */
export function useIdxOr<T>(selector: (s: IdxState) => T, fallback: T): T {
  const store = useContext(IdxContext)?.store;
  return useSyncExternalStore(store ? store.subscribe : noSubscribe, () => (store ? selector(store.getState()) : fallback));
}
