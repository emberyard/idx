import { DAY_MS, USAGE_PAGE } from '#config';
import type { UsageRangeId } from '@idx/protocol/config';
import { localDay, projectRunOut, type ReadingPoint, type RunOut, type UsageEaters } from '@idx/protocol/observability';
import type { UsageDailyRow } from '@idx/protocol/observability';
import type { UsageSample } from '@idx/protocol/schemas';
import type { StripWindow } from './stripModel';

/** The readings of one account's one window, oldest first, as the projection reads them. */
export function readingsOf(samples: readonly UsageSample[], accountId: string, windowId: string): ReadingPoint[] {
  return samples.filter((s) => s.accountId === accountId && s.windowId === windowId && s.percent !== undefined)
    .map((s) => ({ percent: s.percent!, resetsAt: s.resetsAt, at: s.measuredAt }));
}

export const runOutOf = (w: StripWindow, samples: readonly UsageSample[], accountId: string, now: number): RunOut =>
  projectRunOut({ percent: w.percent, resetsAt: w.resetsAt, now, readings: readingsOf(samples, accountId, w.id) });

/** The start of the period a range names, ending now. Today = since local midnight; week and month = that many days back. */
export function sinceOf(range: UsageRangeId, now: number): number {
  const r = USAGE_PAGE.ranges.find((x) => x.id === range)!;
  if (r.days === 1) { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); }
  return now - r.days * DAY_MS;
}

export interface Spend { today: number | null; month: number | null; sinceDays: number | null }
/** Cost the CLI reported for one account from the daily rollup. Null = no turn reported a cost (never 0). */
export function spendOf(rows: readonly UsageDailyRow[], accountId: string, now: number, creditSince?: number): Spend & { sinceCredit: number | null } {
  const mine = rows.filter((r) => r.accountId === accountId);
  const sum = (list: readonly UsageDailyRow[]): number | null => {
    const known = list.filter((r) => r.costCliUsd !== null);
    return known.length === 0 ? null : known.reduce((n, r) => n + r.costCliUsd!, 0);
  };
  const today = localDay(now);
  const monthKey = today.slice(0, today.lastIndexOf('-'));
  const avgFrom = localDay(now - USAGE_PAGE.creditAverageDays * DAY_MS);
  return {
    today: sum(mine.filter((r) => r.day === today)),
    month: sum(mine.filter((r) => r.day.startsWith(monthKey))),
    sinceDays: sum(mine.filter((r) => r.day > avgFrom)),
    sinceCredit: creditSince === undefined ? null : sum(mine.filter((r) => r.day >= localDay(creditSince))),
  };
}

/** Rows to show: the largest first, nothing shown as 0 where the figure is unknown. */
export const topEaters = (e: UsageEaters, all: boolean): UsageEaters['rows'] => (all ? e.rows : e.rows.slice(0, USAGE_PAGE.eatersTop));
