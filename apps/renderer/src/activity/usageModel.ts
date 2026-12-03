import { ACTIVITY_TABS } from '@idx/protocol/config-activity-tabs';
import type { ActivityQuery, ActivityResult, ActivityRow } from '@idx/protocol/observability';
import type { UsageLedgerActivity, UsageLedgerActivityParams } from '@idx/protocol/schemas';

/*
 * ticket 1602: what the Usage tab shows, worked out from one `usage.activity` answer. Pure. A figure no reply reported is null and is shown as
 * "Not reported", never 0. The shares are of the output tokens (the first number of the page).
 */

export interface UsageNumbers { out: number | null; replies: number; chats: number; cost: number | null }

export function numbersOf(res: Pick<ActivityResult, 'totals'>): UsageNumbers {
  const t = res.totals;
  return { out: t.out, replies: t.turns, chats: t.chats, cost: t.costCliUsd };
}

/** Share of the cache in what was read, 0 to 100; null when nothing was read or the agent reported no cache. */
export function cacheShare(r: Pick<ActivityRow, 'cacheRead' | 'inTotal'>): number | null {
  if (r.cacheRead === null || r.inTotal === null || r.inTotal <= 0) return null;
  return Math.min(100, Math.round((r.cacheRead / r.inTotal) * 100));
}

/** The row's share of all output tokens (0 to 100), for its thin bar; null when it wrote none that was reported. */
export function barShare(r: Pick<ActivityRow, 'out'>, totalOut: number | null): number | null {
  if (r.out === null || totalOut === null || totalOut <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((r.out / totalOut) * 100)));
}

export interface TableView { rows: ActivityRow[]; shown: ActivityRow[]; left: number; hiddenRows: number; totalsLine: string }

/** Rows sorted by what they wrote (the bar's measure), the first `limit` shown, and the totals row's words saying what it leaves out. */
export function tableOf(res: Pick<ActivityResult, 'rows' | 'rowCount'>, all: boolean, limit: number = ACTIVITY_TABS.table.shown): TableView {
  const rows = [...res.rows].sort((a, b) => (b.out ?? -1) - (a.out ?? -1) || b.turns - a.turns);
  const shown = all ? rows : rows.slice(0, limit);
  // The totals cover every row the ledger has: those on screen, those folded behind "Show more" and those past the row limit.
  const hiddenRows = Math.max(res.rowCount, rows.length) - shown.length;
  const silent = rows.filter((r) => r.out === null).map((r) => r.label ?? r.key).filter((n) => n !== '');
  const parts = [hiddenRows > 0 ? ACTIVITY_TABS.table.totalLeaves(hiddenRows) : ACTIVITY_TABS.table.totalAll, ...(silent.length > 0 ? [ACTIVITY_TABS.table.tokensLeave(silent.slice(0, 2).join(', ') + (silent.length > 2 ? ` and ${silent.length - 2} more` : ''))] : [])];
  return { rows, shown, left: rows.length - shown.length, hiddenRows, totalsLine: parts.join(' · ') };
}

/** A breakdown by thread of work where no chat is linked to one: every row is the unknown row. The page says so instead of showing a lone "outside" line. */
export const noThreads = (res: Pick<ActivityResult, 'rows'>): boolean => res.rows.every((r) => r.key === '');

/**
 * ticket 1621: the end of a range that reaches today is the end of today, never the moment the page was opened (`now` is that moment, kept until the next
 * refresh). A reply made after it, while the page was still loading or open, was left out of the card but counted in the record line under it ("0 replies"
 * against "1 reply recorded"). A past range keeps its own exclusive end.
 */
export function openEnd(untilMs: number | null | undefined, now: number): number {
  if (untilMs != null && untilMs <= now) return untilMs;
  const d = new Date(now);
  d.setHours(24, 0, 0, 0);
  return d.getTime();
}

/**
 * ticket 1595: the Usage tab's question for the per-reply record. The range and the narrowing filters carry over from the page's query; the filters only
 * the older source knew (billing, state, ticket, errors, Bypass, long turns, spend) have no meaning for a reply and are not sent. `to` is exclusive
 * (up to now when the range is open).
 */
export function ledgerParams(q: ActivityQuery, group: ActivityQuery['groupBy'], now: number, limit: number): UsageLedgerActivityParams {
  const by = group === 'day' ? 'cli' : group;
  return {
    from: q.sinceMs, to: openEnd(q.untilMs, now), groupBy: by, scope: q.scope ?? 'app', limit,
    ...(q.cli?.length ? { cli: q.cli } : {}), ...(q.projectId?.length ? { projectId: q.projectId } : {}),
    ...(q.model?.length ? { model: q.model } : {}), ...(q.accountId?.length ? { accountId: q.accountId } : {}),
  };
}

/** What the figures leave out, as plain facts for the lines under the table. Each is null (nothing to say) or already measured by the host. */
export interface CoverageLines { covered: [string, string] | null; notBefore: string | null; notReportedBy: string[]; older: NonNullable<UsageLedgerActivity['ledger']['older']> | null }
export function coverageOf(d: Pick<UsageLedgerActivity, 'ledger'>): CoverageLines {
  const l = d.ledger;
  return { covered: l.coveredFrom && l.coveredTo ? [l.coveredFrom, l.coveredTo] : null, notBefore: l.notRecordedBefore, notReportedBy: l.notReportedBy, older: l.older };
}
