import type { RateLimitSnapshot, RateLimitWindow, TokenUsageBreakdown } from './codex-types.js'

/** The `rate_limit_info` shape the host's account meter merges (`unifiedWindows`: utilization 0..1, resetsAt in Unix seconds). */
export interface CodexUsageInfo { unifiedWindows: Record<string, { utilization: number; resetsAt?: number }> }

const windowOf = (w: RateLimitWindow | null): { utilization: number; resetsAt?: number } | undefined =>
  w === null ? undefined : { utilization: Math.min(1, Math.max(0, w.usedPercent / 100)), ...(w.resetsAt !== null ? { resetsAt: w.resetsAt } : {}) }

/**
 * `account/rateLimits/read` and `account/rateLimits/updated` -> windows. `usedPercent` is 0..100 and `resetsAt` Unix seconds
 * (RateLimitWindow.ts). A window Codex did not report is left out: unknown is never 0 %. Nothing reported = undefined.
 */
export function usageInfoOf(snap: RateLimitSnapshot): CodexUsageInfo | undefined {
  const unifiedWindows: CodexUsageInfo['unifiedWindows'] = {}
  const primary = windowOf(snap.primary)
  const secondary = windowOf(snap.secondary)
  if (primary) unifiedWindows.primary = primary
  if (secondary) unifiedWindows.secondary = secondary
  return Object.keys(unifiedWindows).length > 0 ? { unifiedWindows } : undefined
}

/** The part of a sparse rolling update that carries a window overwrites the last known one; a window the update leaves out keeps its last value. */
export function mergeUsage(last: CodexUsageInfo | undefined, next: CodexUsageInfo | undefined): CodexUsageInfo | undefined {
  if (next === undefined) return last
  return { unifiedWindows: { ...(last?.unifiedWindows ?? {}), ...next.unifiedWindows } }
}

/** True when a snapshot says the plan limit is reached (a window at 100 %, or the server's own reached type). */
export function limitReached(snap: RateLimitSnapshot): boolean {
  return snap.rateLimitReachedType !== null || [snap.primary, snap.secondary].some((w) => w !== null && w.usedPercent >= 100)
}
/** Earliest reset (Unix seconds) among windows at 100 %, for the limit card; undefined when none says. */
export function limitResetsAt(snap: RateLimitSnapshot): number | undefined {
  const times = [snap.primary, snap.secondary].flatMap((w) => (w !== null && w.usedPercent >= 100 && w.resetsAt !== null ? [w.resetsAt] : []))
  return times.length > 0 ? Math.min(...times) : undefined
}

export interface TurnTokens { inputTokens: number; outputTokens: number; cacheReadTokens: number; reasoningTokens: number }
/** Tokens a turn used = the thread's running total now minus the total when the turn began. Negative (a reset) = unknown. */
export function tokensBetween(now: TokenUsageBreakdown, before: TokenUsageBreakdown): TurnTokens | undefined {
  const d = { inputTokens: now.inputTokens - before.inputTokens, outputTokens: now.outputTokens - before.outputTokens, cacheReadTokens: now.cachedInputTokens - before.cachedInputTokens, reasoningTokens: now.reasoningOutputTokens - before.reasoningOutputTokens }
  return Object.values(d).some((n) => n < 0) ? undefined : d
}
export const ZERO_USAGE: TokenUsageBreakdown = { totalTokens: 0, inputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0 }
