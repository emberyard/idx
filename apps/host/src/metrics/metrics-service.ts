import { OBSERVABILITY, type TimingName } from '@idx/protocol/config';
import { localDay, metricName, type MetricsWeek, type TimingStat } from '@idx/protocol/observability';
import type { Db } from '../db/database.js';


/**
 * IDX-67 local usage metrics (IDX-14 phase 1): per-day aggregate counters in the host database. Keys are fixed
 * names plus a safe tool / model / kind suffix (`metricName`); values are counts, tokens, dollars or milliseconds.
 * Never content: nothing here can hold prompt text, answers, paths or tool inputs.
 *
 * Timings are stored as four keys per name and day: `t.<name>.n`, `.sum`, `.max` and `.last` (the latest value).
 * The table is created here (IF NOT EXISTS) rather than in a numbered migration, so it never collides with another
 * branch's schema version.
 */
export class MetricsService {
  constructor(private readonly db: Db, private readonly now: () => number) {
    db.exec(`CREATE TABLE IF NOT EXISTS metrics_daily (
      day TEXT NOT NULL,
      key TEXT NOT NULL,
      value REAL NOT NULL DEFAULT 0,
      PRIMARY KEY (day, key)
    ) WITHOUT ROWID`);
  }

  /** Adds `n` to today's counter `key` (key parts after the first dot pass through `metricName`). */
  count(key: string, n = 1): void {
    if (!Number.isFinite(n) || n === 0) return;
    this.db.prepare(`INSERT INTO metrics_daily (day, key, value) VALUES (?, ?, ?)
      ON CONFLICT(day, key) DO UPDATE SET value = value + excluded.value`).run(localDay(this.now()), safeKey(key), n);
  }

  timing(name: TimingName, ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) return;
    const day = localDay(this.now());
    const v = Math.round(ms);
    this.db.transaction(() => {
      const add = this.db.prepare(`INSERT INTO metrics_daily (day, key, value) VALUES (?, ?, ?)
        ON CONFLICT(day, key) DO UPDATE SET value = value + excluded.value`);
      add.run(day, `t.${name}.n`, 1);
      add.run(day, `t.${name}.sum`, v);
      this.db.prepare(`INSERT INTO metrics_daily (day, key, value) VALUES (?, ?, ?)
        ON CONFLICT(day, key) DO UPDATE SET value = MAX(value, excluded.value)`).run(day, `t.${name}.max`, v);
      this.db.prepare(`INSERT INTO metrics_daily (day, key, value) VALUES (?, ?, ?)
        ON CONFLICT(day, key) DO UPDATE SET value = excluded.value`).run(day, `t.${name}.last`, v);
    })();
  }

  /** The last `days` days (oldest first, empty days included) and timing stats over them. */
  week(days: number = OBSERVABILITY.metrics.weekDays): MetricsWeek {
    const now = this.now();
    const dayList = Array.from({ length: days }, (_, i) => localDay(daysBefore(now, days - 1 - i)));
    const rows = this.db.prepare('SELECT day, key, value FROM metrics_daily WHERE day >= ? ORDER BY day').all(dayList[0]) as Array<{ day: string; key: string; value: number }>;
    const byDay = new Map(dayList.map((d) => [d, {} as Record<string, number>]));
    const t: Record<string, { n: number; sum: number; max: number; last: number | null; lastDay: string }> = {};
    for (const r of rows) {
      const values = byDay.get(r.day);
      if (!values) continue;
      const m = /^t\.([^.]+)\.(n|sum|max|last)$/.exec(r.key);
      if (!m) { values[r.key] = r.value; continue; }
      const s = (t[m[1]!] ??= { n: 0, sum: 0, max: 0, last: null, lastDay: '' });
      if (m[2] === 'n') s.n += r.value;
      else if (m[2] === 'sum') s.sum += r.value;
      else if (m[2] === 'max') s.max = Math.max(s.max, r.value);
      else if (r.day >= s.lastDay) { s.last = r.value; s.lastDay = r.day; }
    }
    const timings: Record<string, TimingStat> = {};
    for (const [name, s] of Object.entries(t)) timings[name] = { count: s.n, avgMs: s.n > 0 ? Math.round(s.sum / s.n) : 0, maxMs: s.max, lastMs: s.last };
    return { days: dayList.map((day) => ({ day, values: byDay.get(day) ?? {} })), timings };
  }

  /** Drops days older than the retention window (run at host start). */
  prune(retentionDays: number = OBSERVABILITY.metrics.retentionDays): number {
    const cutoff = localDay(daysBefore(this.now(), retentionDays));
    return this.db.prepare('DELETE FROM metrics_daily WHERE day < ?').run(cutoff).changes;
  }
}

/** The same local time `n` calendar days earlier (DST-safe: steps by date, never by 24 h). */
function daysBefore(now: number, n: number): number {
  const d = new Date(now);
  d.setDate(d.getDate() - n);
  return d.getTime();
}

/** `tools.<name>` / `tokens.in.<model>`: the first segment(s) are ours; the free-form tail is checked. */
function safeKey(key: string): string {
  const fixed = /^(tools|tokens\.in|tokens\.out|cost|chats\.started|prompts|turns|errors|first)\.(.+)$/.exec(key);
  if (fixed) return `${fixed[1]}.${metricName(fixed[2])}`;
  return /^[a-z][a-zA-Z.]{0,60}$/.test(key) ? key : 'other';
}
