import { DAY_MS, USAGE_ACTIVITY } from '#config';
import type { ActivityViewId } from '@idx/protocol/config';
import type { ActivityGroupBy, ActivityQuery, ActivityRow, ActivityTotals } from '@idx/protocol/observability';

const A = USAGE_ACTIVITY;
const C = A.copy;

export type ActivityRangeId = (typeof A.ranges)[number]['id'];

/** Everything the filter bar holds. Plain values so it can be stored and compared. */
export interface ActivityFilters {
  view: ActivityViewId;
  range: ActivityRangeId;
  /** Local days (YYYY-MM-DD) for the custom range. */
  from: string;
  to: string;
  cli: string[];
  project: string;
  model: string;
  status: string;
  billing: '' | 'plan' | 'metered';
  errorsOnly: boolean;
  bypassOnly: boolean;
  longTurns: boolean;
  /** Dollars as typed; '' = no limit. */
  minCost: string;
}

export const dayString = (ts: number): string => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const startOfDay = (ts: number): number => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
/** Local midnight at the start of a YYYY-MM-DD day; NaN when the text is not a day. */
export const parseDay = (s: string): number => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : Number.NaN;
};

export function defaultFilters(now: number): ActivityFilters {
  return { view: A.defaultView, range: A.defaultRange, from: dayString(now - 7 * DAY_MS), to: dayString(now), cli: [], project: '', model: '', status: '', billing: '', errorsOnly: false, bypassOnly: false, longTurns: false, minCost: '' };
}

/** The view's own period wins (Today, This week); the other views use the range picker. */
export function effectiveRange(f: ActivityFilters): ActivityRangeId {
  const v = A.views.find((x) => x.id === f.view)!;
  return v.range ?? f.range;
}

/** [since, until) in ms; `until` null = up to now. A custom range with a bad or reversed day falls back to the last week. */
export function periodOf(f: ActivityFilters, now: number): { sinceMs: number; untilMs: number | null } {
  const r = effectiveRange(f);
  if (r === 'today') return { sinceMs: startOfDay(now), untilMs: null };
  if (r === 'custom') {
    const a = parseDay(f.from);
    const b = parseDay(f.to);
    if (Number.isFinite(a) && Number.isFinite(b) && b >= a) return { sinceMs: a, untilMs: Math.min(b + DAY_MS, now + 1) };
    return { sinceMs: now - 7 * DAY_MS, untilMs: null };
  }
  return { sinceMs: now - A.ranges.find((x) => x.id === r)!.days * DAY_MS, untilMs: null };
}

export const costNumber = (s: string): number | undefined => {
  const n = Number(s.replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

export function groupOf(f: ActivityFilters): ActivityGroupBy { return A.views.find((v) => v.id === f.view)!.group; }

/** The ledger query for these filters. `extra` narrows it further (the drill-down). */
export function buildQuery(f: ActivityFilters, now: number, extra: Partial<ActivityQuery> = {}): ActivityQuery {
  const { sinceMs, untilMs } = periodOf(f, now);
  const cost = costNumber(f.minCost);
  return {
    sinceMs, ...(untilMs === null ? {} : { untilMs }), groupBy: groupOf(f),
    ...(f.cli.length > 0 ? { cli: f.cli } : {}),
    ...(f.project !== '' ? { projectId: [f.project === '__none' ? '' : f.project] } : {}),
    ...(f.model !== '' ? { model: [f.model === '__none' ? '' : f.model] } : {}),
    ...(f.billing !== '' ? { billing: f.billing } : {}),
    ...(f.errorsOnly ? { status: ['error' as const] } : f.status !== '' ? { status: [f.status as 'idle'] } : {}),
    ...(f.longTurns ? { minDurationMs: A.longTurnMs } : {}),
    ...(f.bypassOnly ? { bypassOnly: true } : {}),
    ...(cost === undefined ? {} : { minCostUsd: cost }),
    ...extra,
  };
}

export const cliLabel = (id: string): string => {
  if (id === '') return C.unknown.cli;
  const known = A.cliNames[id.toLowerCase()];
  return known ?? id.charAt(0).toUpperCase() + id.slice(1);
};

export const statusLabel = (s: string | null | undefined): string => (s ? A.statusNames[s] ?? s : '');

/** A row's name: its label, else the plain "unknown" for that kind of group. */
export function rowName(group: ActivityGroupBy, r: Pick<ActivityRow, 'key' | 'label'>): string {
  if (group === 'cli') return cliLabel(r.key);
  if (r.label) return r.label;
  return C.unknown[group];
}

/** The filter in words, for the drawer and the file header. Names come from the caller (project ids are not words). */
export function describeFilters(f: ActivityFilters, now: number, projectName: (id: string) => string, extra: string[] = []): string {
  const { sinceMs, untilMs } = periodOf(f, now);
  const parts: string[] = [`${dayString(sinceMs)} to ${dayString(untilMs === null ? now : untilMs - 1)}`];
  if (f.cli.length > 0) parts.push(`${C.cli}: ${f.cli.map(cliLabel).join(', ')}`);
  if (f.project !== '') parts.push(`${C.project}: ${f.project === '__none' ? C.unknown.project : projectName(f.project)}`);
  if (f.model !== '') parts.push(`${C.model}: ${f.model === '__none' ? C.unknown.model : f.model}`);
  if (f.billing !== '') parts.push(`${C.billing}: ${f.billing === 'plan' ? C.billingPlan : C.billingMetered}`);
  if (f.errorsOnly) parts.push(C.errorsOnly);
  else if (f.status !== '') parts.push(`${C.status}: ${statusLabel(f.status)}`);
  if (f.bypassOnly) parts.push(C.bypassOnly);
  if (f.longTurns) parts.push(`${C.longTurns} (${A.longTurnMinutes} min+)`);
  const cost = costNumber(f.minCost);
  if (cost !== undefined) parts.push(`${C.spendLabel} $${cost}`);
  return [...parts, ...extra].join(' · ');
}

/** True when anything beyond the view and period is set. */
export const hasFilters = (f: ActivityFilters): boolean =>
  f.cli.length > 0 || f.project !== '' || f.model !== '' || f.status !== '' || f.billing !== '' || f.errorsOnly || f.bypassOnly || f.longTurns || costNumber(f.minCost) !== undefined;

/** Percent change from `before` to `now`; null when there is nothing to compare with (never a made-up 0). */
export function changePercent(now: number | null, before: number | null): number | null {
  if (now === null || before === null || before <= 0) return null;
  return Math.round(((now - before) / before) * 100);
}

export type SortKey = 'name' | 'turns' | 'out' | 'in' | 'cost' | 'time' | 'last';
export interface SortState { key: SortKey; dir: 'asc' | 'desc' }

const valueOf = (r: ActivityRow, key: SortKey, group: ActivityGroupBy): number | string | null => {
  switch (key) {
    case 'name': return rowName(group, r).toLowerCase();
    case 'turns': return r.turns;
    case 'out': return r.out;
    case 'in': return r.inTotal;
    case 'cost': return r.costCliUsd;
    case 'time': return r.durationMs;
    case 'last': return r.lastTs;
  }
};

/** Sorted copy. A row with no figure goes last either way (not reported is never "smallest"). Day rows keep their order unless sorted by hand. */
export function sortRows(rows: readonly ActivityRow[], sort: SortState | null, group: ActivityGroupBy): ActivityRow[] {
  if (!sort) return [...rows];
  const sign = sort.dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = valueOf(a, sort.key, group);
    const y = valueOf(b, sort.key, group);
    if (x === null && y === null) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    return (typeof x === 'string' ? x.localeCompare(y as string) : x - (y as number)) * sign;
  });
}


/** What was stored, checked field by field; anything odd falls back to the default (a stored value can be old or edited). */
export function sanitizeFilters(raw: unknown, now: number): ActivityFilters {
  const d = defaultFilters(now);
  if (typeof raw !== 'object' || raw === null) return d;
  const r = raw as Record<string, unknown>;
  const out: ActivityFilters = { ...d };
  if (A.views.some((v) => v.id === r['view'])) out.view = r['view'] as ActivityViewId;
  if (A.ranges.some((v) => v.id === r['range'])) out.range = r['range'] as ActivityRangeId;
  if (typeof r['from'] === 'string' && Number.isFinite(parseDay(r['from']))) out.from = r['from'];
  if (typeof r['to'] === 'string' && Number.isFinite(parseDay(r['to']))) out.to = r['to'];
  if (Array.isArray(r['cli'])) out.cli = r['cli'].filter((x): x is string => typeof x === 'string').slice(0, A.storedListMax);
  for (const k of ['project', 'model', 'status', 'minCost'] as const) if (typeof r[k] === 'string') out[k] = (r[k] as string).slice(0, A.storedTextMax);
  if (r['billing'] === 'plan' || r['billing'] === 'metered' || r['billing'] === '') out.billing = r['billing'];
  for (const k of ['errorsOnly', 'bypassOnly', 'longTurns'] as const) if (typeof r[k] === 'boolean') out[k] = r[k] as boolean;
  return out;
}

export function loadFilters(now: number): ActivityFilters {
  try { return sanitizeFilters(JSON.parse(window.localStorage.getItem(A.storageKey) ?? 'null'), now); } catch { return defaultFilters(now); }
}
export function saveFilters(f: ActivityFilters): void {
  try { window.localStorage.setItem(A.storageKey, JSON.stringify(f)); } catch { /* a convenience only */ }
}

