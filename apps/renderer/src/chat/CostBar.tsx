import { COST_BAR } from '#config';
import { formatUsd } from '../lib/format';

/** A dollar only when the ledger has a CLI-reported figure. */
export function costLabel(usd: number | null): string {
  return usd === null ? COST_BAR.copy.notReported : formatUsd(usd);
}

/**
 * ticket 626: per-chat and per-day cost from the usage ledger, plus turn counts. Hidden while Labs ▸ Cost bar is off.
 * Never a guessed dollar: null stays "Not reported", and the tooltip names the price source.
 */
export function CostBar({ sessionId }: { sessionId: string }) {
  // The same dollars live on the Usage page. This line sat above every composer and is gone.
  // It used to poll usage.costBar on a timer and throw the answer away.
  void sessionId;
  return null;
}
