import { useEffect } from 'react';
import { productName } from '../lib/productName';
import { useActions, useIdxStore } from '../store/context';

/**
 * ticket 117 live checks (`pnpm live:terminals`): a Dev build exposes this window's store and actions to CDP, as
 * `__idxObsTest` does for observability. Release builds never do (their product name has no " Dev").
 */
export function DevTestHook() {
  const store = useIdxStore();
  const actions = useActions();
  useEffect(() => {
    if (!productName().endsWith(' Dev')) return undefined;
    const w = window as { __idxTest?: unknown };
    w.__idxTest = { getState: store.getState, setState: store.setState, actions };
    return () => { delete w.__idxTest; };
  }, [store, actions]);
  return null;
}
