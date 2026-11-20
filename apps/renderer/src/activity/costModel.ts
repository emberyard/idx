import { DAY_MS, USAGE_ACTIVITY } from '#config';
import { brandIconForAccountKind } from '@idx/protocol/brand-icons';
import type { ActivityResult, ActivityRow, ActivityTotals } from '@idx/protocol/observability';
import { dayString, parseDay } from '../usage/activityModel';

/*
 * ticket 1165 (wave 4, lane L3): pure helpers for the Cost region. Every figure comes from the host's `usage.activity`; the only arithmetic here
 * is adding rows and dividing one reported cost by the reported total. A figure no row reported is `null`, never 0.
 */

/**
 * The colour of a CLI's bars in the Daily chart. ticket 1259 (pages): chart colours come from the chart roles only (never a CLI mark colour), with a fixed
 * series per CLI so a colour means the same CLI in every range; a CLI with no fixed series takes the next free one in order. Literal class names so the
 * stylesheet keeps them. The legend uses the same class and says the CLI's name in words.
 */
const CLI_SERIES: Record<string, string> = {
  claude: 'bg-chart-1', grok: 'bg-chart-2', gemini: 'bg-chart-3', agy: 'bg-chart-3', antigravity: 'bg-chart-3', cursor: 'bg-chart-4',
};
const CHART_FALLBACK = ['bg-chart-1', 'bg-chart-2', 'bg-chart-3', 'bg-chart-4'] as const;
export function cliSeriesClass(cli: string, order: readonly string[]): string {
  const brand = CLI_SERIES[cli];
  if (brand) return brand;
  const unbranded = order.filter((c) => !CLI_SERIES[c]);
  // A CLI with no fixed series takes a series no CLI in this chart already holds.
  const taken = new Set(order.map((c) => CLI_SERIES[c]).filter(Boolean));
  const free = CHART_FALLBACK.filter((x) => !taken.has(x));
  const pool = free.length > 0 ? free : CHART_FALLBACK;
  return pool[Math.max(0, unbranded.indexOf(cli)) % pool.length]!;
}

/** The mark of a CLI id from the ledger (`agy` is Antigravity). No mark for a CLI that has none. */
export const cliMarkId = (cli: string): ReturnType<typeof brandIconForAccountKind> => brandIconForAccountKind(cli === 'agy' ? 'antigravity' : cli);

/** The sum of a column over rows; null when no row reported it (a sum of unknowns is unknown, not 0). */
export function sumColumn(rows: readonly ActivityRow[], pick: (r: ActivityRow) => number | null): number | null {
  let seen = false;
  let sum = 0;
  for (const r of rows) {
    const v = pick(r);
    if (v === null) continue;
    seen = true;
    sum += v;
  }
  return seen ? sum : null;
}

/** The totals row of a table: the host's own totals (they cover every row, also the ones beyond the row limit). */
export const footerOf = (res: ActivityResult): ActivityTotals => res.totals;

/** Does the list hold every group? Then its totals row is exactly the sum of the rows. */
export const isComplete = (res: ActivityResult): boolean => res.rows.length === res.rowCount;

/** One reported cost as a whole percent of the reported total; null when either is missing or the total is 0. */
export function sharePercent(cost: number | null, total: number | null): number | null {
  if (cost === null || total === null || total <= 0) return null;
  return Math.round((cost / total) * 100);
}

export interface DayBar { day: string; parts: Array<{ cli: string; cost: number | null; turns: number }>; cost: number | null; turns: number }

/**
 * One bar per local day of the range, oldest first. A day with turns but no reported cost has `cost: null` (a dash, not an empty bar that reads as
 * zero); a day with no turns has `turns: 0`. Ranges longer than the Daily chart can hold keep only the days the host sent.
 */
export function dayBars(days: ActivityResult['days'], sinceMs: number, untilMs: number): DayBar[] {
  const byDay = new Map<string, DayBar['parts']>();
  for (const d of days) byDay.set(d.day, [...(byDay.get(d.day) ?? []), { cli: d.cli, cost: d.costCliUsd, turns: d.turns }]);
  const list: string[] = [];
  const first = parseDay(dayString(sinceMs));
  const last = parseDay(dayString(untilMs - 1));
  if (Number.isFinite(first) && Number.isFinite(last) && last - first < (USAGE_ACTIVITY.page.dailyMaxDays - 1) * DAY_MS) {
    const d = new Date(first);
    while (d.getTime() <= last) { list.push(dayString(d.getTime())); d.setDate(d.getDate() + 1); }
  } else list.push(...[...byDay.keys()].sort());
  return list.map((day) => {
    const parts = byDay.get(day) ?? [];
    return { day, parts, cost: sumKnown(parts.map((p) => p.cost)), turns: parts.reduce((n, p) => n + p.turns, 0) };
  });
}

function sumKnown(list: ReadonlyArray<number | null>): number | null {
  const known = list.filter((v): v is number => v !== null);
  return known.length === 0 ? null : known.reduce((n, v) => n + v, 0);
}

/** The CLIs in a chart, most cost first (its ink tier follows that order, so the biggest is the darkest). */
export function cliOrder(bars: readonly DayBar[]): string[] {
  const total = new Map<string, number>();
  for (const b of bars) for (const p of b.parts) total.set(p.cli, (total.get(p.cli) ?? 0) + (p.cost ?? 0));
  return [...total.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([c]) => c);
}

export interface FilterChip { id: string; label: string; remove: Partial<import('../usage/activityModel').ActivityFilters> }

/** The filters that are on, as removable chips. Names come from the caller (an id is not a word). */
export function filterChips(f: import('../usage/activityModel').ActivityFilters, names: { project: (id: string) => string; account: (id: string) => string; cli: (id: string) => string }): FilterChip[] {
  const C = USAGE_ACTIVITY.copy;
  const out: FilterChip[] = [];
  for (const c of f.cli) out.push({ id: `cli:${c}`, label: `${C.cli}: ${names.cli(c)}`, remove: { cli: f.cli.filter((x) => x !== c) } });
  if (f.account !== '') out.push({ id: 'account', label: `${C.colName.account}: ${f.account === '__none' ? C.unknown.account : names.account(f.account)}`, remove: { account: '' } });
  if (f.project !== '') out.push({ id: 'project', label: `${C.project}: ${f.project === '__none' ? C.unknown.project : names.project(f.project)}`, remove: { project: '' } });
  if (f.model !== '') out.push({ id: 'model', label: `${C.model}: ${f.model === '__none' ? C.unknown.model : f.model}`, remove: { model: '' } });
  if (f.ticket.trim() !== '') out.push({ id: 'ticket', label: `Ticket: ${f.ticket.trim()}`, remove: { ticket: '' } });
  if (f.billing !== '') out.push({ id: 'billing', label: `${C.billing}: ${f.billing === 'plan' ? C.billingPlan : C.billingMetered}`, remove: { billing: '' } });
  if (f.errorsOnly) out.push({ id: 'errors', label: C.errorsOnly, remove: { errorsOnly: false } });
  else if (f.status !== '') out.push({ id: 'status', label: `${C.status}: ${USAGE_ACTIVITY.statusNames[f.status] ?? f.status}`, remove: { status: '' } });
  if (f.bypassOnly) out.push({ id: 'bypass', label: USAGE_ACTIVITY.page.copy.cost.bypass, remove: { bypassOnly: false } });
  if (f.longTurns) out.push({ id: 'long', label: `${C.longTurns} (${USAGE_ACTIVITY.longTurnMinutes} min+)`, remove: { longTurns: false } });
  if (f.minCost.trim() !== '') out.push({ id: 'cost', label: `${C.spendLabel} $${f.minCost.trim()}`, remove: { minCost: '' } });
  return out;
}
