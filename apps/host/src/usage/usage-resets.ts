import { USAGE_LEDGER_STORE } from '@idx/protocol/config-usage-ledger';
import { USAGE_STRIP } from '@idx/protocol/config';
import type { UsageResetRow, UsageResetsParams } from '@idx/protocol/schemas';
import { section } from '../health/loop-watch.js';
import type { Db } from '../db/database.js';

/**
 * IDX-1595: one row per account per plan window at every reset: the last percent read BEFORE the reset, when, how many readings, and a flag when that last reading
 * was more than an hour before the reset ("at least"), so a future audit can see how much of each limit was left unused. Written when the usage readings show a
 * window rolled over (`onRollover`, called by `UsageSamples.record`), and rebuilt from the stored readings (`sweep`, also the backfill). Unknown stays unknown: a window
 * whose readings carried no percent has `lastPercent: null`, never 0. Ids and numbers only.
 */

export interface ResetsDeps {
  db: Db;
  now: () => number;
  /** The one `usageTracking` switch: Off writes nothing. */
  enabled: () => boolean;
  log: (msg: string, err?: unknown) => void;
}

interface Sample { percent: number | null; resets_at: number | null; measured_at: number }
interface Cluster { resetAt: number; lastPercent: number | null; lastReadAt: number | null; readings: number }

const R = USAGE_LEDGER_STORE.reset;
const MAX_SAMPLES = 5000;
/** Ticket 1998: readings read per step of the sliced sweep; a step on a cold file stays well under 50 ms. */
const SLICE = 150;

/** Groups one window's readings (oldest first) into the windows they belong to. Readings with no reset time join the open window that is still running at their time. */
export function clusterWindows(samples: readonly Sample[]): Cluster[] {
  const out: Cluster[] = [];
  const add = (c: Cluster, s: Sample): void => {
    c.readings++;
    if (s.resets_at !== null && s.resets_at > c.resetAt) c.resetAt = s.resets_at;
    if (s.percent !== null && s.measured_at <= c.resetAt + R.sameWindowToleranceMs && (c.lastReadAt === null || s.measured_at >= c.lastReadAt)) { c.lastPercent = s.percent; c.lastReadAt = s.measured_at; }
  };
  for (const s of samples) {
    const last = out[out.length - 1];
    if (s.resets_at !== null) {
      if (last && Math.abs(s.resets_at - last.resetAt) <= R.sameWindowToleranceMs) { add(last, s); continue; }
      const c: Cluster = { resetAt: s.resets_at, lastPercent: null, lastReadAt: null, readings: 0 };
      out.push(c); add(c, s);
    } else if (last && s.measured_at <= last.resetAt) add(last, s);
  }
  return out;
}

export class UsageResets {
  constructor(private readonly d: ResetsDeps) {}

  /** A window's reset time moved forward: the previous window ended. Writes every closed window of that account and window (idempotent). */
  onRollover(accountId: string, windowId: string): number { return this.#window(accountId, windowId, 'live'); }

  /** Every closed window of every stored reading, a few windows per call (so the caller can pause between). Returns rows written. */
  sweep(): number {
    if (!this.d.enabled()) return 0;
    let n = 0;
    try {
      const pairs = this.d.db.prepare('SELECT DISTINCT account_id AS a, window_id AS w FROM usage_samples').all() as Array<{ a: string; w: string }>;
      for (const p of pairs) n += this.#window(p.a, p.w, 'backfill');
    } catch (e) { this.d.log('usage resets: sweep failed', e); }
    return n;
  }

  /** Ticket 1998: the same sweep with the host's thread given back between steps (all at once it held it for seconds on a cold file). */
  async sweepSliced(): Promise<number> {
    if (!this.d.enabled() || this.#sweeping) return 0;
    this.#sweeping = true;
    const pause = (): Promise<void> => new Promise((r) => { setImmediate(r); });
    let n = 0;
    try {
      // One pair at a time off the (account, window, time) index: a DISTINCT over every reading was one long step of its own.
      const after = this.d.db.prepare('SELECT account_id AS a, window_id AS w FROM usage_samples WHERE (account_id, window_id) > (?, ?) ORDER BY account_id, window_id LIMIT 1');
      const page = this.d.db.prepare('SELECT id, percent, resets_at, measured_at FROM usage_samples WHERE account_id = ? AND window_id = ? AND (measured_at, id) > (?, ?) ORDER BY measured_at, id LIMIT ?');
      type Pair = { a: string; w: string };
      for (let p = after.get('', '') as Pair | undefined; p !== undefined; p = after.get(p.a, p.w) as Pair | undefined) {
        const samples: Array<Sample & { id: number }> = [];
        let at = Number.MIN_SAFE_INTEGER;
        let id = 0;
        for (;;) {
          await pause();
          if (!this.d.db.open) return n;
          const rows = section('usage resets sweep: read', () => page.all(p.a, p.w, at, id, Math.min(SLICE, MAX_SAMPLES - samples.length))) as Array<Sample & { id: number }>;
          for (const r of rows) samples.push(r);
          if (rows.length < SLICE || samples.length >= MAX_SAMPLES) break;
          at = rows.at(-1)!.measured_at;
          id = rows.at(-1)!.id;
        }
        await pause();
        n += section('usage resets sweep: save', () => this.#write(p.a, p.w, samples, 'backfill'));
      }
    } catch (e) { this.d.log('usage resets: sweep failed', e); } finally { this.#sweeping = false; }
    return n;
  }

  #sweeping = false;

  #window(accountId: string, windowId: string, source: 'live' | 'backfill'): number {
    if (!this.d.enabled()) return 0;
    try {
      const rows = this.d.db.prepare('SELECT percent, resets_at, measured_at FROM usage_samples WHERE account_id = ? AND window_id = ? ORDER BY measured_at, id LIMIT ?').all(accountId, windowId, MAX_SAMPLES) as Sample[];
      return this.#write(accountId, windowId, rows, source);
    } catch (e) { this.d.log('usage resets: read failed', e); return 0; }
  }

  #write(accountId: string, windowId: string, rows: readonly Sample[], source: 'live' | 'backfill'): number {
    try {
      const now = this.d.now();
      const len = USAGE_STRIP.windowMs[windowId];
      const ins = this.d.db.prepare('INSERT OR IGNORE INTO usage_resets (account_id, window_id, reset_at, window_start, last_percent, last_read_at, readings, at_least, source, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)');
      let n = 0;
      this.d.db.transaction(() => {
        for (const c of clusterWindows(rows)) {
          if (c.resetAt > now) continue; // still running
          const atLeast = c.lastPercent !== null && c.lastReadAt !== null && c.resetAt - c.lastReadAt > R.atLeastAfterMs;
          n += ins.run(accountId, windowId, c.resetAt, len === undefined ? null : c.resetAt - len, c.lastPercent, c.lastReadAt, c.readings, atLeast ? 1 : 0, source, now).changes;
        }
      })();
      return n;
    } catch (e) { this.d.log('usage resets: write failed', e); return 0; }
  }

  list(p: UsageResetsParams = {}): UsageResetRow[] {
    const limit = Math.min(p.limit ?? R.listLimit, USAGE_LEDGER_STORE.maxResets);
    try {
      const rows = this.d.db.prepare(`SELECT * FROM usage_resets WHERE (@acct IS NULL OR account_id = @acct) AND (@win IS NULL OR window_id = @win) AND (@since IS NULL OR reset_at >= @since)
        ORDER BY reset_at DESC, account_id, window_id LIMIT @lim`).all({ acct: p.accountId ?? null, win: p.windowId ?? null, since: p.sinceMs ?? null, lim: limit }) as Array<Record<string, unknown>>;
      return rows.map((r) => ({
        accountId: String(r['account_id']), windowId: String(r['window_id']), windowStart: (r['window_start'] as number | null) ?? null, resetAt: Number(r['reset_at']),
        lastPercent: (r['last_percent'] as number | null) ?? null, lastReadAt: (r['last_read_at'] as number | null) ?? null, readings: Number(r['readings']),
        atLeast: r['at_least'] === 1, source: r['source'] === 'live' ? 'live' : 'backfill',
      }));
    } catch (e) { this.d.log('usage resets: read failed', e); return []; }
  }

  count(): number { try { return (this.d.db.prepare('SELECT COUNT(*) AS n FROM usage_resets').get() as { n: number }).n; } catch { return 0; } }

  reset(): number { try { return this.d.db.prepare('DELETE FROM usage_resets').run().changes; } catch { return 0; } }
}
