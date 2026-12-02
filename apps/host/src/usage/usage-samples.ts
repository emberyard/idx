import { DAY_MS, USAGE_SAMPLES, type UsageSampleSource } from '@idx/protocol/config';
import { USAGE_LEDGER_STORE } from '@idx/protocol/config-usage-ledger';
import type { UsageSample, UsageWindow } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';

export interface SamplesDeps {
  db: Db;
  now: () => number;
  /** Recording follows the one `usageTracking` switch (same as the usage ledger). */
  enabled: () => boolean;
  log: (msg: string, err?: unknown) => void;
  /** IDX-1595: a window's reset time moved forward (the window before it ended). The lasting record writes that window's row. */
  onRollover?: ((accountId: string, windowId: string) => void) | undefined;
}

interface Row { account_id: string; window_id: string; percent: number | null; resets_at: number | null; source: string; basis: string; measured_at: number }

/**
 * IDX-747 P1: every reading of an account's plan windows, kept. Local SQLite, ids and numbers only. A write that fails is logged and
 * dropped (a reading must never break a chat). A window with no figure in the report stores NULL, never 0.
 */
export class UsageSamples {
  constructor(private readonly d: SamplesDeps) {}

  /** Stores one row per window that carries a figure or a reset time. An identical figure seen within `dedupeMs` is stored once. Returns how many rows were written. */
  record(accountId: string, windows: readonly UsageWindow[], source: UsageSampleSource, measuredAt: number, basis: 'measured' | 'estimated' = 'measured'): number {
    if (!this.d.enabled()) return 0;
    let n = 0;
    const rolled: string[] = [];
    try {
      const last = this.d.db.prepare('SELECT percent, resets_at, measured_at FROM usage_samples WHERE account_id = ? AND window_id = ? ORDER BY measured_at DESC, id DESC LIMIT 1');
      const ins = this.d.db.prepare('INSERT INTO usage_samples (account_id, window_id, percent, resets_at, source, basis, measured_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const w of windows) {
        if (w.percent === undefined && w.resetsAt === undefined) continue;
        const prev = last.get(accountId, w.id) as { percent: number | null; resets_at: number | null; measured_at: number } | undefined;
        if (prev && prev.percent === (w.percent ?? null) && prev.resets_at === (w.resetsAt ?? null) && measuredAt - prev.measured_at < USAGE_SAMPLES.dedupeMs) continue;
        ins.run(accountId, w.id, w.percent ?? null, w.resetsAt ?? null, source, basis, measuredAt);
        n++;
        if (prev && prev.resets_at !== null && w.resetsAt !== undefined && w.resetsAt - prev.resets_at > USAGE_LEDGER_STORE.reset.sameWindowToleranceMs) rolled.push(w.id);
      }
    } catch (e) { this.d.log('usage samples: write failed', e); }
    for (const id of rolled) { try { this.d.onRollover?.(accountId, id); } catch (e) { this.d.log('usage samples: reset row failed', e); } }
    return n;
  }

  /** Oldest first, optionally one account and/or since a time. */
  list(opts: { accountId?: string | undefined; sinceMs?: number | undefined; limit?: number | undefined } = {}): UsageSample[] {
    const limit = Math.min(opts.limit ?? USAGE_SAMPLES.listMax, USAGE_SAMPLES.listMax);
    try {
      const rows = this.d.db.prepare(
        `SELECT * FROM (SELECT * FROM usage_samples WHERE (@acct IS NULL OR account_id = @acct) AND (@since IS NULL OR measured_at >= @since) ORDER BY measured_at DESC, id DESC LIMIT @lim) ORDER BY measured_at, id`,
      ).all({ acct: opts.accountId ?? null, since: opts.sinceMs ?? null, lim: limit }) as Row[];
      return rows.map((r): UsageSample => ({
        accountId: r.account_id, windowId: r.window_id,
        ...(r.percent !== null ? { percent: r.percent } : {}), ...(r.resets_at !== null ? { resetsAt: r.resets_at } : {}),
        source: r.source as UsageSampleSource, basis: r.basis as 'measured' | 'estimated', measuredAt: r.measured_at,
      }));
    } catch (e) { this.d.log('usage samples: read failed', e); return []; }
  }

  /** Drops samples older than `keepDays`. */
  prune(): number {
    try { return this.d.db.prepare('DELETE FROM usage_samples WHERE measured_at < ?').run(this.d.now() - USAGE_SAMPLES.keepDays * DAY_MS).changes; } catch (e) { this.d.log('usage samples: prune failed', e); return 0; }
  }

  /** Settings > Diagnostics > Reset. */
  reset(): number {
    try { return this.d.db.prepare('DELETE FROM usage_samples').run().changes; } catch { return 0; }
  }
}
