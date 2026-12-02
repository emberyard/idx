import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_PERMISSIONS, USAGE_LEDGER } from '@idx/protocol/config';
import type { UsageLedgerHealth, UsageResetRow, UsageResetsParams, UsageTotals, UsageTotalsParams } from '@idx/protocol/schemas';
import type { FileArchive } from './file-archive.js';
import type { FileScan } from './file-scan.js';
import type { MessageLedger } from './message-ledger.js';
import type { UsageResets } from './usage-resets.js';

/**
 * IDX-1595: the lasting usage record as the host's other services see it: totals, limit-reset history, health, export and reset. Wires the per-reply ledger,
 * the file reader, the archive and the reset rows; owns nothing of its own. The Activity page reads through these methods (typed, read-only, bounded).
 */
export interface LastingUsageDeps {
  ledger: MessageLedger;
  scan: FileScan;
  archive: FileArchive;
  resets: UsageResets;
  now: () => number;
  /** The Labs row `usage.archive` and the switch. */
  archiveOn: () => boolean;
  exportDir: () => string;
}

export class LastingUsage {
  constructor(private readonly d: LastingUsageDeps) {}

  start(): void { this.d.scan.start(); this.d.archive.start(); }
  stop(): void { this.d.scan.stop(); this.d.archive.stop(); }

  totals(p: UsageTotalsParams): Promise<UsageTotals> { return this.d.ledger.totals(p); }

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
  async reset(): Promise<number> { return (await this.d.ledger.reset()) + this.d.resets.reset(); }
}
