import { OBSERVER, type ObserverRuleId } from '#config';

/** What the person said to expect of one chat. The clock starts at `at`; `baseUsd` is the chat's cost then (null = the CLI reports none). */
export interface Expectation { at: number; minutes?: number; usd?: number; baseUsd: number | null }

const isRule = (id: string): id is ObserverRuleId => Object.hasOwn(OBSERVER.rules, id);
const pos = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Stored values are untrusted: keep known rule ids only. */
export const parseObserverOff = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && isRule(x)))] : []);

/** Thresholds in range only; anything else is dropped (the default applies). */
export function parseObserverLimits(v: unknown): Record<string, number> {
  if (!isRecord(v)) return {};
  const out: Record<string, number> = {};
  for (const [id, n] of Object.entries(v)) {
    if (!isRule(id) || OBSERVER.rules[id].limits.max === 0) continue;
    const { min, max } = OBSERVER.rules[id].limits;
    if (typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max && n !== OBSERVER.rules[id].defaultValue) out[id] = n;
  }
  return out;
}

/** Snoozes still in the future, newest `OBSERVER.snoozeMax`. */
export function pruneSnoozes(v: unknown, now: number): Record<string, number> {
  if (!isRecord(v)) return {};
  const live = Object.entries(v).flatMap(([k, until]) => { const u = pos(until); return u !== undefined && u > now ? [[k, u] as const] : []; });
  return Object.fromEntries(live.sort((a, b) => b[1] - a[1]).slice(0, OBSERVER.snoozeMax));
}

export function parseExpectations(v: unknown): Record<string, Expectation> {
  if (!isRecord(v)) return {};
  const rows = Object.entries(v).flatMap(([k, x]) => {
    if (!isRecord(x)) return [];
    const at = pos(x.at); const minutes = pos(x.minutes); const usd = pos(x.usd);
    if (at === undefined || (minutes === undefined && usd === undefined)) return [];
    const baseUsd = typeof x.baseUsd === 'number' && Number.isFinite(x.baseUsd) && x.baseUsd >= 0 ? x.baseUsd : null;
    return [[k, { at, ...(minutes !== undefined ? { minutes } : {}), ...(usd !== undefined ? { usd } : {}), baseUsd } satisfies Expectation] as const];
  });
  return Object.fromEntries(rows.sort((a, b) => b[1].at - a[1].at).slice(0, OBSERVER.expect.max));
}
