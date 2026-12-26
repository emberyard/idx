import { stat } from 'node:fs/promises';
import { CONTEXT_CHANGES } from '@idx/protocol/config';
import { ContextSnapshot, type ContextChangesView, type ContextMap } from '@idx/protocol/schemas';
import { diffContextSnapshots } from '@idx/protocol/context-changes';
import type { Db } from '../db/database.js';

/**
 * Ticket 757 slice 1. After a turn and after a compaction, store one context snapshot and keep the one before it.
 * Off the send path: a failure is logged and dropped. The Labs switch is read at the moment of the write.
 */

export interface ContextChangesDeps {
  db: Db;
  now: () => number;
  log: (msg: string, err?: unknown) => void;
  /** False when the switch is off or this project is outside Limited. */
  allowed(sessionId: string): boolean;
  /** Latest used/max the chat already stored, or null when the CLI reports none. */
  tokens(sessionId: string): { used: number; max: number } | null;
  /** The live breakdown, or null when the CLI has no process or reports no categories. */
  map(sessionId: string): Promise<ContextMap | null>;
  /** Memory-record ids, or null when that ledger cannot be read. */
  memoryIds(sessionId: string): string[] | null;
  /** Claude's latest compaction summary, or null. Never written into the transcript here. */
  summary(sessionId: string): Promise<string | null>;
  cli(sessionId: string): string | null;
}

interface Row { seq: number; json: string }

export class ContextChanges {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly reasons = new Map<string, 'turn' | 'compaction'>();
  dropped = 0;
  constructor(private readonly d: ContextChangesDeps) {}

  schedule(sessionId: string, reason: 'turn' | 'compaction'): void {
    try {
      const prev = this.reasons.get(sessionId);
      this.reasons.set(sessionId, prev === 'compaction' || reason === 'compaction' ? 'compaction' : 'turn');
      if (this.timers.has(sessionId)) return;
      const t = setTimeout(() => {
        this.timers.delete(sessionId);
        const why = this.reasons.get(sessionId) ?? 'turn';
        this.reasons.delete(sessionId);
        void this.take(sessionId, why);
      }, CONTEXT_CHANGES.debounceMs);
      t.unref?.();
      this.timers.set(sessionId, t);
    } catch (err) {
      this.drop(`scheduling a context snapshot of ${sessionId}`, err);
    }
  }

  dispose(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  /** The stored pair. Null when the switch does not allow this chat. */
  view(sessionId: string): ContextChangesView | null {
    if (!this.d.allowed(sessionId)) return null;
    const pair = this.read(sessionId);
    const current = pair.at(-1) ?? null;
    const previous = pair.length > 1 ? pair[pair.length - 2]! : null;
    return { current, previous, diff: current ? diffContextSnapshots(previous, current) : null };
  }

  /** Take a snapshot now. Never throws. */
  async take(sessionId: string, reason: 'turn' | 'compaction'): Promise<boolean> {
    try {
      if (!this.d.allowed(sessionId)) return false;
      const cli = this.d.cli(sessionId);
      if (!cli) return false;
      const map = await this.d.map(sessionId).catch(() => null);
      const tokens = this.d.tokens(sessionId);
      const breakdown = map && map.level === 'breakdown' && !map.waiting && map.slices.length > 0 ? map.slices : null;
      const files = breakdown ? await this.mtimes(breakdown.flatMap((s) => (s.key === 'rules' ? (s.items ?? []).map((i) => i.name) : []))) : null;
      // IDX-1834: the compaction summary is read from the chat's whole session file (a parse that froze the host on a chat with thousands of rows).
      // Only a compaction can change it, so an ordinary turn carries the last one forward instead of re-reading the file after every turn.
      let summary = reason === 'compaction' ? await this.d.summary(sessionId).catch(() => null) : (this.read(sessionId).at(-1)?.compactionSummary ?? null);
      if (summary && summary.length > CONTEXT_CHANGES.summaryMax) summary = summary.slice(0, CONTEXT_CHANGES.summaryMax);
      const snap = ContextSnapshot.parse({
        sessionId,
        at: this.d.now(),
        reason,
        cli,
        usedTokens: map?.usedTokens ?? tokens?.used ?? null,
        maxTokens: map?.maxTokens ?? tokens?.max ?? null,
        slices: breakdown ? breakdown.map((s) => ({ key: s.key, tokens: s.tokens, ...(s.items && s.items.length > 0 ? { items: s.items.map((i) => i.name) } : {}) })) : null,
        files,
        memoryIds: this.d.memoryIds(sessionId),
        compactionSummary: summary,
      });
      const json = JSON.stringify(snap);
      // `seq` is the primary key. Two snapshots in the same millisecond used to share it, and INSERT OR REPLACE dropped the earlier one.
      this.d.db.transaction(() => {
        const prev = this.d.db.prepare('SELECT MAX(seq) AS n FROM context_snapshots WHERE session_id = ?').get(sessionId) as { n: number | null };
        const seq = Math.max(snap.at, (prev.n ?? 0) + 1);
        this.d.db.prepare('INSERT OR REPLACE INTO context_snapshots (session_id, seq, json) VALUES (?, ?, ?)').run(sessionId, seq, json);
        this.d.db.prepare(`DELETE FROM context_snapshots WHERE session_id = ? AND seq NOT IN (
          SELECT seq FROM context_snapshots WHERE session_id = ? ORDER BY seq DESC LIMIT ?
        )`).run(sessionId, sessionId, CONTEXT_CHANGES.keep);
      })();
      return true;
    } catch (err) {
      this.drop(`the context snapshot of ${sessionId}`, err);
      return false;
    }
  }

  private read(sessionId: string): ContextSnapshot[] {
    const rows = this.d.db.prepare('SELECT seq, json FROM context_snapshots WHERE session_id = ? ORDER BY seq').all(sessionId) as Row[];
    const out: ContextSnapshot[] = [];
    for (const r of rows) {
      try {
        const parsed = ContextSnapshot.safeParse(JSON.parse(r.json));
        if (parsed.success) out.push(parsed.data);
      } catch { /* a bad row is skipped; it stays on disk */ }
    }
    return out;
  }

  private async mtimes(paths: string[]): Promise<{ path: string; mtimeMs: number | null }[]> {
    const out: { path: string; mtimeMs: number | null }[] = [];
    for (const path of [...new Set(paths)].slice(0, CONTEXT_CHANGES.fileStatCap)) {
      if (!path.startsWith('/')) { out.push({ path, mtimeMs: null }); continue; }
      try { out.push({ path, mtimeMs: Math.round((await stat(path)).mtimeMs) }); } catch { out.push({ path, mtimeMs: null }); }
    }
    return out;
  }

  private drop(what: string, err: unknown): void {
    this.dropped += 1;
    this.d.log(`${what} failed; dropped (the chat is not affected)`, err);
  }
}
