/**
 * IDX-1595: the app's own lasting record of AI usage. One row per model reply (`usage_messages`), one row per limit window at every
 * reset (`usage_resets`), and an append-only archive of the agents' saved chat files (`usage_archive`), so no number depends on files
 * an agent deletes after about a month. Ids and numbers only: never text, titles or paths.
 * One new file (not config.ts) so parallel work does not collide. Browser-safe: no node built-ins.
 */

/** Dated list prices, USD per 1M tokens. First row whose `match` fits the model id AND whose `from` is on or before the reply's day wins (latest `from` first). */
export interface ListPrice { match: string; name: string; from: string; in: number; out: number; cacheWrite5m: number; cacheRead: number; cacheWrite1h?: number }

export const USAGE_PRICES = {
  /** Read live from the vendor's pricing page on this date (the research audit of 2 Dec 2026). Update the rows and this date together. */
  version: '2026-12-02',
  checked: '2026-12-02',
  source: 'https://platform.claude.com/docs/en/about-claude/pricing',
  perTokens: 1_000_000,
  /**
   * `from` is the first day the row is known to hold. The pricing page shows current prices only, so every row starts at 2025-01-01 (no reply
   * can be older than its model); when a vendor changes a price, add a newer row with its own `from` and keep the old one. A reply older than
   * every row of its model gets NO estimate (null), never a guess. `cacheWrite1h` is left out where the page did not give it: a reply that
   * wrote 1-hour cache is then priced at the 5-minute rate and flagged `floor`.
   * Claude Haiku 5.5 is the price for prompts up to 100k tokens (the page's tier); longer prompts are slightly higher, flagged nowhere (tiny).
   */
  rows: [
    { match: '^claude-fable-5-2', name: 'Claude Fable 5.2', from: '2025-01-01', in: 8, out: 40, cacheWrite5m: 10, cacheRead: 0.2 },
    { match: '^claude-fable-5-1', name: 'Claude Fable 5.1', from: '2025-01-01', in: 10, out: 50, cacheWrite5m: 12.5, cacheRead: 0.25 },
    { match: '^claude-fable-5(?![-\\d])', name: 'Claude Fable 5', from: '2025-01-01', in: 10, out: 50, cacheWrite5m: 12.5, cacheRead: 1 },
    { match: '^claude-opus-5-5', name: 'Claude Opus 5.5', from: '2025-01-01', in: 4, out: 20, cacheWrite5m: 5, cacheRead: 0.2 },
    { match: '^claude-opus-5(?![-\\d])', name: 'Claude Opus 5', from: '2025-01-01', in: 5, out: 25, cacheWrite5m: 6.25, cacheRead: 0.5 },
    { match: '^claude-opus-4-[5-8]', name: 'Claude Opus 4.5 to 4.8', from: '2025-01-01', in: 5, out: 25, cacheWrite5m: 6.25, cacheRead: 0.5 },
    { match: '^claude-sonnet-5-5', name: 'Claude Sonnet 5.5', from: '2025-01-01', in: 2, out: 10, cacheWrite5m: 2.5, cacheRead: 0.1 },
    { match: '^claude-sonnet-5(?![-\\d])', name: 'Claude Sonnet 5', from: '2025-01-01', in: 2, out: 10, cacheWrite5m: 2.5, cacheRead: 0.2 },
    { match: '^claude-sonnet-4-[56]', name: 'Claude Sonnet 4.5 and 4.6', from: '2025-01-01', in: 3, out: 15, cacheWrite5m: 3.75, cacheRead: 0.3 },
    { match: '^claude-haiku-5-5', name: 'Claude Haiku 5.5 (prompts up to 100k)', from: '2025-01-01', in: 0.1, out: 0.5, cacheWrite5m: 0.125, cacheRead: 0.01 },
    { match: '^claude-haiku-4-5', name: 'Claude Haiku 4.5', from: '2025-01-01', in: 1, out: 5, cacheWrite5m: 1.25, cacheRead: 0.1 },
  ] as readonly ListPrice[],
} as const;

export type PriceFlag = 'unknown_model' | 'before_price_date' | 'floor' | 'not_reported';

export const USAGE_LEDGER_STORE = {
  /** Where a row came from: `app` = a chat the app ran; `file` = read from an agent's saved chat file. */
  sources: ['app', 'file'] as const,
  roles: ['main', 'helper'] as const,
  /** The reports `usage.messages.totals` can group by. */
  groupBy: ['agent', 'account', 'model', 'project', 'work', 'day', 'month'] as const,
  /** The breakdowns of `usage.messages.activity` (the Usage tab). */
  activityGroups: ['account', 'cli', 'model', 'project', 'work', 'chat'] as const,
  /** A group list is cut here (the biggest groups first); `truncated` says so. */
  maxGroups: 500,
  maxResets: 2000,
  /** Labs row: the archive of the agents' chat files. Ships On; Off stops copying at once and never deletes the archive. */
  archiveLabId: 'usage.archive',
  /** `settings` key (HostSettings) of the archive size limit, in GB. */
  capKey: 'usageArchiveCapGb',
  capGb: { default: 20, min: 1, max: 2000 },
  /** A row whose `plan` label is unknown stays null. */
  fileLabel: { backfillDoneKey: 'usage:filescan:backfill-done' },
  /** The background reader and archive: time slice and pauses, so nothing holds the host's thread (the stall watch names anything over 100 ms). */
  work: {
    /** A slice of reading or writing runs at most this long, then yields. */
    sliceMs: 10,
    /** Rows written per transaction inside a slice. */
    batchRows: 100,
    /** After a slice the work waits this long (more when the Mac is busy). */
    pauseMs: 5,
    busyPauseMs: 2000,
    /** First pass after the host started; then every `everyMs`. Never at host start itself. */
    firstMs: 90_000,
    everyMs: 30 * 60_000,
    /** Files read per pass (the rest wait for the next pass; a backfill needs several). */
    filesPerPass: 4000,
    /** Lines over this many bytes are skipped and counted (`linesTooLong`), never kept in memory. */
    maxLineBytes: 4 << 20,
    chunkBytes: 256 << 10,
    /** A file opened for archiving is copied in pieces of this size. */
    copyChunkBytes: 1 << 20,
  },
  /** The archive folder (inside the app's data folder) and its checksum list. */
  archive: { dir: 'usage-archive', tail: 'archive tail', versions: 'v' },
  /** Reset rows: two readings of one window whose reset times differ by more than this are two windows. */
  reset: { sameWindowToleranceMs: 5 * 60_000, atLeastAfterMs: 60 * 60_000, listLimit: 500 },
  /** `usage.messages.activity`: one question is read in slices of replies; its answer is kept this long (and dropped at once when a reply is written). */
  activity: { sliceReplies: 2_000, cacheMs: 30_000, cacheEntries: 8, rowsDefault: 500, labelsMax: 1000 },
  /**
   * IDX-1622: the usage rollup (two small tables kept by triggers; see `apps/host/src/usage/usage-rollup-sql.ts`). A database that held replies before it existed is
   * filled in chunks of `chunkIds` reply ids after `startMs`, a turn given back between chunks. Lifetime reads it in pages of `pageRows` rows / one month of days.
   * Budgets (tests): Lifetime under `budget.lifetimeHostMs` in the host and no pause over `budget.pauseMs`.
   */
  rollup: { startMs: 3_000, chunkIds: 4_000, pauseMs: 2, busyPauseMs: 500, pageRows: 4_000, budget: { lifetimeHostMs: 300, pauseMs: 100 } },
  copy: {
    capReached: (usedGb: string, capGb: number): string => `The archive of agent chat files holds ${usedGb} GB and has reached its ${capGb} GB limit, so new files are not copied. Raise the limit to keep more.`,
    unknownModel: 'No price on file for this model: no estimate is shown.',
    beforePriceDate: 'This reply is older than the price on file: no estimate is shown.',
    floor: 'Wrote 1-hour cache, priced at the 5-minute rate: a floor.',
  },
} as const;

export type UsageSourceKind = (typeof USAGE_LEDGER_STORE.sources)[number];
export type UsageLedgerGroupBy = (typeof USAGE_LEDGER_STORE.groupBy)[number];

/** Parts of one reply, as an agent reports them. `undefined` / null = not reported (never 0). */
export interface PriceInput { model: string | null | undefined; day: string; in: number | null | undefined; out: number | null | undefined; cacheWrite: number | null | undefined; cacheWrite1h: number | null | undefined; cacheRead: number | null | undefined }
export interface PriceResult { micros: number | null; version: string | null; flag: PriceFlag | null }

/**
 * The list-price estimate of one reply, in millionths of a dollar, from the dated table. No model, an unknown model, a reply older than the
 * row's `from`, or a reply that reported no token figure at all gives `micros: null` and a flag; a figure that was not reported adds nothing
 * (it is not priced as 0 and not guessed). An estimate, never a bill.
 */
export function estimateMicros(p: PriceInput): PriceResult {
  const none = (flag: PriceFlag): PriceResult => ({ micros: null, version: USAGE_PRICES.version, flag });
  if (!p.model) return none('unknown_model');
  const hits = USAGE_PRICES.rows.filter((r) => new RegExp(r.match).test(p.model!));
  if (hits.length === 0) return none('unknown_model');
  const row = hits.filter((r) => r.from <= p.day).sort((a, b) => (a.from < b.from ? 1 : -1))[0];
  if (!row) return none('before_price_date');
  if (p.in == null && p.out == null && p.cacheWrite == null && p.cacheRead == null) return none('not_reported');
  const w1h = Math.max(0, p.cacheWrite1h ?? 0);
  const w = Math.max(0, p.cacheWrite ?? 0);
  const w5m = Math.max(0, w - w1h);
  const price1h = row.cacheWrite1h;
  const usd = ((p.in ?? 0) * row.in + (p.out ?? 0) * row.out + w5m * row.cacheWrite5m + w1h * (price1h ?? row.cacheWrite5m) + (p.cacheRead ?? 0) * row.cacheRead) / USAGE_PRICES.perTokens;
  return { micros: Math.round(usd * 1e6), version: USAGE_PRICES.version, flag: w1h > 0 && price1h === undefined ? 'floor' : null };
}
