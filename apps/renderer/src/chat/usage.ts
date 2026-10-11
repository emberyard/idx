import type { Message, Part } from '../host/rpc';
import { formatDuration, formatTokens, formatUsd } from '../lib/format';

export type Usage = Extract<Part, { type: 'usage' }>;

/** "7k in · 300 out · 43s · ≈ $0.05" for a turn (the cost is the CLI's API-equivalent estimate). */
export function usageLine(u: Usage): string {
  return `${formatTokens(u.inputTokens)} in · ${formatTokens(u.outputTokens)} out · ${formatDuration(u.durationMs)} · ≈ ${formatUsd(u.costUsd)}`;
}

/** The newest turn's usage: its running totals are the session's (the CLI reports them cumulatively). */
export function latestUsage(messages: readonly Message[]): Usage | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const u = messages[i]?.parts.find((p): p is Usage => p.type === 'usage');
    if (u) return u;
  }
  return null;
}
