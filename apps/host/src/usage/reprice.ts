import { USAGE_LEDGER_STORE, USAGE_PRICES } from '@idx/protocol/config-usage-ledger';
import type { MessageLedger } from './message-ledger.js';

/**
 * IDX-1985: stored estimates follow the price table. An update that brings new prices prices the older replies again, a small piece of ids at a
 * time, so past days put themselves right. Never at host start itself. The place reached is kept per price version, so it resumes after a quit
 * and later starts only look at newer ids (which also catches rows an older build wrote after a rollback).
 */

const W = USAGE_LEDGER_STORE.work;
const KEY = 'usage:reprice';

export interface RepriceDeps {
  ledger: MessageLedger;
  log: (msg: string, err?: unknown) => void;
  /** The Mac is busy: wait longer between pieces. */
  busy?: (() => boolean) | undefined;
}

export class Reprice {
  #timer: ReturnType<typeof setTimeout> | undefined;
  #stopped = false;

  constructor(private readonly d: RepriceDeps) {}

  start(afterMs: number = W.firstMs): void {
    if (this.#stopped || this.#timer) return;
    this.#timer = setTimeout(() => { void this.run().catch((e: unknown) => { this.d.log('usage reprice failed', e); }); }, afterMs);
    this.#timer.unref?.();
  }

  stop(): void { this.#stopped = true; if (this.#timer) clearTimeout(this.#timer); }

  /** One piece. Returns true when every id has been looked at. */
  step(): boolean {
    const db = this.d.ledger.db;
    const held = db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY) as { value: string } | undefined;
    let at: { version?: string; upto?: number } = {};
    try { at = JSON.parse(held?.value ?? '{}') as typeof at; } catch { /* start over */ }
    const top = (db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM usage_messages').get() as { m: number }).m;
    const lo = at.version === USAGE_PRICES.version ? Math.min(at.upto ?? 0, top) : 0;
    const hi = Math.min(lo + W.batchRows, top);
    this.d.ledger.reprice(lo, hi);
    const next = JSON.stringify({ version: USAGE_PRICES.version, upto: hi });
    if (held?.value !== next) db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(KEY, next);
    return hi >= top;
  }

  async run(): Promise<void> {
    while (!this.#stopped && this.d.ledger.db.open) {
      if (this.step()) return;
      await new Promise((r) => { setTimeout(r, this.d.busy?.() ? W.busyPauseMs : W.pauseMs); });
    }
  }
}
