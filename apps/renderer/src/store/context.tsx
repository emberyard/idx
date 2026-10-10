import { createContext, type ReactNode, useContext, useEffect, useMemo } from 'react';
import { useStore } from 'zustand';
import type { HostClient } from '../host/rpc';
import { type Actions, createActions } from './actions';
import type { IdxState, IdxStore } from './store';

interface Ctx { store: IdxStore; client: HostClient; actions: Actions }
const IdxContext = createContext<Ctx | null>(null);

export function IdxProvider({ store, client, children }: { store: IdxStore; client: HostClient; children: ReactNode }) {
  const actions = useMemo(() => createActions(client, store), [client, store]);
  useEffect(() => () => actions.dispose(), [actions]);
  const value = useMemo(() => ({ store, client, actions }), [store, client, actions]);
  return <IdxContext.Provider value={value}>{children}</IdxContext.Provider>;
}
function useCtx(): Ctx {
  const c = useContext(IdxContext);
  if (!c) throw new Error('IdxProvider missing');
  return c;
}
export const useIdx = <T,>(selector: (s: IdxState) => T): T => useStore(useCtx().store, selector);
export const useActions = (): Actions => useCtx().actions;
export const useClient = (): HostClient => useCtx().client;
export const useIdxStore = (): IdxStore => useCtx().store;
