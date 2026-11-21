import { ACCOUNTS, MODEL_WINDOW_PREFIX, UNITS, USAGE_READERS } from '@idx/protocol/config';

const { maxModelWindows: MAX_MODEL_WINDOWS, modelSlugMaxChars } = USAGE_READERS.claude;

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
  const rateLimits = raw.rate_limits;
  for (const [id, w] of Object.entries(rateLimits)) {
    if (!WINDOW_ID.test(id) || !isObj(w) || id === 'extra_usage') continue;
    const u = w.utilization;
    const at = typeof w.resets_at === 'string' ? Date.parse(w.resets_at) : NaN;
    const out: { utilization?: number; resetsAt?: number; left?: number; cap?: number } = {};
    if (typeof u === 'number' && Number.isFinite(u) && u >= 0) out.utilization = u / ACCOUNTS.usage.percent;
    if (Number.isFinite(at) && at > 0) out.resetsAt = at / UNITS.secondMs;
    if (typeof w.remaining === 'number' && Number.isFinite(w.remaining)) out.left = w.remaining;
    if (typeof w.limit === 'number' && Number.isFinite(w.limit)) out.cap = w.limit;
    if (out.utilization !== undefined || out.resetsAt !== undefined || out.left !== undefined) unifiedWindows[id] = out;
  }
  // IDX-1267: each model's own weekly window. Claude 2.x answers `rate_limits.model_scoped: [{ display_name, utilization 0–100, resets_at }]`
  // (verified on this Mac, 21 Nov 2026: one entry, "Fable", while `seven_day_opus` / `seven_day_sonnet` were null). Opus and Sonnet keep their
  // fixed ids; any other model becomes `seven_day_model_<slug>`. A fixed id the answer already filled is not overwritten.
  const scoped = Array.isArray(rateLimits.model_scoped) ? rateLimits.model_scoped : [];
  for (const m of scoped.slice(0, MAX_MODEL_WINDOWS)) {
    if (!isObj(m) || typeof m.display_name !== 'string') continue;
    const slug = m.display_name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, modelSlugMaxChars);
    if (!slug) continue;
    const id = slug === 'opus' || slug === 'sonnet' ? `seven_day_${slug}` : `${MODEL_WINDOW_PREFIX}${slug}`;
    if (unifiedWindows[id]) continue;
    const u = m.utilization;
    const at = typeof m.resets_at === 'string' ? Date.parse(m.resets_at) : NaN;
    const out: { utilization?: number; resetsAt?: number } = {};
    if (typeof u === 'number' && Number.isFinite(u) && u >= 0) out.utilization = u / ACCOUNTS.usage.percent;
    if (Number.isFinite(at) && at > 0) out.resetsAt = at / UNITS.secondMs;
    if (out.utilization !== undefined) unifiedWindows[id] = out;
  }
  // Extra usage: inside `rate_limits` in Claude 2.x (`is_enabled`, `monthly_limit`, `used_credits`); at the top level in older answers.
  // Off (the account turned it off) is no row at all: nothing to show.
  const extra = isObj(rateLimits.extra_usage) ? rateLimits.extra_usage : isObj(raw.extra_usage) ? raw.extra_usage : undefined;
  if (extra && extra.is_enabled !== false) {
    const used = extra.used_credits;
    const cap = extra.monthly_limit;
    if (typeof used === 'number' && typeof cap === 'number' && cap > 0) {
      unifiedWindows.usage_credits = { left: Math.max(0, cap - used), cap };
    }
  }
  return { ok: true, info: { unifiedWindows } };
}
