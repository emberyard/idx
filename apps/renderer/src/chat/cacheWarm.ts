import { CACHE_WARM, UNITS } from '#config';
import type { Message } from '../host/rpc';

export type CacheWarm =
  | { state: 'warm'; minutes: number; ttl: '5m' | '1h'; leftMs: number }
  | { state: 'cold'; ttl: '5m' | '1h' };

/**
 * ticket 626: is this Claude chat's saved prompt (the prompt cache) still warm? From the chat's own newest usage report only:
 * - the newest turn must show the cache in play (it read or wrote cache tokens), else there is nothing to count down;
 * - the lifetime is the CLI's own split of what a turn wrote (`cacheTtl`: 5m / 1h), looked up in the newest few reports,
 *   because a turn that only read the cache carries none. With no split the lifetime is unknown and the answer is `null` (left out).
 * The clock starts at the end of that turn. the docs measure the lifetime from the start of the last request, so this is
 * "about" (the last request began a little before the turn ended), which the tooltip says.
 * Returns null whenever the data is not enough (no usage, no cache, no lifetime, a turn still running, a message sent after it).
 */
export function cacheWarm(messages: readonly Message[], now: number): CacheWarm | null {
  let last = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]!.role === 'user' && !messages[i]!.queued) return null; // a newer message is out: that turn will refresh or rewrite it
    if (messages[i]!.parts.some((p) => p.type === 'usage')) { last = i; break; }
  }
  if (last < 0) return null;
  const msg = messages[last]!;
  const usage = msg.parts.find((p) => p.type === 'usage');
  if (!usage || usage.type !== 'usage') return null;
  if ((usage.cacheReadTokens ?? 0) <= 0 && (usage.cacheWriteTokens ?? 0) <= 0) return null;
  let ttl: '5m' | '1h' | undefined;
  let seen = 0;
  for (let i = last; i >= 0 && seen < CACHE_WARM.lookback; i--) {
    const u = messages[i]!.parts.find((p) => p.type === 'usage');
    if (!u || u.type !== 'usage') continue;
    seen++;
    if (u.cacheTtl) { ttl = u.cacheTtl; break; }
  }
  if (!ttl) return null;
  // `now` can be a tick older than the message (the clock hook redraws every few seconds): never more than the full lifetime.
  const left = Math.min(CACHE_WARM.ttlMs[ttl], CACHE_WARM.ttlMs[ttl] - (now - msg.ts));
  if (left <= 0) return { state: 'cold', ttl };
  return { state: 'warm', minutes: Math.floor(left / UNITS.minuteMs), ttl, leftMs: left };
}
