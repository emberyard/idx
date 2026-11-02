import { useEffect, useState } from 'react';
import { COST_BAR } from '#config';
import type { UsageCostBar } from '../host/rpc';
import { formatUsd } from '../lib/format';
import { useLab } from '../store/labs';
import { useClient, useIdx } from '../store/context';

/** A dollar only when the ledger has a CLI-reported figure. */
export function costLabel(usd: number | null): string {
  return usd === null ? COST_BAR.copy.notReported : formatUsd(usd);
}

/**
 * ticket 626: per-chat and per-day cost from the usage ledger, plus turn counts. Hidden while Labs ▸ Cost bar is off.
 * Never a guessed dollar: null stays "Not reported", and the tooltip names the price source.
 */
export function CostBar({ sessionId }: { sessionId: string }) {
  const projectId = useIdx((s) => s.sessions[sessionId]?.projectId);
  const on = useLab(COST_BAR.labId).allows(projectId ? { projectId } : {});
  const client = useClient();
  const [row, setRow] = useState<UsageCostBar | null>(null);
  useEffect(() => {
    if (!on) { setRow(null); return; }
    let stop = false;
    const load = (): void => {
      void client.call('usage.costBar', { sessionId }).then((r) => { if (!stop) setRow(r); }, () => { if (!stop) setRow(null); });
    };
    load();
    const t = setInterval(load, COST_BAR.tickMs);
    return () => { stop = true; clearInterval(t); };
  }, [on, client, sessionId]);
  // The same dollars live on the Usage page. This line sat above every composer ("This chat Not reported") and is gone.
  void on; void row;
  return null;
}
