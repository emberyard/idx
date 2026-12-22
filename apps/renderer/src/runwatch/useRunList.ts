import { RUN_WATCH } from '@idx/protocol/config-run-watch';
import type { RunFlag, RunList } from '@idx/protocol/run-watch';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useClient } from '../store/context';
import { useCatchUp } from '../store/resync';

/**
 * ticket 1604: the host's one "running now" list, read once and again whenever the host says it changed (`running.changed`, debounced there) and on a slow
 * timer as a backstop. Null until the host answers or when it cannot (never claims "nothing runs" from a failed read). `reload` reads now.
 */
export function useRunList(): { list: RunList | null; reload(): void } {
  const client = useClient();
  const [list, setList] = useState<RunList | null>(null);
  const live = useRef(true);
  const reload = useCallback(() => {
    void Promise.resolve().then(() => client.call('running.list', {})).then((l) => { if (live.current && l && Array.isArray(l.items)) setList(l); }, () => undefined);
  }, [client]);
  useEffect(() => {
    live.current = true;
    reload();
    const off = client.on('running.changed', () => { reload(); });
    const t = window.setInterval(reload, RUN_WATCH.uiRefreshMs * 6);
    return () => { live.current = false; off(); window.clearInterval(t); };
  }, [client, reload]);
  useCatchUp('running-list', () => reload());
  return { list, reload };
}

/** The flags of one chat's things (the chat's own process and turn, its helpers, jobs and Workers). A selector for the Work tab to use later. */
export function flagsForChat(list: RunList | null, sessionId: string): RunFlag[] {
  if (!list || !list.enabled) return [];
  return list.items.filter((i) => i.sessionId === sessionId).flatMap((i) => i.flags);
}

export function useRunFlags(sessionId: string): RunFlag[] {
  const { list } = useRunList();
  return flagsForChat(list, sessionId);
}
