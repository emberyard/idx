import { FRECENCY, frecencyNow, frecencyUrlKey, type FrecencyKind } from '@idx/protocol/config-frecency';
import type { Db } from '../db/database.js';

interface Row { key: string; score: number; last_ts: number }

/**
 * IDX-539: frecency. One row per thing opened in `frecency` (migration v39): a score that halves every `FRECENCY.halfLifeDays` and gains 1
 * per open. Local only; ids, paths and page addresses without query, never content. It records and answers only while Labs ▸ Frecency
 * allows it (Off: nothing is written and `scores` is empty, but nothing is deleted either; `forget` is the one deletion). A write that
 * fails is logged and dropped: this must never break opening a chat.
 */
export class FrecencyService {
  private readonly lastSeen = new Map<string, number>();

  constructor(private readonly d: {
    db: Db;
    now: () => number;
    /** `labs.allows(FRECENCY.labId, { projectId })`. */
    allows: (projectId: string | null) => boolean;
    /** Whether the switch is anything but Off (reads need no project). */
    on: () => boolean;
    log: (msg: string, err?: unknown) => void;
  }) {}

  record(kind: FrecencyKind, rawKey: string, projectId?: string): void {
    const key = kind === 'url' ? frecencyUrlKey(rawKey) : rawKey.slice(0, FRECENCY.keyMaxChars);
    if (!key) return;
    const owner = kind === 'project' ? key : projectId ?? null;
    if (!this.d.allows(owner)) return;
    const now = this.d.now();
    const id = `${kind}\u0000${key}`;
    const prev = this.lastSeen.get(id);
    if (prev !== undefined && now - prev < FRECENCY.minGapMs) return;
    this.lastSeen.set(id, now);
    try {
      const row = this.d.db.prepare('SELECT score, last_ts FROM frecency WHERE kind = ? AND key = ?').get(kind, key) as { score: number; last_ts: number } | undefined;
      const score = (row ? frecencyNow(row.score, row.last_ts, now) : 0) + 1;
      this.d.db.prepare(`INSERT INTO frecency (kind, key, score, hits, first_ts, last_ts) VALUES (?, ?, ?, 1, ?, ?)
        ON CONFLICT(kind, key) DO UPDATE SET score = excluded.score, hits = hits + 1, last_ts = excluded.last_ts`).run(kind, key, score, now, now);
      this.prune(kind);
    } catch (err) { this.d.log('frecency write failed', err); }
  }

  /** The decayed scores of one kind, best first. Off: empty. */
  scores(kind: FrecencyKind, limit: number = FRECENCY.scoresMax): { scores: Array<{ key: string; score: number }>; total: number } {
    if (!this.d.on()) return { scores: [], total: 0 };
    const now = this.d.now();
    const rows = this.d.db.prepare('SELECT key, score, last_ts FROM frecency WHERE kind = ?').all(kind) as Row[];
    const scored = rows.map((r) => ({ key: r.key, score: frecencyNow(r.score, r.last_ts, now) })).sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
    return { scores: scored.slice(0, limit), total: rows.length };
  }

  count(): number { return (this.d.db.prepare('SELECT COUNT(*) AS n FROM frecency').get() as { n: number }).n; }

  /** The one deletion: clears every row (also while Off). */
  forget(): number {
    this.lastSeen.clear();
    return this.d.db.prepare('DELETE FROM frecency').run().changes;
  }

  private prune(kind: FrecencyKind): void {
    const n = (this.d.db.prepare('SELECT COUNT(*) AS n FROM frecency WHERE kind = ?').get(kind) as { n: number }).n;
    if (n <= FRECENCY.maxRowsPerKind + FRECENCY.pruneSlack) return;
    const now = this.d.now();
    const rows = this.d.db.prepare('SELECT key, score, last_ts FROM frecency WHERE kind = ?').all(kind) as Row[];
    const drop = rows.map((r) => ({ key: r.key, s: frecencyNow(r.score, r.last_ts, now) })).sort((a, b) => a.s - b.s).slice(0, n - FRECENCY.maxRowsPerKind);
    const del = this.d.db.prepare('DELETE FROM frecency WHERE kind = ? AND key = ?');
    this.d.db.transaction(() => { for (const r of drop) del.run(kind, r.key); })();
  }
}
