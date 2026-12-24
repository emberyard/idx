import { z } from 'zod';
import { USAGE_LEDGER_STORE } from '../config-usage-ledger.js';
import { ActivityResult } from '../observability.js';

/**
 * IDX-1595: answers of the lasting usage record (`usage.messages.*`, `usage.resets`, `usage.ledgerHealth`). Read-only and bounded.
 * `null` = not reported, never 0. Dollar figures are list-price ESTIMATES (an API-equivalent, not a bill on a plan).
 */
export const UsageGroupBy = z.enum(USAGE_LEDGER_STORE.groupBy);

export const UsageTotalsParams = z.object({
  /** Reply time range, ms. */
  from: z.number().int().nonnegative(),
  to: z.number().int().nonnegative(),
  groupBy: UsageGroupBy,
  agent: z.string().max(40).optional(),
  accountId: z.string().max(120).optional(),
  projectId: z.string().max(120).optional(),
  /** Only replies of the main thread, or only helpers'. */
  role: z.enum(USAGE_LEDGER_STORE.roles).optional(),
});
export type UsageTotalsParams = z.infer<typeof UsageTotalsParams>;

export const UsageTotalsGroup = z.object({
  /** The agent id, account id, model id, project id, work item id, `YYYY-MM-DD` or `YYYY-MM`; null = the rows do not say. */
  key: z.string().nullable(),
  replies: z.number().int().nonnegative(),
  /** Replies that reported at least one token figure, and those that reported none. */
  tracked: z.number().int().nonnegative(),
  notReported: z.number().int().nonnegative(),
  /** Sums over the replies that reported that kind; null when no reply in the group reported it. */
  inputTokens: z.number().nullable(),
  outputTokens: z.number().nullable(),
  cacheWriteTokens: z.number().nullable(),
  cacheReadTokens: z.number().nullable(),
  /** List-price estimate in USD over the replies that have one; null when none has. */
  estimateUsd: z.number().nullable(),
  /** Replies with no estimate (unknown model, older than the price on file, nothing reported). */
  unpriced: z.number().int().nonnegative(),
  /** Replies whose estimate is a floor (1-hour cache written, priced at the 5-minute rate). */
  floor: z.number().int().nonnegative(),
  /** Replies counted from a whole turn that includes helpers' tokens (no per-reply detail from that agent). */
  includesHelpers: z.number().int().nonnegative(),
});
export type UsageTotalsGroup = z.infer<typeof UsageTotalsGroup>;

export const UsageTotals = z.object({
  from: z.number(), to: z.number(), groupBy: UsageGroupBy,
  groups: z.array(UsageTotalsGroup),
  all: UsageTotalsGroup,
  truncated: z.boolean(),
  priceVersion: z.string(),
  generatedAt: z.number(),
});
export type UsageTotals = z.infer<typeof UsageTotals>;

export const UsageResetsParams = z.object({
  accountId: z.string().max(120).optional(),
  windowId: z.string().max(60).optional(),
  sinceMs: z.number().int().nonnegative().optional(),
  limit: z.number().int().min(1).max(USAGE_LEDGER_STORE.maxResets).optional(),
});
export type UsageResetsParams = z.infer<typeof UsageResetsParams>;

/** One limit window at the moment it reset: how much of it was used (the last reading before the reset), so wasted headroom can be audited. */
export const UsageResetRow = z.object({
  accountId: z.string(),
  windowId: z.string(),
  /** When the window opened (reset time minus its known length); null when the window's length is not known. */
  windowStart: z.number().nullable(),
  resetAt: z.number(),
  /** The last percent read before the reset; null = no reading carried one. */
  lastPercent: z.number().nullable(),
  lastReadAt: z.number().nullable(),
  readings: z.number().int().nonnegative(),
  /** The last reading was more than an hour before the reset: the true figure was at least this. */
  atLeast: z.boolean(),
  source: z.enum(['live', 'backfill']),
});
export type UsageResetRow = z.infer<typeof UsageResetRow>;

export const UsageLedgerHealth = z.object({
  enabled: z.boolean(),
  rows: z.number().int().nonnegative(),
  bySource: z.array(z.object({ source: z.enum(USAGE_LEDGER_STORE.sources), rows: z.number().int().nonnegative() })),
  byAgent: z.array(z.object({ agent: z.string(), rows: z.number().int().nonnegative(), last: z.number().nullable() })),
  firstRowAt: z.number().nullable(),
  lastLiveRowAt: z.number().nullable(),
  lastFileScanAt: z.number().nullable(),
  fileScanRunning: z.boolean(),
  backfillDone: z.boolean(),
  filesRead: z.number().int().nonnegative(),
  linesTooLong: z.number().int().nonnegative(),
  resetRows: z.number().int().nonnegative(),
  archive: z.object({
    on: z.boolean(), files: z.number().int().nonnegative(), bytes: z.number().int().nonnegative(),
    capBytes: z.number().int().nonnegative(), capReached: z.boolean(), line: z.string().nullable(), lastRunAt: z.number().nullable(),
  }),
});
export type UsageLedgerHealth = z.infer<typeof UsageLedgerHealth>;

/**
 * IDX-1595: what the Activity > Usage tab reads. ONE call over the per-reply ledger: the grouped rows, the totals, the per-day bars and what the
 * ledger covers. The answer reuses the `ActivityResult` shape, with these meanings: `turns` = replies (each counted once), `costCliUsd` = the
 * list-price ESTIMATE of the replies that have one (never a bill, never summed with another source), `unpricedTurns` = replies with no estimate,
 * `reasoning`, `durationMs` = null (the ledger keeps neither), `chats` = distinct chats (saved chats outside the app count by their file's id).
 * `previous` is always null and `options` is empty (the page offers no filter menus here).
 */
export const UsageLedgerActivityParams = z.object({
  /** Reply time range, ms; `to` is exclusive. */
  from: z.number().int().nonnegative(),
  to: z.number().int().nonnegative(),
  groupBy: z.enum(USAGE_LEDGER_STORE.activityGroups),
  /** `app` = chats run in the app; `mac` = also the saved chats the agents wrote on this Mac. Absent = `app`. */
  scope: z.enum(['app', 'mac']).optional(),
  /** Every list is an "any of"; '' stands for "not recorded". */
  cli: z.array(z.string().max(60)).max(40).optional(),
  projectId: z.array(z.string().max(80)).max(40).optional(),
  model: z.array(z.string().max(120)).max(40).optional(),
  accountId: z.array(z.string().max(80)).max(40).optional(),
  limit: z.number().int().min(1).max(1000).optional(),
});
export type UsageLedgerActivityParams = z.infer<typeof UsageLedgerActivityParams>;

export const UsageLedgerCoverage = z.object({
  from: z.number(), to: z.number(),
  /** The first reply the ledger holds, over all time; null = the ledger is empty. */
  firstRowAt: z.number().nullable(),
  /** The first and last local day (YYYY-MM-DD) that has a reply inside the range; null = none. */
  coveredFrom: z.string().nullable(),
  coveredTo: z.string().nullable(),
  /** The range starts before the ledger did: the day (YYYY-MM-DD) the record begins; null = the whole range is covered. */
  notRecordedBefore: z.string().nullable(),
  /** Agents with replies in the range that reported no token figure at all. */
  notReportedBy: z.array(z.string()),
  /** Replies on a plan account (a list-price estimate is not a bill) and on a pay-per-token account, in the range. */
  planReplies: z.number().int().nonnegative(),
  meteredReplies: z.number().int().nonnegative(),
  /** Replies in the estimate that were priced like a similar model, because theirs has no price on file yet. */
  guessedReplies: z.number().int().nonnegative().optional(),
  /** What only the OLDER source holds for the part of the range the ledger does not cover (before it began, or an agent it holds no reply of). May count one reply more than once; never added to the ledger's figures. */
  older: z.object({
    until: z.number().nullable(), replies: z.number().int().nonnegative(), chats: z.number().int().nonnegative(),
    out: z.number().nullable(), estimateUsd: z.number().nullable(), agents: z.array(z.string()),
  }).nullable(),
  priceVersion: z.string(),
  generatedAt: z.number(),
  /** The group list was cut at `limit`; the totals still cover every group. */
  truncated: z.boolean(),
});
export type UsageLedgerCoverage = z.infer<typeof UsageLedgerCoverage>;

export const UsageLedgerActivity = ActivityResult.extend({ ledger: UsageLedgerCoverage });
export type UsageLedgerActivity = z.infer<typeof UsageLedgerActivity>;
