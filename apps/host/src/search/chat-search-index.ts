import { matchExpression, parseSearchQuery, SEARCH } from '@idx/protocol/config';

export { matchExpression, parseSearchQuery };
import type { SearchIndexStatus, SessionSearchHit } from '@idx/protocol/schemas';
import { hideSecrets } from '@idx/protocol/secret-mask';
import type { Db } from '../db/database.js';

/**
 * IDX-700: full-text index over everything said in IDX chats (all CLIs, archived chats too): user and assistant TEXT parts,
 * never tool output. SQLite FTS5 inside idx.db (tables `chat_fts` + `chat_fts_map`, migration v30), so it never leaves the Mac
 * and rides the normal backup. Kept current by database triggers on `messages` (insert, update, delete, cascade), so no write
 * path can forget it; filled once for past messages by `startBackfill`, in short chunks that give the event loop back between
 * steps (the host's RPC and the UI never wait on it). The switch lives in `search_state.enabled`.
 */

/** The text of a message, as SQL over a `parts` JSON column: its text parts, one per line. */
export const TEXT_OF_PARTS = (parts: string): string =>
  `CASE WHEN json_valid(${parts}) THEN (SELECT group_concat(j.value ->> '$.text', char(10)) FROM json_each(${parts}) j WHERE j.value ->> '$.type' = 'text') END`;

const MARK_OPEN = '\u0001';
const MARK_CLOSE = '\u0002';

interface StateRow { enabled: number; backfilled: number; cursor: number }
interface HitRow { message_id: string; session_id: string; role: string; ts: number; project_id: string; kind: string; snip: string }

export class ChatSearchIndex {
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** Bumped by every rebuild / switch change, so a step scheduled earlier knows it is stale. */
  private generation = 0;
  private total = 0;
  private building = false;
  private stopped = false;

  constructor(private readonly db: Db, private readonly opts: { chunkRows?: number; pauseMs?: number; delayMs?: number } = {}) {
    // Ticket 1909: for this file's own statements only. The triggers in the database never use it, so any other program can still write the file.
    db.function('idx_hide', { deterministic: true }, (t: unknown) => (typeof t === 'string' ? hideSecrets(t) : t));
  }

  private state(): StateRow {
    return this.db.prepare('SELECT enabled, backfilled, cursor FROM search_state WHERE id = 1').get() as StateRow;
  }

  status(): SearchIndexStatus {
    const st = this.state();
    // IDX-716: rows of chats started elsewhere (`outside|…`) are not IDX messages: they never count toward "N of M indexed".
    const indexed = (this.db.prepare("SELECT COUNT(*) AS n FROM chat_fts_map WHERE message_id < 'outside|' OR message_id >= 'outside}'").get() as { n: number }).n;
    if (!st.enabled) return { enabled: false, state: 'off', indexed: 0, total: 0 };
    const building = !st.backfilled;
    return { enabled: true, state: building ? 'building' : 'ready', indexed, total: building ? Math.max(this.total, indexed) : indexed };
  }

  /** True when a query can be answered from the index alone (switch on and the first fill is complete). */
  ready(): boolean {
    const st = this.state();
    return st.enabled === 1 && st.backfilled === 1;
  }

  /** Starts (or resumes) filling the index with past messages, once, in the background. Safe to call again. */
  startBackfill(opts: { immediate?: boolean } = {}): void {
    if (this.stopped) return;
    const st = this.state();
    if (!st.enabled || st.backfilled || this.building) return;
    this.building = true;
    const gen = this.generation;
    this.total = (this.db.prepare(`SELECT COUNT(*) AS n FROM messages WHERE role IN ('user', 'assistant') AND parent_tool_use_id IS NULL`).get() as { n: number }).n;
    this.schedule(gen, opts.immediate ? 0 : this.opts.delayMs ?? SEARCH.index.startDelayMs);
  }

  private schedule(gen: number, ms: number): void {
    this.timer = setTimeout(() => { this.timer = null; this.step(gen); }, ms);
    this.timer.unref?.();
  }

  private step(gen: number): void {
    if (this.stopped || gen !== this.generation) return;
    try {
      const done = this.fillChunk();
      if (done) { this.building = false; return; }
    } catch {
      // A failed chunk (a locked database, a bad row) retries after a longer pause; the index just stays "building".
      this.schedule(gen, this.opts.pauseMs === undefined ? SEARCH.index.retryPauseMs : Math.max(this.opts.pauseMs, 1));
      return;
    }
    this.schedule(gen, this.opts.pauseMs ?? SEARCH.index.chunkPauseMs);
  }

  /** One short transaction: indexes the next `chunkRows` eligible messages. Returns true when nothing is left. */
  fillChunk(): boolean {
    const chunk = this.opts.chunkRows ?? SEARCH.index.chunkRows;
    const db = this.db;
    return db.transaction((): boolean => {
      const st = this.state();
      if (!st.enabled) return true;
      const hi = (db.prepare(`SELECT MAX(rid) AS hi FROM (SELECT rowid AS rid FROM messages
        WHERE rowid > ? AND role IN ('user', 'assistant') AND parent_tool_use_id IS NULL ORDER BY rowid LIMIT ?)`).get(st.cursor, chunk) as { hi: number | null }).hi;
      if (hi === null) {
        db.prepare('UPDATE search_state SET backfilled = 1, updated_at = ? WHERE id = 1').run(Date.now());
        return true;
      }
      const before = (db.prepare('SELECT COALESCE(MAX(rowid), 0) AS m FROM chat_fts').get() as { m: number }).m;
      db.prepare(`INSERT INTO chat_fts (text, message_id, session_id, role, ts)
        SELECT idx_hide(t), id, session_id, role, ts FROM (
          SELECT m.id, m.session_id, m.role, m.ts, ${TEXT_OF_PARTS('m.parts')} AS t FROM messages m
          WHERE m.rowid > @cursor AND m.rowid <= @hi AND m.role IN ('user', 'assistant') AND m.parent_tool_use_id IS NULL
            AND NOT EXISTS (SELECT 1 FROM chat_fts_map x WHERE x.message_id = m.id)
        ) WHERE t IS NOT NULL AND t <> ''`).run({ cursor: st.cursor, hi });
      db.prepare('INSERT OR REPLACE INTO chat_fts_map (message_id, doc) SELECT message_id, rowid FROM chat_fts WHERE rowid > ?').run(before);
      db.prepare('UPDATE search_state SET cursor = ?, updated_at = ? WHERE id = 1').run(hi, Date.now());
      return false;
    })();
  }

  /** Runs the whole backfill now, in the caller's thread (tests, and a Rebuild that must finish). */
  fillAll(): void {
    while (!this.fillChunk()) { /* chunked transactions, one after the other */ }
    this.building = false;
  }

  setEnabled(enabled: boolean): SearchIndexStatus {
    this.generation++;
    this.building = false;
    this.clearTimer();
    this.clear(enabled ? 1 : 0);
    if (enabled) this.startBackfill({ immediate: true });
    return this.status();
  }

  rebuild(): SearchIndexStatus {
    this.generation++;
    this.building = false;
    this.clearTimer();
    this.clear();
    this.startBackfill({ immediate: true });
    return this.status();
  }

  /** Empty the index and reset the backfill flag in one transaction, so a crash cannot leave an empty index marked ready. */
  private clear(enabled?: number): void {
    const now = Date.now();
    this.db.transaction(() => {
      this.db.exec('DELETE FROM chat_fts; DELETE FROM chat_fts_map;');
      if (enabled === undefined) {
        this.db.prepare('UPDATE search_state SET backfilled = 0, cursor = 0, updated_at = ? WHERE id = 1').run(now);
      } else {
        this.db.prepare('UPDATE search_state SET enabled = ?, backfilled = 0, cursor = 0, updated_at = ? WHERE id = 1').run(enabled, now);
      }
    })();
    this.epoch++;
  }

  /**
   * Ticket 1909: runs `write` (which stores rows of `messages`) with the index triggers quiet, then indexes `rows` itself with secrets hidden,
   * all in one transaction. The triggers index a message's words as they are; this is the way for words that hold a password. `rows` are read
   * after the write. A throw undoes everything.
   */
  hidden<T>(write: () => T, rows: { ids: readonly string[] } | { sessionId: string }): T {
    const db = this.db;
    return db.transaction((): T => {
      if (!this.enabled()) return write();
      db.prepare('UPDATE search_state SET enabled = 0 WHERE id = 1').run();
      const out = write();
      db.prepare('UPDATE search_state SET enabled = 1 WHERE id = 1').run();
      const index = (where: string, arg: string): void => {
        db.prepare(`DELETE FROM chat_fts WHERE rowid IN (SELECT x.doc FROM chat_fts_map x JOIN messages m ON m.id = x.message_id WHERE ${where})`).run(arg);
        const before = (db.prepare('SELECT COALESCE(MAX(rowid), 0) AS m FROM chat_fts').get() as { m: number }).m;
        db.prepare(`INSERT INTO chat_fts (text, message_id, session_id, role, ts)
          SELECT idx_hide(t), id, session_id, role, ts FROM (SELECT m.id, m.session_id, m.role, m.ts, ${TEXT_OF_PARTS('m.parts')} AS t FROM messages m
            WHERE ${where} AND m.role IN ('user', 'assistant') AND m.parent_tool_use_id IS NULL ORDER BY m.rowid) WHERE t IS NOT NULL AND t <> ''`).run(arg);
        db.prepare('INSERT OR REPLACE INTO chat_fts_map (message_id, doc) SELECT message_id, rowid FROM chat_fts WHERE rowid > ?').run(before);
      };
      if ('sessionId' in rows) index('m.session_id = ?', rows.sessionId);
      else for (const id of rows.ids) index('m.id = ?', id);
      return out;
    })();
  }

  /** IDX-716: bumped whenever the index is emptied (switch, Rebuild), so the outside-chat indexer knows to put its rows back. */
  epoch = 0;

  /** IDX-716: the switch (Settings > Data). Outside rows are written only while it is on. */
  enabled(): boolean { return this.state().enabled === 1; }

  /**
   * IDX-716: the text of one chat started elsewhere, under the key `outside|<projectId>|<cli>|<id>` (its `session_id` in the index; it
   * joins no IDX chat, so the normal search never returns it and an older build ignores it). Replaces what the key held. Each row is
   * also in `chat_fts_map` (`<key>|<n>`) so it is found and dropped without a scan. No-op while the switch is off.
   */
  putOutside(key: string, docs: ReadonlyArray<{ text: string; role: 'user' | 'assistant'; ts: number }>): void {
    if (!this.enabled()) return;
    const db = this.db;
    db.transaction(() => {
      this.dropOutsideRows(key);
      const ins = db.prepare('INSERT INTO chat_fts (text, message_id, session_id, role, ts) VALUES (?, ?, ?, ?, ?)');
      const map = db.prepare('INSERT OR REPLACE INTO chat_fts_map (message_id, doc) VALUES (?, ?)');
      docs.forEach((d, i) => {
        if (!d.text.trim()) return;
        const mid = `${key}|${i}`;
        const r = ins.run(hideSecrets(d.text), mid, key, d.role, d.ts);
        map.run(mid, Number(r.lastInsertRowid));
      });
    })();
  }

  /** IDX-1132: one row per chat for its summary and tags, replaced on each update. */
  indexSmart(sessionId: string, text: string, ts: number): void {
    const mid = `smart:${sessionId}`;
    this.db.prepare('DELETE FROM chat_fts WHERE rowid IN (SELECT doc FROM chat_fts_map WHERE message_id = ?)').run(mid);
    this.db.prepare('DELETE FROM chat_fts_map WHERE message_id = ?').run(mid);
    const body = hideSecrets(text.trim());
    if (!body || !this.enabled()) return;
    const r = this.db.prepare('INSERT INTO chat_fts (text, message_id, session_id, role, ts) VALUES (?, ?, ?, ?, ?)').run(body, mid, sessionId, 'assistant', ts);
    this.db.prepare('INSERT OR REPLACE INTO chat_fts_map (message_id, doc) VALUES (?, ?)').run(mid, Number(r.lastInsertRowid));
  }

  dropOutside(key: string): void {
    this.db.transaction(() => { this.dropOutsideRows(key); })();
  }

  /**
   * IDX-1555: removes up to `max` outside rows whose key starts with `prefix` (their `chat_fts_map` entries too) in one small transaction;
   * returns how many were removed. A caller loops with a pause until it returns less than `max`.
   */
  dropOutsideChunk(prefix: string, max: number): number {
    return this.db.transaction((): number => {
      const rows = this.db.prepare('SELECT message_id AS id, doc FROM chat_fts_map WHERE message_id >= ? AND message_id < ? LIMIT ?').all(prefix, `${prefix}￿`, max) as Array<{ id: string; doc: number }>;
      const delFts = this.db.prepare('DELETE FROM chat_fts WHERE rowid = ?');
      const delMap = this.db.prepare('DELETE FROM chat_fts_map WHERE message_id = ?');
      for (const r of rows) { delFts.run(r.doc); delMap.run(r.id); }
      return rows.length;
    })();
  }

  private dropOutsideRows(key: string): void {
    const lo = `${key}|`;
    const hi = `${key}|￿`;
    this.db.prepare('DELETE FROM chat_fts WHERE rowid IN (SELECT doc FROM chat_fts_map WHERE message_id >= ? AND message_id < ?)').run(lo, hi);
    this.db.prepare('DELETE FROM chat_fts_map WHERE message_id >= ? AND message_id < ?').run(lo, hi);
  }

  /** IDX-716: ranked hits among chats started elsewhere only (the caller filters by project, CLI and the Labs switch). */
  searchOutside(rawQuery: string, opts: { prefix: string; limit: number }): Array<{ key: string; messageId: string; role: 'user' | 'assistant'; ts: number; hit: Pick<SessionSearchHit, 'snippet' | 'matchStart' | 'matchLength' | 'matches'> }> {
    const match = matchExpression(parseSearchQuery(rawQuery).text);
    if (!match || !this.enabled()) return [];
    const rows = this.db.prepare(`SELECT message_id, session_id, role, ts, snippet(chat_fts, 0, char(1), char(2), '…', @tokens) AS snip
      FROM chat_fts WHERE chat_fts MATCH @match AND session_id >= @lo AND session_id < @hi ORDER BY bm25(chat_fts), ts DESC LIMIT @limit`)
      .all({ match, tokens: SEARCH.index.snippetTokens, lo: opts.prefix, hi: `${opts.prefix}￿`, limit: opts.limit }) as Array<{ message_id: string; session_id: string; role: string; ts: number; snip: string }>;
    return rows.map((r) => {
      const h = toHit({ ...r, project_id: '', kind: 'claude' });
      return { key: r.session_id, messageId: r.message_id, role: r.role === 'user' ? 'user' : 'assistant', ts: r.ts, hit: { snippet: h.snippet, matchStart: h.matchStart, matchLength: h.matchLength, matches: h.matches } };
    });
  }

  private clearTimer(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
  }

  stop(): void {
    this.stopped = true;
    this.generation++;
    this.clearTimer();
  }

  /**
   * Ranked hits (bm25, best first), with a snippet around the match and every match inside it marked. Filters: `in:` (project
   * name contains) and `cli:` (chat kind). Archived chats are included (a thing you said is yours).
   */
  search(rawQuery: string, opts: { limit: number; projectId?: string; since?: number; until?: number; sessionIds?: readonly string[]; match?: string; perChat?: boolean }): SessionSearchHit[] {
    const q = parseSearchQuery(rawQuery);
    const match = opts.match ?? matchExpression(q.text);
    if (!match) return [];
    if (opts.sessionIds && opts.sessionIds.length === 0) return [];
    const where: string[] = ['chat_fts MATCH @match'];
    const args: Record<string, string | number> = { match, limit: opts.limit, tokens: SEARCH.index.snippetTokens };
    q.projects.forEach((p, i) => { where.push(`p.name LIKE @p${i} ESCAPE '\\'`); args[`p${i}`] = `%${p.replace(/[\\%_]/g, (c) => `\\${c}`)}%`; });
    if (q.clis.length > 0) {
      where.push(`s.kind IN (${q.clis.map((_, i) => `@c${i}`).join(', ')})`);
      q.clis.forEach((c, i) => { args[`c${i}`] = c; });
    }
    if (opts.projectId) { where.push('s.project_id = @projectId'); args.projectId = opts.projectId; }
    if (opts.since !== undefined) { where.push('chat_fts.ts >= @since'); args.since = opts.since; }
    if (opts.until !== undefined) { where.push('chat_fts.ts <= @until'); args.until = opts.until; }
    if (opts.sessionIds && opts.sessionIds.length > 0) {
      this.db.exec('CREATE TEMP TABLE IF NOT EXISTS library_allow (id TEXT PRIMARY KEY)');
      this.db.exec('DELETE FROM library_allow');
      const ins = this.db.prepare('INSERT OR IGNORE INTO library_allow (id) VALUES (?)');
      this.db.transaction((ids: readonly string[]) => { for (const id of ids) ins.run(id); })(opts.sessionIds);
      where.push('s.id IN (SELECT id FROM library_allow)');
    }
    const select = `SELECT chat_fts.message_id, chat_fts.session_id, chat_fts.role, chat_fts.ts, s.project_id, s.kind,
        snippet(chat_fts, 0, char(1), char(2), '…', @tokens) AS snip
      FROM chat_fts JOIN sessions s ON s.id = chat_fts.session_id JOIN projects p ON p.id = s.project_id`;
    const from = `FROM chat_fts JOIN sessions s ON s.id = chat_fts.session_id JOIN projects p ON p.id = s.project_id WHERE ${where.join(' AND ')}`;
    if (!opts.perChat) {
      const rows = this.db.prepare(`${select} WHERE ${where.join(' AND ')} ORDER BY bm25(chat_fts), chat_fts.ts DESC LIMIT @limit`).all(args) as HitRow[];
      return rows.map(toHit);
    }
    // ticket 1941: the best line of each matching chat, so one long chat cannot push others out. Snippets are cut only for the lines kept.
    const { tokens, limit, ...filters } = args;
    // ticket 1973: the chat ranks by its best row, but a line really said is shown over its summary row (only a said line can be jumped to).
    const best = this.db.prepare(`WITH m AS MATERIALIZED (SELECT chat_fts.rowid AS rid, chat_fts.session_id AS sid, chat_fts.message_id LIKE 'smart:%' AS summary, bm25(chat_fts) AS score ${from}),
      r AS (SELECT rid, min(score) OVER (PARTITION BY sid) AS top, row_number() OVER (PARTITION BY sid ORDER BY summary, score) AS n FROM m)
      SELECT rid FROM r WHERE n = 1 ORDER BY top LIMIT @limit`).all({ ...filters, limit: limit! }) as { rid: number }[];
    // The number is bound as a real; FTS5 ignores a rowid that is not an integer and would answer with the first match.
    const one = this.db.prepare(`${select} WHERE chat_fts MATCH @match AND chat_fts.rowid = CAST(@rid AS INTEGER)`);
    return best.map((b) => toHit(one.get({ match, tokens: tokens!, rid: b.rid }) as HitRow));
  }
}

function toHit(r: HitRow): SessionSearchHit {
  const flat = r.snip.replace(/\s/g, ' ');
  let snippet = '';
  const matches: Array<[number, number]> = [];
  let open = -1;
  for (const ch of flat) {
    if (ch === MARK_OPEN) open = snippet.length;
    else if (ch === MARK_CLOSE) { if (open >= 0 && snippet.length > open) matches.push([open, snippet.length - open]); open = -1; }
    else snippet += ch;
  }
  const first = matches[0] ?? [0, 1];
  return {
    sessionId: r.session_id, projectId: r.project_id, messageId: r.message_id, role: r.role as SessionSearchHit['role'], ts: r.ts,
    snippet, matchStart: first[0], matchLength: first[1], matches, cli: r.kind as SessionSearchHit['cli'],
  };
}
