import type { Message, Part } from '../host/rpc';
import { formatDuration, formatTokens, formatUsd } from '../lib/format';

export type Usage = Extract<Part, { type: 'usage' }>;

/**
 * Gemini parity: the CLI gave a cost estimate. Gemini reports none (both costs 0): its usage omits "≈ $…" rather than
 * showing a misleading "≈ $0.00".
 */
export const hasCost = (u: Pick<Usage, 'costUsd' | 'totalCostUsd'>): boolean => u.costUsd !== 0 || u.totalCostUsd !== 0;

/**
 * "7k in · 300 out · 43s · ≈ $0.05" for a turn (the cost is the CLI's API-equivalent estimate; omitted when none).
 * ticket 155: `modelLabel` (the turn's model, by name) leads the line: "Opus · 7k in · …".
 */
export function usageLine(u: Usage, opts: { modelLabel?: string | undefined } = {}): string {
  const base = `${formatTokens(u.inputTokens)} in · ${formatTokens(u.outputTokens)} out · ${formatDuration(u.durationMs)}`;
  const line = hasCost(u) ? `${base} · ≈ ${formatUsd(u.costUsd)}` : base;
  return opts.modelLabel ? `${opts.modelLabel} · ${line}` : line;
}

/** The newest turn's usage: its running totals are the session's (the CLI reports them cumulatively). */
export function latestUsage(messages: readonly Message[]): Usage | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const u = messages[i]?.parts.find((p): p is Usage => p.type === 'usage');
    if (u) return u;
  }
  return null;
}
