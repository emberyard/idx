import { useEffect } from 'react';
import { useBgAgentsView } from '../bgagents/state';
import { productName } from '../lib/productName';
import { useActions, useIdxStore } from '../store/context';
import { setTileDisplay, tileActions, useTilesStore } from '../store/tiles';
import { acceptTileDelta, resetTileStreamStats, tileStreamStats } from '../store/tileStream';
import { windowEchoTrail } from '../store/adoptEcho';
import { useTerminalRegistry } from '../terminal';
import { useAccountMeta } from '../accounts/meta';
import { usePrefs } from '../theme/prefs';
import { useLearn } from '../keys/learnStore';
import { hostClient } from '../host/hostSession';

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
    w.__idxTest = {
      getState: store.getState, setState: store.setState, subscribe: store.subscribe, actions, prefs: usePrefs, accountMeta: useAccountMeta,
      bgAgents: { open: (id: string) => useBgAgentsView.getState().open(id) },
      learn: useLearn,
      /** ticket 1350 live:states: the window's host client, so a check can hold or fail chosen calls (a list loading, a list that failed). */
      host: hostClient,
      windowEcho: () => windowEchoTrail.slice(),
      setTileDisplay,
      tileActions,
      tileStream: {
        reset: resetTileStreamStats,
        stats: () => ({ dropped: tileStreamStats.dropped, kept: tileStreamStats.kept }),
        offer: (sessionId: string) => {
          const s = store.getState();
          return acceptTileDelta(
            { type: 'delta', sessionId, messageId: 'm', kind: 'text', text: 'x' },
            s.view, useTilesStore.getState().layout, s.sessions[sessionId]?.projectId ?? null,
          );
        },
      },
    };
    w.__idxTerm = { inspect: (id: string) => terminals.inspect(id), fit: (id: string) => terminals.fitAndSync(id), redraw: (id: string) => terminals.redraw(id), redrawVisible: () => terminals.redrawVisible() };
    return () => { delete w.__idxTest; delete w.__idxTerm; };
  }, [store, actions, terminals]);
  return null;
}
