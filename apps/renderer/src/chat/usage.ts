import type { Message, Part } from '../host/rpc';
import { formatDuration, formatTokens, formatUsd } from '../lib/format';
import { useIdx } from '../store/context';

export type Usage = Extract<Part, { type: 'usage' }>;

/**
 * Gemini parity: the CLI gave a cost estimate. Gemini reports none (both costs 0): its usage omits "≈ $…" rather than
 * showing a misleading "≈ $0.00".
 */
export const hasCost = (u: Pick<Usage, 'costUsd' | 'totalCostUsd'>): boolean => u.costUsd !== 0 || u.totalCostUsd !== 0;

/**
 * "Opus · 7k in · 300 out · 43s · ≈ $0.05" for a turn. ticket 155: `modelLabel` (the turn's model, by name) leads the
 * line. ticket 147: the "≈ $" (the CLI's API-equivalent estimate) only for a metered account (API key, Bedrock, Vertex,
 * gateway): on a subscription the turn is included in the plan and a dollar figure would read like a bill.
 */
export function usageLine(u: Usage, opts: { metered?: boolean | undefined; modelLabel?: string | undefined } = {}): string {
  const base = `${formatTokens(u.inputTokens)} in · ${formatTokens(u.outputTokens)} out · ${formatDuration(u.durationMs)}`;
  const line = opts.metered === true && hasCost(u) ? `${base} · ≈ ${formatUsd(u.costUsd)}` : base;
  return opts.modelLabel ? `${opts.modelLabel} · ${line}` : line;
}

/** ticket 147: the chat's account is billed per token (ACCOUNT_KIND_INFO / the host's metered check). Unknown = not. */
export function useMetered(sessionId: string | null | undefined): boolean {
  return useIdx((s) => {
    const profileId = sessionId ? s.sessions[sessionId]?.profileId : undefined;
    return profileId !== undefined && s.profiles.some((p) => p.id === profileId && p.metered === true);
  });
}

/** The newest turn's usage: its running totals are the session's (the CLI reports them cumulatively). */
export function latestUsage(messages: readonly Message[]): Usage | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const u = messages[i]?.parts.find((p): p is Usage => p.type === 'usage');
    if (u) return u;
  }
  return null;
}
