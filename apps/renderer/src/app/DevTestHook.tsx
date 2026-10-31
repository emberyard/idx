import { useEffect } from 'react';
import { useBgAgentsView } from '../bgagents/state';
import { productName } from '../lib/productName';
import { useActions, useIdxStore } from '../store/context';
import { useTerminalRegistry } from '../terminal';
import { usePrefs } from '../theme/prefs';

/**
 * ticket 117 live checks (`pnpm live:terminals`): a Dev build exposes this window's store and actions to CDP, as
 * `__idxObsTest` does for observability. Release builds never do (their product name has no " Dev").
 */
export function DevTestHook() {
  const store = useIdxStore();
  const actions = useActions();
  const terminals = useTerminalRegistry();
  useEffect(() => {
    if (!productName().endsWith(' Dev')) return undefined;
    const w = window as { __idxTest?: unknown; __idxTerm?: unknown };
    w.__idxTest = { getState: store.getState, setState: store.setState, actions, prefs: usePrefs, bgAgents: { open: (id: string) => useBgAgentsView.getState().open(id) } };
    w.__idxTerm = { inspect: (id: string) => terminals.inspect(id), fit: (id: string) => terminals.fitAndSync(id), redraw: (id: string) => terminals.redraw(id), redrawVisible: () => terminals.redrawVisible() };
    return () => { delete w.__idxTest; delete w.__idxTerm; };
  }, [store, actions, terminals]);
  return null;
}
