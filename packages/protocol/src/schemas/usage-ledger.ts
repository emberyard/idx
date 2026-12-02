import { z } from 'zod';
import { USAGE_LEDGER_STORE } from '../config-usage-ledger.js';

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
