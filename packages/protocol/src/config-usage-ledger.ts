/**
 * IDX-1595: the app's own lasting record of AI usage. One row per model reply (`usage_messages`), one row per limit window at every
 * reset (`usage_resets`), and an append-only archive of the agents' saved chat files (`usage_archive`), so no number depends on files
 * an agent deletes after about a month. Ids and numbers only: never text, titles or paths.
 * One new file (not config.ts) so parallel work does not collide. Browser-safe: no node built-ins.
 */

/**
 * Dated list prices, USD per 1M tokens. The rows whose `match` fits the model id, latest `from` on or before the reply's day first. `over` is
 * the higher price of a model for one request whose whole prompt (input + cache read + cache write) is above `prompt` tokens.
 */
export interface Rates { in: number; out: number; cacheWrite5m: number; cacheRead: number; cacheWrite1h?: number }
export interface ListPrice extends Rates { match: string; name: string; from: string; over?: Rates & { prompt: number } }

/** After a model number: not another version part (`-5`), but a dated id (`-20260101`) is the same model. */
const END = '(?!\\d|-\\d(?!\\d))';

export const USAGE_PRICES = {
  /**
   * Read from the vendor's pricing page on this date. Update the rows and both dates together: the host then prices the stored replies again by
   * itself (`apps/host/src/usage/reprice.ts`). `node scripts/check-prices.mjs` compares these rows with the page.
   */
  version: '2026-12-25',
  checked: '2026-12-25',
  source: 'https://platform.claude.com/docs/en/about-claude/pricing',
  perTokens: 1_000_000,
  /**
   * `from` is the first day the row is known to hold. The pricing page shows current prices only, so a model's first row starts at 2025-01-01
   * (no reply can be older than its model); when a vendor CHANGES a price, add a newer row with its own `from` and keep the old one, so older
   * days keep the older price. A reply older than every row of its model gets NO estimate (null), never a guess. A model with no row is priced
   * like the newest model of its family and flagged `family_estimate`: keep each family newest first. Fast mode is not recorded per reply, so
   * every reply is priced at the standard speed.
   */
  rows: [
    { match: '^claude-fable-5-2', name: 'Claude Fable 5.2', from: '2025-01-01', in: 8, out: 40, cacheWrite5m: 10, cacheWrite1h: 16, cacheRead: 0.2 },
    { match: '^claude-fable-5-1', name: 'Claude Fable 5.1', from: '2025-01-01', in: 10, out: 50, cacheWrite5m: 12.5, cacheWrite1h: 20, cacheRead: 0.25 },
    { match: `^claude-fable-5${END}`, name: 'Claude Fable 5', from: '2025-01-01', in: 10, out: 50, cacheWrite5m: 12.5, cacheWrite1h: 20, cacheRead: 1 },
    { match: '^claude-mythos-5-2', name: 'Claude Mythos 5.2', from: '2025-01-01', in: 8, out: 40, cacheWrite5m: 10, cacheWrite1h: 16, cacheRead: 0.2 },
    { match: '^claude-mythos-5-1', name: 'Claude Mythos 5.1', from: '2025-01-01', in: 10, out: 50, cacheWrite5m: 12.5, cacheWrite1h: 20, cacheRead: 0.25 },
    { match: `^claude-mythos-5${END}`, name: 'Claude Mythos 5', from: '2025-01-01', in: 10, out: 50, cacheWrite5m: 12.5, cacheWrite1h: 20, cacheRead: 1 },
    { match: '^claude-opus-5-6', name: 'Claude Opus 5.6', from: '2025-01-01', in: 4, out: 20, cacheWrite5m: 5, cacheWrite1h: 8, cacheRead: 0.2 },
    { match: '^claude-opus-5-5', name: 'Claude Opus 5.5', from: '2025-01-01', in: 4, out: 20, cacheWrite5m: 5, cacheWrite1h: 8, cacheRead: 0.2 },
    { match: `^claude-opus-5${END}`, name: 'Claude Opus 5', from: '2025-01-01', in: 5, out: 25, cacheWrite5m: 6.25, cacheWrite1h: 10, cacheRead: 0.5 },
    { match: '^claude-opus-4-[5-8]', name: 'Claude Opus 4.5 to 4.8', from: '2025-01-01', in: 5, out: 25, cacheWrite5m: 6.25, cacheWrite1h: 10, cacheRead: 0.5 },
    { match: '^claude-opus-4-1', name: 'Claude Opus 4.1', from: '2025-01-01', in: 15, out: 75, cacheWrite5m: 18.75, cacheWrite1h: 30, cacheRead: 1.5 },
    { match: `^claude-opus-4${END}`, name: 'Claude Opus 4', from: '2025-01-01', in: 15, out: 75, cacheWrite5m: 18.75, cacheWrite1h: 30, cacheRead: 1.5 },
    { match: '^claude-sonnet-5-6', name: 'Claude Sonnet 5.6', from: '2025-01-01', in: 2, out: 10, cacheWrite5m: 2.5, cacheWrite1h: 4, cacheRead: 0.1 },
    { match: '^claude-sonnet-5-5', name: 'Claude Sonnet 5.5', from: '2025-01-01', in: 2, out: 10, cacheWrite5m: 2.5, cacheWrite1h: 4, cacheRead: 0.1 },
    { match: `^claude-sonnet-5${END}`, name: 'Claude Sonnet 5', from: '2025-01-01', in: 2, out: 10, cacheWrite5m: 2.5, cacheWrite1h: 4, cacheRead: 0.2 },
    { match: '^claude-sonnet-4-[56]', name: 'Claude Sonnet 4.5 and 4.6', from: '2025-01-01', in: 3, out: 15, cacheWrite5m: 3.75, cacheWrite1h: 6, cacheRead: 0.3 },
    { match: `^claude-sonnet-4${END}`, name: 'Claude Sonnet 4', from: '2025-01-01', in: 3, out: 15, cacheWrite5m: 3.75, cacheWrite1h: 6, cacheRead: 0.3 },
    { match: '^claude-haiku-5-5', name: 'Claude Haiku 5.5', from: '2025-01-01', in: 0.1, out: 0.5, cacheWrite5m: 0.125, cacheWrite1h: 0.2, cacheRead: 0.01, over: { prompt: 100_000, in: 0.5, out: 2.5, cacheWrite5m: 0.625, cacheWrite1h: 1, cacheRead: 0.05 } },
    { match: '^claude-haiku-4-5', name: 'Claude Haiku 4.5', from: '2025-01-01', in: 1, out: 5, cacheWrite5m: 1.25, cacheWrite1h: 2, cacheRead: 0.1 },
  ] as readonly ListPrice[],
} as const;

export type PriceFlag = 'unknown_model' | 'before_price_date' | 'floor' | 'not_reported' | 'family_estimate';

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
    /** Ticket 1986: a chat in its terminal is read this long after its files were written. */
    terminalAfterMs: 10_000,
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
    familyEstimate: 'No price on file for this model yet: an estimate at the price of the newest model like it.',
  },
} as const;

export type UsageSourceKind = (typeof USAGE_LEDGER_STORE.sources)[number];
export type UsageLedgerGroupBy = (typeof USAGE_LEDGER_STORE.groupBy)[number];

/** Parts of one reply, as an agent reports them. `undefined` / null = not reported (never 0). */
export interface PriceInput { model: string | null | undefined; day: string; in: number | null | undefined; out: number | null | undefined; cacheWrite: number | null | undefined; cacheWrite1h: number | null | undefined; cacheRead: number | null | undefined; /** The figures are a whole turn's, not one request's: the long-prompt price is never applied to them. */ wholeTurn?: boolean | undefined }
export interface PriceResult { micros: number | null; version: string | null; flag: PriceFlag | null }

/** The rows that price a model: its own, else those of the newest model of the same family (`guessed`). Empty = an unknown family. */
export function priceRowsFor(model: string | null | undefined): { rows: readonly ListPrice[]; guessed: boolean } {
  if (!model) return { rows: [], guessed: false };
  const own = USAGE_PRICES.rows.filter((r) => new RegExp(r.match).test(model));
  if (own.length > 0) return { rows: own, guessed: false };
  const family = /^claude-(?:\d[\d-]*-)?(opus|sonnet|haiku|fable|mythos)(?![a-z])/.exec(model)?.[1];
  const newest = family === undefined ? undefined : USAGE_PRICES.rows.find((r) => r.match.startsWith(`^claude-${family}-`));
  return newest ? { rows: USAGE_PRICES.rows.filter((r) => r.match === newest.match), guessed: true } : { rows: [], guessed: false };
}

/**
 * The list-price estimate of one reply, in millionths of a dollar, from the dated table. No model, an unknown family, a reply older than the
 * row's `from`, or a reply that reported no token figure at all gives `micros: null` and a flag; a figure that was not reported adds nothing
 * (it is not priced as 0 and not guessed). An estimate, never a bill.
 */
export function estimateMicros(p: PriceInput): PriceResult {
  const none = (flag: PriceFlag): PriceResult => ({ micros: null, version: USAGE_PRICES.version, flag });
  const hits = priceRowsFor(p.model);
  if (hits.rows.length === 0) return none('unknown_model');
  const row = hits.rows.filter((r) => r.from <= p.day).sort((a, b) => (a.from < b.from ? 1 : -1))[0];
  if (!row) return none('before_price_date');
  if (p.in == null && p.out == null && p.cacheWrite == null && p.cacheRead == null) return none('not_reported');
  const w1h = Math.max(0, p.cacheWrite1h ?? 0);
  const w = Math.max(0, p.cacheWrite ?? 0);
  const w5m = Math.max(0, w - w1h);
  const rates: Rates = row.over && !p.wholeTurn && (p.in ?? 0) + w + (p.cacheRead ?? 0) > row.over.prompt ? row.over : row;
  const usd = ((p.in ?? 0) * rates.in + (p.out ?? 0) * rates.out + w5m * rates.cacheWrite5m + w1h * (rates.cacheWrite1h ?? rates.cacheWrite5m) + (p.cacheRead ?? 0) * rates.cacheRead) / USAGE_PRICES.perTokens;
  const flag: PriceFlag | null = hits.guessed ? 'family_estimate' : w1h > 0 && rates.cacheWrite1h === undefined ? 'floor' : null;
  return { micros: Math.round(usd * 1e6), version: USAGE_PRICES.version, flag };
}
