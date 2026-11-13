import { CLI_BRIDGE, UNITS } from '@idx/protocol/config';
import type { ControlErrorCode } from '@idx/protocol/config-control';

/** IDX-932: a refusal with a stable code. The bridge turns it into `{ ok: false, error, code }`; anything else thrown becomes `failed`. */
export class ControlError extends Error {
  constructor(readonly code: ControlErrorCode, message: string, readonly retryAfterMs?: number) { super(message); }
}

/** Calls per rolling window, per bucket. In memory: a restart forgets it, which is fine for a brake on runaway loops. */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();
  constructor(private readonly now: () => number, private readonly windowMs: number = UNITS.minuteMs) {}

  /** Records one call, or returns how long to wait when `max` calls already fell in the window. */
  take(bucket: string, max: number): number | null {
    const t = this.now();
    const list = (this.hits.get(bucket) ?? []).filter((x) => t - x < this.windowMs);
    if (list.length >= max) {
      this.hits.set(bucket, list);
      return Math.max(1, this.windowMs - (t - list[0]!));
    }
    list.push(t);
    this.hits.set(bucket, list);
    return null;
  }
}

/**
 * Same key, same answer: the first call's promise is kept, so a retry (or two calls racing with one key) runs the change once.
 * Failed calls are forgotten, so a retry after a refusal really retries.
 */
export class Idempotency<T> {
  private readonly seen = new Map<string, { at: number; p: Promise<T>; settled: boolean }>();
  constructor(private readonly now: () => number, private readonly ttlMs: number, private readonly max: number) {}

  run(key: string, fn: () => Promise<T>): { p: Promise<T>; replayed: boolean } {
    const t = this.now();
    for (const [k, v] of this.seen) if (t - v.at > this.ttlMs) this.seen.delete(k);
    const hit = this.seen.get(key);
    if (hit) return { p: hit.p, replayed: true };
    const p = fn();
    const slot = { at: t, p, settled: false };
    p.then(() => { slot.settled = true; }, () => { slot.settled = true; });
    this.seen.set(key, slot);
    p.catch(() => { if (this.seen.get(key)?.p === p) this.seen.delete(key); });
    // Never drop a call that is still running: a retry of that key would run the write a second time.
    while (this.seen.size > this.max) {
      let drop: string | undefined;
      for (const [k, v] of this.seen) if (v.settled) { drop = k; break; }
      if (drop === undefined) break;
      this.seen.delete(drop);
    }
    return { p, replayed: false };
  }
}

export const HIDDEN = '•••• (hidden)';

/** Every string that looks like a key or token, anywhere in the value, becomes `HIDDEN`. Keys of objects are checked too. */
export function maskSecrets<T>(v: T): T {
  const looks = (s: string): boolean => CLI_BRIDGE.secretPatterns.some((p) => p.test(s));
  const walk = (x: unknown): unknown => {
    if (typeof x === 'string') return looks(x) ? HIDDEN : x;
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, y]) => [looks(k) ? HIDDEN : k, walk(y)]));
    return x;
  };
  return walk(v) as T;
}

/** Structural equality for JSON values (settings, alert kinds). */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((x, i) => sameJson(x, (b as unknown[])[i]));
  const ka = Object.keys(a as object).filter((k) => (a as Record<string, unknown>)[k] !== undefined).sort();
  const kb = Object.keys(b as object).filter((k) => (b as Record<string, unknown>)[k] !== undefined).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && sameJson((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

export const clip = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, Math.max(0, n - 1))}…`);
