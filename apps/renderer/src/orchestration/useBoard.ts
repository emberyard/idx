import { errorMessage } from '../lib/useAsync';
import { ORCHESTRATION } from '@idx/protocol/config-orchestration';
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { OrchBoard } from '../host/rpc';
import { useClient } from '../store/context';
import { useLab } from '../store/labs';
import { useResync } from '../store/resync';

/** ticket 729: Labs ▸ Orchestration is on (or limited) for this window. Unknown until the host answers = off. */
export function useOrchestrationOn(): boolean {
  return useLab(ORCHESTRATION.labId).allows({ count: 0 });
}

interface Snapshot { board: OrchBoard | null; error: string | null }
const EMPTY: Snapshot = { board: null, error: null };

interface Shared { snap: Snapshot; load: () => void; subscribe: (cb: () => void) => () => void }
const shared = new WeakMap<object, Map<string, Shared>>();

/**
 * One board per chat for the whole window: many parts of it show the same workers, and each used to ask the host on its own timer. The first
 * reader starts the read, the timer and the event; the last one to leave stops them.
 */
function sharedBoard(client: ReturnType<typeof useClient>, mainId: string): Shared {
  const boards = shared.get(client) ?? new Map<string, Shared>();
  shared.set(client, boards);
  const held = boards.get(mainId);
  if (held) return held;
  const subs = new Set<() => void>();
  let stop: (() => void) | null = null;
  let loading = false;
  let again = false;
  const made: Shared = {
    snap: EMPTY,
    load: () => {
      if (loading) { again = true; return; }
      loading = true;
      const done = (next: Snapshot): void => {
        made.snap = next;
        loading = false;
        for (const cb of subs) cb();
        if (again) { again = false; made.load(); }
      };
      client.call('orchestration.board', { mainId }).then(
        (board) => done({ board, error: null }),
        (e: unknown) => done({ board: made.snap.board, error: errorMessage(e) }),
      );
    },
    subscribe: (cb) => {
      subs.add(cb);
      if (!stop) {
        boards.set(mainId, made);
        const off = client.on('orchestration.changed', (e) => { if (e.mainId === mainId) made.load(); });
        const timer = window.setInterval(made.load, ORCHESTRATION.boardRefreshMs);
        stop = () => { off(); window.clearInterval(timer); };
        made.load();
      }
      return () => {
        subs.delete(cb);
        if (subs.size > 0) return;
        stop?.();
        stop = null;
        boards.delete(mainId);
      };
    },
  };
  boards.set(mainId, made);
  return made;
}

/**
 * ticket 729: one main chat's board. Read from the host on open, again whenever it says this chat's children changed, and every
 * `boardRefreshMs` (a child turning Stuck is only a passing of time). Read-only; nothing here starts a child.
 */
export function useOrchBoard(mainId: string | null, enabled: boolean): { board: OrchBoard | null; error: string | null; refresh: () => void } {
  const client = useClient();
  const store = useMemo(() => (mainId && enabled ? sharedBoard(client, mainId) : null), [client, mainId, enabled]);
  const subscribe = useCallback((cb: () => void) => store?.subscribe(cb) ?? (() => undefined), [store]);
  const snap = useSyncExternalStore(subscribe, () => store?.snap ?? EMPTY);
  const refresh = useCallback(() => store?.load(), [store]);
  const sync = useResync('orchestration-board');
  const synced = useRef(sync);
  useEffect(() => {
    if (synced.current === sync) return;
    synced.current = sync;
    store?.load();
  }, [sync, store]);
  return { board: snap.board, error: snap.error, refresh };
}
