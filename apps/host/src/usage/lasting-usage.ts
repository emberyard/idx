import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_PERMISSIONS, USAGE_LEDGER } from '@idx/protocol/config';
import { USAGE_LEDGER_STORE } from '@idx/protocol/config-usage-ledger';
import type { UsageLedgerActivity, UsageLedgerActivityParams, UsageLedgerHealth, UsageResetRow, UsageResetsParams, UsageTotals, UsageTotalsParams } from '@idx/protocol/schemas';
import { ledgerActivity, type LedgerActivityDeps } from './ledger-activity.js';
import type { FileArchive } from './file-archive.js';
import type { FileScan } from './file-scan.js';
import type { MessageLedger } from './message-ledger.js';
import type { Reprice } from './reprice.js';
import type { UsageResets } from './usage-resets.js';
import type { UsageRollup } from './usage-rollup.js';
import { UNITS } from '@idx/protocol/config';
import type { UsageHelperRow } from '@idx/protocol/observability';

/**
 * IDX-1595: the lasting usage record as the host's other services see it: totals, limit-reset history, health, export and reset. Wires the per-reply ledger,
 * the file reader, the archive and the reset rows; owns nothing of its own. The Activity page reads through these methods (typed, read-only, bounded).
 */
export interface LastingUsageDeps {
  ledger: MessageLedger;
  scan: FileScan;
  archive: FileArchive;
  resets: UsageResets;
  /** IDX-1622: fills the usage rollup of a database that held replies before it existed (and again after a reset). */
  rollup?: UsageRollup | undefined;
  /** IDX-1985: prices stored replies again after the price table changed. */
  reprice?: Reprice | undefined;
  now: () => number;
  /** The Labs row `usage.archive` and the switch. */
  archiveOn: () => boolean;
  exportDir: () => string;
  /** What `usage.messages.activity` needs from the rest of the host (all optional: a missing one leaves that part out, never invents it). */
  activity?: Partial<Pick<LedgerActivityDeps, 'metered' | 'older' | 'describeOutside'>> | undefined;
}

export class LastingUsage {
  readonly #kept = new Map<string, { rev: number; at: number; value: UsageLedgerActivity }>();

  constructor(private readonly d: LastingUsageDeps) {}

  start(): void { this.d.scan.start(); this.d.archive.start(); this.d.rollup?.start(); this.d.reprice?.start(); }
  stop(): void { this.d.scan.stop(); this.d.archive.stop(); this.d.rollup?.stop(); this.d.reprice?.stop(); }

  totals(p: UsageTotalsParams): Promise<UsageTotals> { return this.d.ledger.totals(p); }

  /** One row per helper of a chat, from the per-reply record. In is the whole prompt, cache included, as a worker's row counts it. Nothing reported is null, never 0. */
  helpers(chatId: string): UsageHelperRow[] {
    const rows = this.d.ledger.db.prepare(`SELECT helper_id AS helperId, MAX(model) AS model, SUM(in_tokens + COALESCE(cache_write_tokens, 0) + COALESCE(cache_read_tokens, 0)) AS tokensIn, SUM(out_tokens) AS tokensOut,
      SUM(est_micros) AS micros, SUM(CASE WHEN est_micros IS NULL THEN 1 ELSE 0 END) AS unpriced
      FROM usage_messages WHERE chat_id = ? AND helper_id IS NOT NULL GROUP BY helper_id`).all(chatId) as Array<Omit<UsageHelperRow, 'estUsd'> & { micros: number | null; unpriced: number }>;
    return rows.map(({ micros, unpriced, ...r }) => ({ ...r, estUsd: micros !== null && unpriced === 0 ? micros / UNITS.million : null }));
  }

  /**
   * The Usage tab's one question. The answer is kept for `cacheMs` and dropped at once when a reply is written (the ledger's revision moves), so a page
   * that asks again (a refresh, a second window) does not read a lifetime of replies twice.
   */
  async activity(p: UsageLedgerActivityParams): Promise<UsageLedgerActivity> {
    const k = JSON.stringify(p);
    const rev = this.d.ledger.revision();
    const now = this.d.now();
    const hit = this.#kept.get(k);
    if (hit && hit.rev === rev && now - hit.at < USAGE_LEDGER_STORE.activity.cacheMs) return hit.value;
    const value = await ledgerActivity({ db: this.d.ledger.db, now: this.d.now, ...this.d.activity }, p);
    if (this.d.ledger.revision() === rev) {
      this.#kept.delete(k);
      this.#kept.set(k, { rev, at: now, value });
      while (this.#kept.size > USAGE_LEDGER_STORE.activity.cacheEntries) this.#kept.delete(this.#kept.keys().next().value!);
    }
    return value;
  }

  resets(p: UsageResetsParams): UsageResetRow[] { return this.d.resets.list(p); }

  async health(): Promise<UsageLedgerHealth> {
    const h = await this.d.ledger.health();
    const a = this.d.archive.stats();
    return {
      enabled: this.d.ledger.enabled(), rows: h.rows, bySource: h.bySource, byAgent: h.byAgent, firstRowAt: h.firstRowAt, lastLiveRowAt: h.lastLiveRowAt,
      lastFileScanAt: this.d.scan.lastScanAt(), fileScanRunning: this.d.scan.running(), backfillDone: this.d.scan.backfillDone(), filesRead: this.d.scan.filesRead(),
      linesTooLong: this.d.scan.linesTooLong(), resetRows: this.d.resets.count(),
      archive: {
        on: this.d.archiveOn(), files: a.files, bytes: a.bytes, capBytes: Math.round(this.d.archive.capBytes()), capReached: this.d.archive.capReached(),
        line: this.d.archive.capLine(), lastRunAt: this.d.archive.lastRunAt(),
      },
    };
  }

  /** The per-reply ledger as JSON lines in the Downloads folder (beside the older export). Ids and numbers only. */
  async exportMessages(): Promise<{ path: string; rows: number }> {
    const dir = this.d.exportDir();
    mkdirSync(dir, { recursive: true });
    const stamp = new Date(this.d.now()).toISOString().replace(/[:.]/g, '-').slice(0, USAGE_LEDGER.exportStampChars);
    const path = join(dir, `usage-messages-${stamp}.jsonl`);
    writeFileSync(path, '', { mode: DATA_PERMISSIONS.fileMode });
    const rows = await this.d.ledger.exportRows((chunk) => { appendFileSync(path, chunk); });
    return { path, rows };
  }

  /** Reset clears the per-reply ledger and the reset rows. The archive of chat files and the reader's place in each file stay (Reset never deletes the archive). */
  async reset(): Promise<number> { const n = (await this.d.ledger.reset()) + this.d.resets.reset(); this.d.rollup?.start(0); return n; }
}
