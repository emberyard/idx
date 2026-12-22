import { ORCHESTRATION } from '@idx/protocol/config-orchestration';
import { useCallback, useEffect, useState } from 'react';
import type { OrchBoard } from '../host/rpc';
import { useClient } from '../store/context';
import { useLab } from '../store/labs';
import { useResync } from '../store/resync';

/** ticket 729: Labs ▸ Orchestration is on (or limited) for this window. Unknown until the host answers = off. */
export function useOrchestrationOn(): boolean {
  return useLab(ORCHESTRATION.labId).allows({ count: 0 });
}

/**
 * ticket 729: one main chat's board. Read from the host on open, again whenever it says this chat's children changed, and every
 * `boardRefreshMs` (a child turning Stuck is only a passing of time). Read-only; nothing here starts a child.
 */
export function useOrchBoard(mainId: string | null, enabled: boolean): { board: OrchBoard | null; error: string | null; refresh: () => void } {
  const client = useClient();
  const [board, setBoard] = useState<OrchBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((n) => n + 1), []);
  const sync = useResync('orchestration-board');
  useEffect(() => {
    if (!mainId || !enabled) { setBoard(null); return; }
    let live = true;
    client.call('orchestration.board', { mainId }).then(
      (b) => { if (live) { setBoard(b); setError(null); } },
      (e: unknown) => { if (live) setError(e instanceof Error ? e.message : String(e)); },
    );
    return () => { live = false; };
  }, [client, mainId, enabled, tick, sync]);
  useEffect(() => {
    if (!mainId || !enabled) return undefined;
    const off = client.on('orchestration.changed', (e) => { if (e.mainId === mainId) refresh(); });
    const timer = window.setInterval(refresh, ORCHESTRATION.boardRefreshMs);
    return () => { off(); window.clearInterval(timer); };
  }, [client, mainId, enabled, refresh]);
  return { board, error, refresh };
}
