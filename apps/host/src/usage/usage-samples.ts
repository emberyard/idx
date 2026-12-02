import { DAY_MS, USAGE_SAMPLES, type UsageSampleSource } from '@idx/protocol/config';
import { ACTIVITY_TABS } from '@idx/protocol/config-activity-tabs';
import type { ResetHistory } from '@idx/protocol/observability';
import type { UsageSample, UsageWindow } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';

export interface SamplesDeps {
  db: Db;
  now: () => number;
  /** Recording follows the one `usageTracking` switch (same as the usage ledger). */
  enabled: () => boolean;
  log: (msg: string, err?: unknown) => void;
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
    try {
      const last = this.d.db.prepare('SELECT percent, resets_at, measured_at FROM usage_samples WHERE account_id = ? AND window_id = ? ORDER BY measured_at DESC, id DESC LIMIT 1');
      const ins = this.d.db.prepare('INSERT INTO usage_samples (account_id, window_id, percent, resets_at, source, basis, measured_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const w of windows) {
        if (w.percent === undefined && w.resetsAt === undefined) continue;
        const prev = last.get(accountId, w.id) as { percent: number | null; resets_at: number | null; measured_at: number } | undefined;
        if (prev && prev.percent === (w.percent ?? null) && prev.resets_at === (w.resetsAt ?? null) && measuredAt - prev.measured_at < USAGE_SAMPLES.dedupeMs) continue;
        ins.run(accountId, w.id, w.percent ?? null, w.resetsAt ?? null, source, basis, measuredAt);
        n++;
      }
    } catch (e) { this.d.log('usage samples: write failed', e); }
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

  /**
   * ticket 1602: for every account and every weekly window that ENDED in the last `weeks` weeks, the share used at the last reading taken at or
   * before the reset. Two aggregate queries over the indexed table (bounded by the time window and `maxRows`); a reset time that moved by seconds
   * between readings is one week (bucketed to the hour). Read-only. A week with no reading has no row.
   */
  resetHistory(weeks: number = ACTIVITY_TABS.history.weeks): ResetHistory {
    const H = ACTIVITY_TABS.history;
    const now = this.d.now();
    const since = now - Math.max(1, weeks) * 7 * DAY_MS;
    const ids = H.windowIds;
    const where = `(window_id IN (${ids.map(() => '?').join(', ')}) OR window_id LIKE ? ESCAPE '\\')`;
    const args = [...ids, `%\\${H.windowSuffix}`];
    try {
      const last = this.d.db.prepare(
        `SELECT account_id, window_id, MAX(resets_at) AS resets_at, MAX(measured_at) AS at, CAST((resets_at + ?) / ? AS INTEGER) AS bucket
         FROM usage_samples
         WHERE ${where} AND resets_at IS NOT NULL AND resets_at < ? AND resets_at >= ? AND measured_at <= resets_at AND measured_at >= ? AND percent IS NOT NULL
         GROUP BY account_id, window_id, bucket ORDER BY resets_at DESC LIMIT ?`,
      ).all(Math.floor(H.bucketMs / 2), H.bucketMs, ...args, now, since, since - DAY_MS, H.maxRows) as Array<{ account_id: string; window_id: string; resets_at: number; at: number }>;
      const pick = this.d.db.prepare('SELECT percent FROM usage_samples WHERE account_id = ? AND window_id = ? AND measured_at = ? AND percent IS NOT NULL ORDER BY id DESC LIMIT 1');
      const rows: ResetHistory['rows'] = [];
      for (const r of last) {
        const p = pick.get(r.account_id, r.window_id, r.at) as { percent: number } | undefined;
        if (p) rows.push({ accountId: r.account_id, windowId: r.window_id, resetsAt: r.resets_at, usedPercent: Math.max(0, Math.min(100, Math.round(p.percent))), readAt: r.at });
      }
      const firstReadingAt: Record<string, number> = {};
      for (const f of this.d.db.prepare(`SELECT account_id, MIN(measured_at) AS first FROM usage_samples WHERE ${where} GROUP BY account_id`).all(...args) as Array<{ account_id: string; first: number }>) firstReadingAt[f.account_id] = f.first;
      return { rows, firstReadingAt, since };
    } catch (e) { this.d.log('usage samples: reset history failed', e); return { rows: [], firstReadingAt: {}, since }; }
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
