import { useEffect, useState } from 'react';
import { COST_BAR } from '#config';
import type { UsageCostBar } from '../host/rpc';
import { formatTokens, formatUsd } from '../lib/format';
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
  if (!on || !row) return null;
  const chat = costLabel(row.chatUsd);
  const day = costLabel(row.dayUsd);
  const tip = `${COST_BAR.copy.estimate}. ${COST_BAR.priceSource}`;
  return (
    <span data-testid="cost-bar" role="group" aria-label={COST_BAR.copy.aria(chat, day)} title={tip} className="inline-flex max-w-full min-w-0 flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-2xs tabular-nums text-muted-foreground">
      <span data-testid="cost-chat"><span className="sr-only">{COST_BAR.copy.chat} </span>{COST_BAR.copy.chat} {chat}{row.chatUsd !== null ? <span className="ml-1">{COST_BAR.copy.estimate}</span> : null}</span>
      <span data-testid="cost-today">{COST_BAR.copy.today} {day}</span>
      <span data-testid="cost-turns">{COST_BAR.copy.turns} {row.chatTurns}{row.chatTokens !== null ? ` · ${formatTokens(row.chatTokens)}` : ''}{row.chatUnpriced > 0 ? ` · ${COST_BAR.copy.unpriced(row.chatUnpriced)}` : ''}</span>
    </span>
  );
}
