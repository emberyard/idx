import { USAGE_LEDGER_STORE } from '@idx/protocol/config-usage-ledger';
import type { Db } from '../db/database.js';
import { ROLLUP_COMPLETE, ROLLUP_FILL_CHAT, ROLLUP_FILL_DAY } from './usage-rollup-sql.js';

/**
 * IDX-1622: keeps the usage rollup (`usage_rollup_chat`, `usage_rollup_day`) complete. The triggers (migration v71) keep every row at or below `upto` in step;
 * this fills the rows above it, a chunk of reply ids at a time off the send path, and gives the turn back between chunks. Nothing here is a second source of
 * truth: the rollup can always be dropped and rebuilt from `usage_messages`. Reads (`ledger-activity.ts`) use it only when `ready()`.
 */

const R = USAGE_LEDGER_STORE.rollup;

export interface UsageRollupDeps {
  db: Db;
  now: () => number;
  log: (msg: string, err?: unknown) => void;
  /** The Mac is busy: wait longer between chunks. */
  busy?: (() => boolean) | undefined;
  /** For tests: how a turn is given back. */
  sleep?: ((ms: number) => Promise<void>) | undefined;
}

/** Is the rollup complete (it holds every row)? A database without the tables answers false. */
export function rollupReady(db: Db): boolean {
  try { return ((db.prepare('SELECT upto FROM usage_rollup_state WHERE id = 1').get() as { upto: number } | undefined)?.upto ?? 0) >= ROLLUP_COMPLETE; } catch { return false; }
}

/** Empties the rollup and marks it empty at 0 (so the triggers ignore every row until the fill has reached it). */
export function rollupMarkEmpty(db: Db): void {
  try {
    db.transaction(() => {
      db.exec('DELETE FROM usage_rollup_chat; DELETE FROM usage_rollup_day;');
      db.prepare('UPDATE usage_rollup_state SET upto = 0, built_at = NULL WHERE id = 1').run();
    })();
  } catch { /* a database without the tables has nothing to mark */ }
}

export class UsageRollup {
  #timer: ReturnType<typeof setTimeout> | undefined;
  #running = false;
  #stopped = false;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #fillChat;
  readonly #fillDay;

  constructor(private readonly d: UsageRollupDeps) {
    this.#sleep = d.sleep ?? ((ms) => new Promise((r) => { setTimeout(r, ms); }));
    this.#fillChat = d.db.prepare(ROLLUP_FILL_CHAT);
    this.#fillDay = d.db.prepare(ROLLUP_FILL_DAY);
  }

  ready(): boolean { return rollupReady(this.d.db); }
  running(): boolean { return this.#running; }

  /** Starts the fill after `startMs` (a no-op when the rollup is complete). Never at host start itself. */
  start(afterMs: number = R.startMs): void {
    if (this.#stopped || this.#timer || this.#running || this.ready()) return;
    this.#timer = setTimeout(() => { this.#timer = undefined; void this.fill().catch((e: unknown) => { this.d.log('usage rollup: fill failed', e); }); }, afterMs);
    this.#timer.unref?.();
  }

  stop(): void { this.#stopped = true; if (this.#timer) { clearTimeout(this.#timer); this.#timer = undefined; } }

  /** One chunk: the rows with id in (upto, upto + chunkIds]. Returns true when the rollup is now complete. A chunk is one transaction, so the state and the figures move together. */
  step(): boolean {
    const db = this.d.db;
    return db.transaction(() => {
      const st = db.prepare('SELECT upto FROM usage_rollup_state WHERE id = 1').get() as { upto: number } | undefined;
      if (!st) return true; // no tables: nothing to fill
      if (st.upto >= ROLLUP_COMPLETE) return true;
      const top = (db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM usage_messages').get() as { m: number }).m;
      const hi = Math.min(st.upto + R.chunkIds, top);
      if (hi > st.upto) { this.#fillChat.run({ lo: st.upto, hi }); this.#fillDay.run({ lo: st.upto, hi }); }
      const done = hi >= top;
      db.prepare('UPDATE usage_rollup_state SET upto = ?, built_at = ? WHERE id = 1').run(done ? ROLLUP_COMPLETE : hi, done ? this.d.now() : null);
      return done;
    })();
  }

  /** Fills until complete, in chunks, a turn given back after each. */
  async fill(): Promise<void> {
    if (this.#running || this.#stopped) return;
    this.#running = true;
    try {
      for (;;) {
        if (this.#stopped || !this.d.db.open) return;
        if (this.step()) return;
        await this.#sleep(this.d.busy?.() ? R.busyPauseMs : R.pauseMs);
      }
    } finally { this.#running = false; }
  }
}
