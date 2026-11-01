import { ACCOUNTS, UNITS } from '@idx/protocol/config';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const WINDOW_ID = /^[a-z0-9_]{1,60}$/;

/** What a reading of the SDK's usage call comes to. */
export type ParsedReport =
  | { ok: true; /** A `rate_limit_info`-shaped object (`unifiedWindows`), so the one merge rule handles it. */ info: { unifiedWindows: Record<string, { utilization?: number; resetsAt?: number }> } }
  | { ok: false; kind: 'not_available' | 'failed' };

/**
 * IDX-747 P1: the SDK's experimental `get_usage` answer (SDK 0.3.302 `SDKControlGetUsageResponse`: `rate_limits_available` and
 * `rate_limits.{five_hour,seven_day,…}.{utilization 0–100|null, resets_at ISO|null}`) turned into the `unifiedWindows` shape
 * Claude's own rate_limit_event uses. A window with a null figure stays out (unknown is not 0). Anything of another shape is `failed`.
 */
export function parseUsageReport(raw: unknown): ParsedReport {
  if (!isObj(raw) || typeof raw.rate_limits_available !== 'boolean') return { ok: false, kind: 'failed' };
  if (!raw.rate_limits_available) return { ok: false, kind: 'not_available' };
  if (!isObj(raw.rate_limits)) return { ok: false, kind: 'failed' };
  const unifiedWindows: Record<string, { utilization?: number; resetsAt?: number; left?: number; cap?: number }> = {};
  for (const [id, w] of Object.entries(raw.rate_limits)) {
    if (!WINDOW_ID.test(id) || !isObj(w)) continue;
    const u = w.utilization;
    const at = typeof w.resets_at === 'string' ? Date.parse(w.resets_at) : NaN;
    const out: { utilization?: number; resetsAt?: number; left?: number; cap?: number } = {};
    if (typeof u === 'number' && Number.isFinite(u) && u >= 0) out.utilization = u / ACCOUNTS.usage.percent;
    if (Number.isFinite(at) && at > 0) out.resetsAt = at / UNITS.secondMs;
    if (typeof w.remaining === 'number' && Number.isFinite(w.remaining)) out.left = w.remaining;
    if (typeof w.limit === 'number' && Number.isFinite(w.limit)) out.cap = w.limit;
    if (out.utilization !== undefined || out.resetsAt !== undefined || out.left !== undefined) unifiedWindows[id] = out;
  }
  if (isObj(raw.extra_usage)) {
    const used = raw.extra_usage.used_credits;
    const cap = raw.extra_usage.monthly_limit;
    if (typeof used === 'number' && typeof cap === 'number') {
      unifiedWindows.usage_credits = { left: Math.max(0, cap - used), cap };
    }
  }
  return { ok: true, info: { unifiedWindows } };
}
