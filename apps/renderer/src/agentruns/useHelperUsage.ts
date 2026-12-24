import { useEffect, useMemo, useState } from 'react';
import { ORCHESTRATION } from '@idx/protocol/config-orchestration';
import type { UsageHelperRow } from '@idx/protocol/observability';
import { useClient } from '../store/context';
import { isActive, type RosterEntry } from './roster';

/** The roster with each helper's model, tokens in and out and estimated cost, as the host recorded them. Read again while a helper works. */
export function useHelperUsage(chatId: string, entries: RosterEntry[]): RosterEntry[] {
  const client = useClient();
  const [rows, setRows] = useState<readonly UsageHelperRow[]>([]);
  const runs = entries.filter((e) => e.run);
  const running = runs.some((e) => isActive(e.state));
  const changed = runs.map((e) => `${e.key}:${e.state}`).join(',');
  useEffect(() => {
    if (!changed) return undefined;
    let live = true;
    const read = (): void => { void client.call('usage.helpers', { chatId }).then((r) => { if (live && Array.isArray(r)) setRows(r); }, () => undefined); };
    read();
    const timer = running ? window.setInterval(read, ORCHESTRATION.boardRefreshMs) : undefined;
    return () => { live = false; window.clearInterval(timer); };
  }, [client, chatId, changed, running]);
  return useMemo(() => entries.map((e) => {
    const u = e.run ? rows.find((r) => r.helperId === e.key) : undefined;
    if (!u) return e;
    return {
      ...e, model: u.model ?? e.model,
      ...(u.tokensIn !== null || u.tokensOut !== null ? { tokensIn: u.tokensIn, tokensOut: u.tokensOut, tokensTotal: null } : {}),
      ...(u.estUsd !== null ? { estUsd: u.estUsd } : {}),
    };
  }), [entries, rows]);
}
