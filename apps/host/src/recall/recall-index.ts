import { createHash } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { SEARCH, matchExpression } from '@idx/protocol/config';
import { RECALL, RECALL_CLIS, recallWords, scrubSecrets, type RecallCliId as RecallCli } from '@idx/protocol/config-recall';
import { LIBRARY } from '@idx/protocol/config-search';
import type { RecallFolder, RecallFoldersParams, RecallHit, RecallMessage, RecallRead, RecallRecentParams, RecallSearchParams } from '@idx/protocol/schemas';
import { restrictDatabaseFiles } from '../db/database.js';
import { readHead, readLinesFrom } from './lines.js';
import { geminiWhole, grokSummary, LINE_READERS, listAgySummaries, listChatFiles, listFolderFiles, listWholeChats, type ChatFile, type LineMeta, type LineOut, type RecallFs, type RecallHomes, type Said } from './sources.js';
import { section } from '../health/loop-watch.js';
import { isProbeFolder } from './probe-folders.js';

/**
 * IDX-920: the past-chats index. Its own SQLite file (a cache: dropped and rebuilt when its version changes), owner-only. Tables:
 * `files` (how far each chat file was read: offset, size, mtime, inode and a hash of its first bytes, so a replaced file is read again from
 * the start), `chats` (one row per conversation), `msg` (what was said, secrets removed) and `msg_fts` (FTS5 over `msg`, kept by triggers).
 * A pass reads only the new bytes of each grown file, line by line, in batches that give the event loop back. Nothing here writes to a
 * CLI's files: they are only opened for reading.
 */

const MARK_OPEN = '\u0001';
const MARK_CLOSE = '\u0002';

interface FileRow { path: string; chat: number; offset: number; size: number; mtime: number; ino: number; head: string; head_len: number; side: string | null }
interface ChatRow {
  id: number; key: string; cli: RecallCli; native_id: string; path: string; folder: string; title: string; custom_title: string; first_prompt: string;
  started: number; updated: number; n: number; agent: number; group_key: string;
}

const HOT_SLICE_MS = 20;
const COUNT_SLICE = 1000;
const COUNTED = "n > 0 AND agent = 0 AND folder != ''";
type CountRow = { folder: string; cli: RecallCli; native_id: string; updated: number };
type FolderCounts = Map<string, { folder: string; chats: number; lastActivityAt: number }>;

/** One saved chat into its folder's count; a chat the app itself holds is not a chat from a terminal. */
function countChat(by: FolderCounts, r: CountRow, held?: (cli: RecallCli, nativeId: string) => boolean): void {
  if (held?.(r.cli, r.native_id)) return;
  const f = by.get(r.folder) ?? { folder: r.folder, chats: 0, lastActivityAt: 0 };
  f.chats += 1;
  f.lastActivityAt = Math.max(f.lastActivityAt, r.updated);
  by.set(r.folder, f);
}

export interface PassResult { files: number; read: number; bytes: number; skippedLines: number; unreadable: Array<{ cli: RecallCli; reason: string }> }

/** One matching line, with the lines on either side. `search` still folds to one row per chat; this does not. */
export interface RecallLine {
  chatId: string;
  cli: RecallCli;
  nativeId: string;
  folder: string;
  title: string;
  seq: number;
  role: 'user' | 'assistant';
  ts: number;
  /** ticket 1946: when the chat was last used. */
  usedAt: number;
  snippet: string;
  matches: Array<[number, number]>;
  matchStart: number;
  matchLength: number;
  before: string;
  after: string;
}

export interface SearchLinesArgs {
  query: string;
  limit: number;
  /** ticket 1933: an FTS MATCH to use in place of the every-word one (close matches). */
  match?: string | undefined;
  clis?: readonly string[] | undefined;
  folders?: readonly string[] | undefined;
  since?: number | undefined;
  until?: number | undefined;
  /** Set and empty: nothing matches. Omit: every chat is eligible. */
  allow?: ReadonlyArray<{ cli: string; nativeId: string }> | undefined;
  /** ticket 1941: one line of every matching chat, up to `SEARCH.perChatLimit`, without the lines around it. */
  perChat?: boolean | undefined;
}

interface LineRow {
  chat: number; seq: number; role: string; ts: number; cli: RecallCli; native_id: string; folder: string;
  title: string; custom_title: string; first_prompt: string; updated: number; snip: string;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, chat INTEGER NOT NULL, offset INTEGER NOT NULL, size INTEGER NOT NULL, mtime REAL NOT NULL,
  ino INTEGER NOT NULL, head TEXT NOT NULL, head_len INTEGER NOT NULL, side TEXT);
CREATE INDEX IF NOT EXISTS files_mtime ON files(mtime);
CREATE TABLE IF NOT EXISTS chats (id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, cli TEXT NOT NULL, native_id TEXT NOT NULL, path TEXT NOT NULL,
  folder TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '', custom_title TEXT NOT NULL DEFAULT '', first_prompt TEXT NOT NULL DEFAULT '',
  started REAL NOT NULL DEFAULT 0, updated REAL NOT NULL DEFAULT 0, n INTEGER NOT NULL DEFAULT 0, agent INTEGER NOT NULL DEFAULT 0, group_key TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS chats_group ON chats(group_key);
CREATE INDEX IF NOT EXISTS chats_native ON chats(native_id);
CREATE INDEX IF NOT EXISTS chats_folder ON chats(folder);
CREATE TABLE IF NOT EXISTS msg (id INTEGER PRIMARY KEY, chat INTEGER NOT NULL, seq INTEGER NOT NULL, role TEXT NOT NULL, ts REAL NOT NULL, text TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS msg_chat ON msg(chat, seq);
CREATE VIRTUAL TABLE IF NOT EXISTS msg_fts USING fts5(text, content='msg', content_rowid='id', tokenize='porter unicode61');
CREATE TRIGGER IF NOT EXISTS msg_ai AFTER INSERT ON msg BEGIN INSERT INTO msg_fts(rowid, text) VALUES (new.id, new.text); END;
CREATE TRIGGER IF NOT EXISTS msg_ad AFTER DELETE ON msg BEGIN INSERT INTO msg_fts(msg_fts, rowid, text) VALUES ('delete', old.id, old.text); END;
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
`;

const oneLine = (s: string, max: number): string => s.replace(/\s+/g, ' ').trim().slice(0, max);
const sha1 = (s: string | Buffer): string => createHash('sha1').update(s).digest('hex');
/** Repeats share a tool, a folder and a first message (numbers and spacing aside). */
export const groupKeyOf = (cli: string, folder: string, firstPrompt: string): string =>
  firstPrompt ? sha1(`${cli}|${folder}|${firstPrompt.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().slice(0, RECALL.text.groupChars)}`) : '';

const yieldNow = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });

/** Lines that cannot hold anything said or a title are passed over before JSON.parse (most of a Claude file is tool output). */
function worthParsing(format: ChatFile['format'], line: string): boolean {
  if (format === 'claude') {
    if (line.includes('"ai-title"') || line.includes('"custom-title"') || line.includes('"type":"summary"')) return true;
    const user = line.includes('"type":"user"');
    if (!user && !line.includes('"type":"assistant"')) return false;
    // A tool's answer rides in a user line; a reply with no text part is only tool calls.
    if (user) return !line.includes('"tool_use_id"');
    return line.includes('"type":"text"');
  }
  if (format === 'codex') return line.includes('"session_meta"') || line.includes('"user_message"') || (line.includes('"assistant"') && line.includes('"output_text"'));
  return true;
}

export class RecallIndex {
  readonly db: Database.Database;
  private stopped = false;

  constructor(readonly file: string) {
    this.db = RecallIndex.openFile(file);
  }

  private static openFile(file: string): Database.Database {
    let db = new Database(file);
    const v = db.pragma('user_version', { simple: true }) as number;
    if (v !== 0 && v !== RECALL.schemaVersion) {
      // Another version's cache: drop it and start again (the chat files are the source).
      db.close();
      for (const s of ['', '-wal', '-shm', '-journal']) if (existsSync(`${file}${s}`)) rmSync(`${file}${s}`, { force: true });
      db = new Database(file);
    }
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    db.exec(SCHEMA);
    db.pragma(`user_version = ${RECALL.schemaVersion}`);
    if (file !== ':memory:') { try { restrictDatabaseFiles(file); } catch { /* best effort */ } }
    return db;
  }

  stop(): void { this.stopped = true; }
  close(): void { this.stopped = true; try { this.db.close(); } catch { /* closed */ } }

  clear(): void {
    this.db.exec('DELETE FROM msg; DELETE FROM chats; DELETE FROM files; DELETE FROM meta;');
    this.db.exec("INSERT INTO msg_fts(msg_fts) VALUES ('rebuild')");
  }

  counts(): { chats: number; messages: number; bytes: number; lastPassAt: number | null } {
    const chats = (this.db.prepare('SELECT COUNT(*) AS n FROM chats WHERE n > 0').get() as { n: number }).n;
    const messages = (this.db.prepare('SELECT COUNT(*) AS n FROM msg').get() as { n: number }).n;
    const pages = this.db.pragma('page_count', { simple: true }) as number;
    const size = this.db.pragma('page_size', { simple: true }) as number;
    const last = this.db.prepare("SELECT v FROM meta WHERE k = 'lastPassAt'").get() as { v: string } | undefined;
    return { chats, messages, bytes: pages * size, lastPassAt: last ? Number(last.v) : null };
  }

  // ------------------------------------------------------------------ the pass

  /**
   * One pass over every store: new files are read whole, grown files only from where the last pass stopped. IDX-1555: the listing is
   * complete (a file that exists is always remembered); `maxFilesPerPass` only limits how many changed files are READ now (real chats
   * before sub-agent work, newest first), and a row is dropped only for a file that is really missing.
   */
  async pass(h: RecallHomes): Promise<PassResult> {
    this.stopped = false;
    const { files, unreadable } = await listChatFiles(h);
    const out: PassResult = { files: files.length, read: 0, bytes: 0, skippedLines: 0, unreadable };
    const known = new Map((this.db.prepare('SELECT path, size, mtime, ino FROM files').all() as Array<Pick<FileRow, 'path' | 'size' | 'mtime' | 'ino'>>).map((r) => [r.path, r]));
    const todo: ChatFile[] = [];
    for (const f of files) {
      const row = known.get(f.path);
      known.delete(f.path);
      if (row && row.size === f.size && row.mtime === f.mtimeMs && row.ino === f.ino) continue;
      todo.push(f);
    }
    // Real chats first (sub-agent files never push them out), each group newest first; the listing is already newest first.
    const order = [...todo.filter((f) => !f.agent), ...todo.filter((f) => f.agent)].slice(0, RECALL.limits.maxFilesPerPass);
    for (const f of order) {
      if (this.stopped) break;
      await this.readOne(f, out);
    }
    // A chat whose file is really gone leaves the index (only when its store listed fine).
    if (!this.stopped) {
      const broken = new Set(out.unreadable.map((u) => u.cli));
      const io = h.fs;
      for (const gone of known.keys()) {
        const chat = this.db.prepare('SELECT c.id AS id, c.cli AS cli FROM files f JOIN chats c ON c.id = f.chat WHERE f.path = ?').get(gone) as { id: number; cli: RecallCli } | undefined;
        if (chat && broken.has(chat.cli)) continue;
        // The listing can miss a file (a folder too big to walk, a read that failed): drop the row only when the file is truly missing.
        if (await this.stillThere(gone, io)) continue;
        if (chat) this.dropChat(chat.id);
        this.db.prepare('DELETE FROM files WHERE path = ?').run(gone);
      }
      this.summaries(h);
      await this.wholeChats(h, out);
      this.hideProbes();
      this.db.prepare("INSERT INTO meta (k, v) VALUES ('lastPassAt', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(String(Date.now()));
    }
    return out;
  }

  private async stillThere(path: string, io: RecallHomes['fs']): Promise<boolean> {
    try { await (io ? io.stat(path) : stat(path)); return true; } catch (err) { return (err as { code?: string }).code !== 'ENOENT' && (err as { code?: string }).code !== 'ENOTDIR'; }
  }

  private async readOne(f: ChatFile, out: PassResult): Promise<void> {
    const row = this.db.prepare('SELECT * FROM files WHERE path = ?').get(f.path) as FileRow | undefined;
    try {
      const r = await this.readFile(f, row);
      out.read++;
      out.bytes += r.bytes;
      out.skippedLines += r.skipped;
    } catch (err) {
      if (!out.unreadable.some((u) => u.cli === f.cli)) out.unreadable.push({ cli: f.cli, reason: err instanceof Error ? err.message.slice(0, RECALL.text.reasonChars) : 'unreadable' });
    }
  }

  /**
   * IDX-1555: the light pass after a chat write. Looks again at the newest known files (at most `hotFiles`) and at the files of the
   * folder(s) just written to, and reads only what grew or is new. It never lists a store, never drops a row, never runs summaries.
   */
  async hot(h: RecallHomes, folders: readonly string[] = []): Promise<PassResult> {
    this.stopped = false;
    const io = h.fs ?? { readdir: (d: string) => readdir(d), stat: (f: string) => stat(f) };
    const out: PassResult = { files: 0, read: 0, bytes: 0, skippedLines: 0, unreadable: [] };
    const limit = RECALL.limits.hotFiles;
    const seen = new Set<string>();
    const todo: ChatFile[] = [];
    const recent = this.db.prepare(`SELECT f.path AS path, f.size AS size, f.mtime AS mtime, f.ino AS ino, c.cli AS cli, c.native_id AS nativeId, c.folder AS folder, c.agent AS agent
      FROM files f JOIN chats c ON c.id = f.chat ORDER BY f.mtime DESC LIMIT ?`).all(limit) as Array<{ path: string; size: number; mtime: number; ino: number; cli: RecallCli; nativeId: string; folder: string; agent: number }>;
    for (const r of recent) {
      if (this.stopped) return out;
      seen.add(r.path);
      let st: Awaited<ReturnType<RecallFs['stat']>>;
      try { st = await io.stat(r.path); } catch { continue; }
      out.files++;
      if (st.size === r.size && st.mtimeMs === r.mtime && st.ino === r.ino) continue;
      todo.push({ cli: r.cli, path: r.path, format: r.cli === 'antigravity' ? 'claude' : (r.cli as ChatFile['format']), whole: r.cli === 'gemini' && r.path.endsWith('.json'), size: st.size, mtimeMs: st.mtimeMs, ino: st.ino,
        nativeId: r.nativeId, folder: r.folder, agent: r.agent === 1, ...(r.cli === 'grok' ? { sideFile: join(dirname(r.path), RECALL.stores.grok.summary) } : {}) });
    }
    const known = this.db.prepare('SELECT size, mtime, ino FROM files WHERE path = ?');
    let sliceAt = performance.now();
    for (const folder of folders) {
      if (this.stopped) return out;
      for (const f of await listFolderFiles(h, folder)) {
        // Ticket 1998: a folder can hold thousands of chat files: the thread is given back between them.
        if (performance.now() - sliceAt >= HOT_SLICE_MS) { await new Promise<void>((r) => { setImmediate(r); }); sliceAt = performance.now(); if (this.stopped) return out; }
        if (seen.has(f.path)) continue;
        seen.add(f.path);
        out.files++;
        const row = known.get(f.path) as Pick<FileRow, 'size' | 'mtime' | 'ino'> | undefined;
        if (!row || row.size !== f.size || row.mtime !== f.mtimeMs || row.ino !== f.ino) todo.push(f);
      }
    }
    for (const f of [...todo.filter((x) => !x.agent), ...todo.filter((x) => x.agent)].slice(0, limit)) {
      if (this.stopped) break;
      await this.readOne(f, out);
    }
    return out;
  }

  /** IDX-1508: rows an older index kept for an app probe's sessions lose their text (n = 0 hides them in every list and search). */
  private hideProbes(): void {
    for (const r of this.db.prepare("SELECT id, folder FROM chats WHERE n > 0 AND folder LIKE '%-probe'").all() as Array<{ id: number; folder: string }>) {
      if (!isProbeFolder(r.folder)) continue;
      this.db.transaction(() => {
        this.db.prepare('DELETE FROM msg WHERE chat = ?').run(r.id);
        this.db.prepare('UPDATE chats SET n = 0, first_prompt = \'\' WHERE id = ?').run(r.id);
      })();
    }
  }

  private dropChat(id: number): void {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM msg WHERE chat = ?').run(id);
      this.db.prepare('DELETE FROM chats WHERE id = ?').run(id);
    })();
  }

  private chatFor(f: ChatFile): ChatRow {
    const key = `${f.cli}:${f.path}`;
    const got = this.db.prepare('SELECT * FROM chats WHERE key = ?').get(key) as ChatRow | undefined;
    if (got) return got;
    const id = Number(this.db.prepare('INSERT INTO chats (key, cli, native_id, path, folder, agent, updated) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(key, f.cli, f.nativeId, f.path, f.folder, f.agent ? 1 : 0, f.mtimeMs).lastInsertRowid);
    return this.db.prepare('SELECT * FROM chats WHERE id = ?').get(id) as ChatRow;
  }

  /** Reads one file from where it stopped (or from the start when it was replaced or rewrote its history). */
  private async readFile(f: ChatFile, row: FileRow | undefined, forceStart = false): Promise<{ bytes: number; skipped: number }> {
    const chat = this.chatFor(f);
    let from = row && !forceStart ? row.offset : 0;
    if (row && !forceStart) {
      const replaced = row.ino !== f.ino || f.size < row.offset || (row.head_len > 0 && sha1(await readHead(f.path, row.head_len)) !== row.head);
      if (replaced || f.whole) from = 0;
    }
    let seq = from === 0 ? 0 : chat.n;
    const meta: Required<Pick<ChatRow, 'folder' | 'title' | 'custom_title' | 'first_prompt'>> & { started: number; updated: number; agent: number; native: string } = {
      folder: from === 0 ? f.folder : chat.folder || f.folder, title: from === 0 ? '' : chat.title, custom_title: from === 0 ? '' : chat.custom_title,
      first_prompt: from === 0 ? '' : chat.first_prompt, started: from === 0 ? 0 : chat.started, updated: from === 0 ? 0 : chat.updated, agent: f.agent ? 1 : from === 0 ? 0 : chat.agent,
      native: from === 0 ? f.nativeId : chat.native_id,
    };
    // Rows past the last committed count are from an interrupted pass: drop them (and everything, when starting over).
    this.db.prepare('DELETE FROM msg WHERE chat = ? AND seq >= ?').run(chat.id, seq);
    const ins = this.db.prepare('INSERT INTO msg (chat, seq, role, ts, text) VALUES (?, ?, ?, ?, ?)');
    let batch: Said[] = [];
    let reset = false;
    const flush = async (): Promise<void> => {
      if (batch.length === 0) return;
      const rows = batch;
      batch = [];
      this.db.transaction(() => {
        for (const s of rows) ins.run(chat.id, seq++, s.role, s.ts || f.mtimeMs, s.text);
      })();
      await yieldNow(RECALL.limits.yieldMs);
    };
    const take = (o: LineOut | undefined): void => {
      if (!o) return;
      const m: LineMeta = o.meta ?? {};
      if (m.reset) { reset = true; return; }
      if (m.folder && !meta.folder) meta.folder = m.folder;
      if (m.title) meta.title = oneLine(scrubSecrets(m.title), RECALL.text.titleChars);
      if (m.customTitle) meta.custom_title = oneLine(scrubSecrets(m.customTitle), RECALL.text.titleChars);
      if (m.nativeId && !f.agent && f.format !== 'grok') meta.native = m.nativeId;
      if (m.startedAt && !meta.started) meta.started = m.startedAt;
      if (m.agent) meta.agent = 1;
      if (o.sidechain && !f.agent) return;
      for (const s of o.said ?? []) {
        const text = scrubSecrets(s.text).slice(0, RECALL.limits.maxDocChars).trim();
        if (text.length < 2) continue;
        if (s.role === 'user' && !meta.first_prompt) meta.first_prompt = oneLine(text, RECALL.text.firstPromptChars);
        if (s.ts) { if (!meta.started) meta.started = s.ts; meta.updated = Math.max(meta.updated, s.ts); }
        batch.push({ ...s, text });
      }
    };
    let offset = from;
    let skipped = 0;
    if (f.whole) {
      if (f.size <= RECALL.limits.maxWholeFileBytes) for (const o of geminiWhole(await readFile(f.path, 'utf8'))) take(o);
      offset = f.size;
    } else {
      const reader = LINE_READERS[f.format];
      const r = await readLinesFrom(f.path, from, async (line) => {
        if (reset || !worthParsing(f.format, line)) return;
        take(reader(line));
        if (batch.length >= RECALL.limits.batchRows) await flush();
      });
      offset = r.offset;
      skipped = r.skipped;
    }
    if (reset && !forceStart) {
      // Gemini rewound or replaced its history: read the whole file the CLI's way, so rewound messages leave the index.
      return this.readFile({ ...f, whole: true }, row, true);
    }
    await flush();
    if (f.sideFile) {
      const side = await grokSummary(f.sideFile);
      if (side.title) meta.title = oneLine(scrubSecrets(side.title), RECALL.text.titleChars);
      if (side.folder) meta.folder = side.folder;
      if (side.startedAt && !meta.started) meta.started = side.startedAt;
    }
    const head = Math.min(RECALL.text.headBytes, offset);
    const headHash = head > 0 ? sha1(await readHead(f.path, head)) : '';
    // IDX-1508: a session the app's own model-list probe left in the CLI's store is not a chat: no rows (n = 0 hides it everywhere),
    // and the file row stays so it is not read again. The CLI's file itself is never touched.
    const probe = isProbeFolder(meta.folder);
    this.db.transaction(() => {
      if (probe) { this.db.prepare('DELETE FROM msg WHERE chat = ?').run(chat.id); seq = 0; }
      this.db.prepare(`UPDATE chats SET native_id = ?, folder = ?, title = ?, custom_title = ?, first_prompt = ?, started = ?, updated = ?, n = ?, agent = ?, group_key = ? WHERE id = ?`).run(
        meta.native, meta.folder, meta.title, meta.custom_title, meta.first_prompt, meta.started || meta.updated || f.mtimeMs, meta.updated || f.mtimeMs, seq, meta.agent,
        groupKeyOf(f.cli, meta.folder, meta.first_prompt), chat.id,
      );
      this.db.prepare(`INSERT INTO files (path, chat, offset, size, mtime, ino, head, head_len, side) VALUES (@path, @chat, @offset, @size, @mtime, @ino, @head, @head_len, NULL)
        ON CONFLICT(path) DO UPDATE SET chat = excluded.chat, offset = excluded.offset, size = excluded.size, mtime = excluded.mtime, ino = excluded.ino, head = excluded.head, head_len = excluded.head_len`)
        .run({ path: f.path, chat: chat.id, offset, size: f.size, mtime: f.mtimeMs, ino: f.ino, head: headHash, head_len: head });
    })();
    return { bytes: Math.max(0, offset - from), skipped };
  }

  /** Antigravity: title and preview, one message each, re-read when they change. */
  private summaries(h: RecallHomes): void {
    const rows = listAgySummaries(h);
    const seen = new Set<string>();
    for (const s of rows) {
      seen.add(s.key);
      const got = this.db.prepare('SELECT id, group_key FROM chats WHERE key = ?').get(s.key) as { id: number; group_key: string } | undefined;
      const fp = sha1(s.fingerprint);
      if (got && got.group_key === `fp:${fp}`) continue;
      this.db.transaction(() => {
        let id = got?.id;
        if (id === undefined) id = Number(this.db.prepare('INSERT INTO chats (key, cli, native_id, path) VALUES (?, ?, ?, ?)').run(s.key, s.cli, s.nativeId, '').lastInsertRowid);
        this.db.prepare('DELETE FROM msg WHERE chat = ?').run(id);
        const texts = [s.title, s.preview].map((t) => scrubSecrets(t).slice(0, RECALL.limits.maxDocChars)).filter((t) => t.length > 1);
        texts.forEach((t, i) => this.db.prepare('INSERT INTO msg (chat, seq, role, ts, text) VALUES (?, ?, ?, ?, ?)').run(id, i, 'user', s.updatedAt, t));
        this.db.prepare('UPDATE chats SET folder = ?, title = ?, first_prompt = ?, started = ?, updated = ?, n = ?, group_key = ? WHERE id = ?')
          .run(s.folder, oneLine(scrubSecrets(s.title || s.preview), RECALL.text.titleChars), oneLine(scrubSecrets(s.preview), RECALL.text.firstPromptChars), s.updatedAt, s.updatedAt, texts.length, `fp:${fp}`, id);
      })();
    }
    for (const r of this.db.prepare("SELECT id, key FROM chats WHERE cli = 'antigravity'").all() as Array<{ id: number; key: string }>) if (!seen.has(r.key)) this.dropChat(r.id);
  }

  /** IDX-1405: Kimi and OpenCode, read whole through their read-only readers, again only when a chat's fingerprint changes. */
  private async wholeChats(h: RecallHomes, out: PassResult): Promise<void> {
    const { chats, unreadable, complete } = await listWholeChats(h);
    for (const u of unreadable) if (!out.unreadable.some((x) => x.cli === u.cli)) out.unreadable.push(u);
    const seen = new Set<string>();
    for (const c of chats) {
      if (this.stopped) return;
      seen.add(c.key);
      const fp = `fp:${sha1(c.fingerprint)}`;
      const got = this.db.prepare('SELECT id, group_key FROM chats WHERE key = ?').get(c.key) as { id: number; group_key: string } | undefined;
      if (got && got.group_key === fp) continue;
      await yieldNow(RECALL.limits.yieldMs); // one chat at a time, the host's other work goes first
      let said: Said[];
      try { said = await c.read(); } catch (err) {
        if (!out.unreadable.some((x) => x.cli === c.cli)) out.unreadable.push({ cli: c.cli, reason: err instanceof Error ? err.message.slice(0, RECALL.text.reasonChars) : 'unreadable' });
        continue;
      }
      out.read++;
      let budget = RECALL.limits.maxDocChars * RECALL.limits.batchRows;
      const texts = said.map((m) => ({ ...m, text: scrubSecrets(m.text).slice(0, RECALL.limits.maxDocChars) })).filter((m) => { budget -= m.text.length; return m.text.length > 0 && budget >= 0; });
      if (isProbeFolder(c.folder)) texts.length = 0; // IDX-1508: an app probe's session, not a chat
      const first = texts.find((m) => m.role === 'user')?.text ?? '';
      this.db.transaction(() => {
        let id = got?.id;
        if (id === undefined) id = Number(this.db.prepare('INSERT INTO chats (key, cli, native_id, path) VALUES (?, ?, ?, ?)').run(c.key, c.cli, c.nativeId, '').lastInsertRowid);
        this.db.prepare('DELETE FROM msg WHERE chat = ?').run(id);
        texts.forEach((m, i) => this.db.prepare('INSERT INTO msg (chat, seq, role, ts, text) VALUES (?, ?, ?, ?, ?)').run(id, i, m.role, m.ts || c.updatedAt, m.text));
        this.db.prepare('UPDATE chats SET folder = ?, title = ?, first_prompt = ?, started = ?, updated = ?, n = ?, group_key = ? WHERE id = ?')
          .run(c.folder, oneLine(scrubSecrets(c.title || first), RECALL.text.titleChars), oneLine(first, RECALL.text.firstPromptChars), c.startedAt, c.updatedAt, texts.length, fp, id);
      })();
    }
    // Only a store that listed fine and completely can say a chat is gone (a busy, broken or capped store keeps its rows).
    for (const r of this.db.prepare("SELECT id, key, cli FROM chats WHERE cli IN ('kimi', 'opencode')").all() as Array<{ id: number; key: string; cli: RecallCli }>) {
      if (!seen.has(r.key) && complete.has(r.cli)) this.dropChat(r.id);
    }
  }

  // ------------------------------------------------------------------ search and read

  /** `exclude` = a CLI conversation id left out before ranking (the chat that is asking). */
  search(p: RecallSearchParams, exclude?: string): RecallHit[] {
    const words = recallWords(p.query);
    if (words.length === 0) return [];
    const S = RECALL.search;
    const limit = Math.min(p.limit ?? S.defaultLimit, S.maxLimit);
    const match = words.map((w) => `"${w.replace(/"/g, '""')}"*`).join(' OR ');
    const stems = words.map((w) => w.slice(0, S.stemChars));
    const where: string[] = ['msg_fts MATCH @match', 'c.n > 0'];
    const args: Record<string, string | number> = { match, tokens: S.snippetTokens, cap: S.candidateRows };
    if (p.cli) { where.push('c.cli = @cli'); args.cli = p.cli; }
    if (p.folder) { where.push("lower(c.folder) LIKE @folder ESCAPE '\\'"); args.folder = `%${p.folder.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`; }
    if (p.since !== undefined) { where.push('c.updated >= @since'); args.since = p.since; }
    if (p.until !== undefined) { where.push('c.started <= @until'); args.until = p.until; }
    if (p.ownOnly) where.push('c.agent = 0');
    const cover = stems.map((_, i) => `(instr(lower(m.text), @s${i}) > 0)`).join(' + ');
    stems.forEach((s, i) => { args[`s${i}`] = s; });
    let rows: Array<{ chat: number; seq: number; role: string; s: number; snip: string; len: number; cover: number; agent: number; ts: number }>;
    try {
      rows = this.db.prepare(`SELECT m.chat, m.seq, m.role, bm25(msg_fts) AS s, snippet(msg_fts, 0, char(1), char(2), '…', @tokens) AS snip, length(m.text) AS len,
          (${cover}) AS cover, c.agent, m.ts FROM msg_fts JOIN msg m ON m.id = msg_fts.rowid JOIN chats c ON c.id = m.chat
        WHERE ${where.join(' AND ')} ORDER BY bm25(msg_fts) LIMIT @cap`).all(args) as typeof rows;
    } catch { return []; }
    const agg = new Map<number, { best: number; seq: number; role: string; snip: string; hits: number; ts: number }>();
    for (const r of rows) {
      let score = -r.s * r.cover * r.cover / Math.max(1, Math.log10(r.len + RECALL.text.lengthDamp));
      if (r.agent) score *= S.agentWeight;
      const a = agg.get(r.chat);
      if (!a) agg.set(r.chat, { best: score, seq: r.seq, role: r.role, snip: r.snip, hits: 1, ts: r.ts });
      else { a.hits++; if (score > a.best) { a.best = score; a.seq = r.seq; a.role = r.role; a.snip = r.snip; a.ts = r.ts; } }
    }
    const chats = new Map<number, ChatRow>();
    const ids = [...agg.keys()];
    for (let i = 0; i < ids.length; i += RECALL.text.idChunk) {
      const part = ids.slice(i, i + RECALL.text.idChunk);
      for (const c of this.db.prepare(`SELECT * FROM chats WHERE id IN (${part.map(() => '?').join(',')})`).all(...part) as ChatRow[]) chats.set(c.id, c);
    }
    const ranked = [...agg.entries()].map(([id, a]) => {
      const c = chats.get(id)!;
      const title = `${c.custom_title} ${c.title}`.toLowerCase();
      const inTitle = stems.filter((s) => title.includes(s)).length;
      return { c, a, score: a.best * (1 + S.hitsBoost * Math.log1p(a.hits)) * (1 + 0.5 * inTitle) };
    }).filter((x) => x.c && (!exclude || x.c.native_id !== exclude)).sort((x, y) => y.score - x.score || y.c.updated - x.c.updated);
    const floor = (ranked[0]?.score ?? 0) * S.minShareOfBest;
    const out: RecallHit[] = [];
    const byGroup = new Map<string, RecallHit>();
    for (const { c, a, score } of ranked) {
      if (score < floor) break;
      const lead = c.group_key ? byGroup.get(c.group_key) : undefined;
      if (lead) { if (lead.repeats.length < 5) lead.repeats.push({ id: String(c.id), updatedAt: c.updated }); continue; }
      if (out.length >= limit) continue;
      const hit = this.toHit(c, a);
      out.push(hit);
      if (c.group_key) byGroup.set(c.group_key, hit);
    }
    return out;
  }

  /**
   * One row per matching message (not folded to a chat). Every word must match. Neighbours are the lines just before and after.
   * `allow` empty means no row can match; omit it to search every chat.
   */
  searchLines(p: SearchLinesArgs): RecallLine[] {
    const match = p.match ?? matchExpression(p.query);
    if (!match) return [];
    if (p.allow && p.allow.length === 0) return [];
    const limit = Math.max(1, Math.min(p.limit, p.perChat ? SEARCH.perChatLimit : 100));
    // ticket 1933: a sub-agent's own transcript is not something the person said or was told.
    const where: string[] = ['msg_fts MATCH @match', 'c.agent = 0'];
    const args: Record<string, string | number> = { match, cap: RECALL.search.candidateRows };
    if (p.clis && p.clis.length === 1) { where.push('c.cli = @cli'); args.cli = p.clis[0]!; }
    else if (p.clis && p.clis.length > 1) {
      where.push(`c.cli IN (${p.clis.map((_, i) => `@cli${i}`).join(', ')})`);
      p.clis.forEach((c, i) => { args[`cli${i}`] = c; });
    }
    if (p.folders && p.folders.length > 0) {
      const parts: string[] = [];
      p.folders.forEach((folder, i) => {
        parts.push(`(lower(c.folder) = @fe${i} OR lower(c.folder) LIKE @fp${i} ESCAPE '\\')`);
        args[`fe${i}`] = folder.toLowerCase();
        args[`fp${i}`] = `${folder.toLowerCase().replace(/[\\%_]/g, (ch) => `\\${ch}`)}/%`;
      });
      where.push(`(${parts.join(' OR ')})`);
    }
    if (p.since !== undefined) { where.push('m.ts >= @since'); args.since = p.since; }
    if (p.until !== undefined) { where.push('m.ts <= @until'); args.until = p.until; }
    if (p.allow) {
      this.db.exec('CREATE TEMP TABLE IF NOT EXISTS line_allow (k TEXT PRIMARY KEY)');
      this.db.exec('DELETE FROM line_allow');
      const ins = this.db.prepare('INSERT OR IGNORE INTO line_allow (k) VALUES (?)');
      this.db.transaction((rows: ReadonlyArray<{ cli: string; nativeId: string }>) => {
        for (const r of rows) ins.run(`${r.cli}\u001f${r.nativeId}`);
      })(p.allow);
      where.push("EXISTS (SELECT 1 FROM line_allow a WHERE a.k = c.cli || char(31) || c.native_id)");
    }
    let rows: LineRow[];
    try {
      // ticket 1933: ranked first, then at most `hitsPerChat` lines of each chat, so one long chat cannot take every row.
      const from = `FROM msg_fts JOIN msg m ON m.id = msg_fts.rowid JOIN chats c ON c.id = m.chat WHERE ${where.join(' AND ')}`;
      const { cap, ...filters } = args;
      const ranked = (p.perChat
        ? this.db.prepare(`WITH r AS MATERIALIZED (SELECT m.id AS id, m.chat AS chat, bm25(msg_fts) AS score ${from})
            SELECT id, chat, min(score) AS score FROM r GROUP BY chat ORDER BY score LIMIT @limit`).all({ ...filters, limit })
        : this.db.prepare(`SELECT m.id AS id, m.chat AS chat ${from} ORDER BY bm25(msg_fts) LIMIT @cap`).all({ ...filters, cap: cap! })) as { id: number; chat: number }[];
      const per = new Map<number, number>();
      const picked: number[] = [];
      for (const x of ranked) {
        const n = per.get(x.chat) ?? 0;
        if (n >= SEARCH.hitsPerChat) continue;
        per.set(x.chat, n + 1);
        picked.push(x.id);
        if (picked.length >= limit) break;
      }
      const one = this.db.prepare(`SELECT m.chat AS chat, m.seq AS seq, m.role AS role, m.ts AS ts, c.cli AS cli, c.native_id AS native_id, c.folder AS folder,
          c.title AS title, c.custom_title AS custom_title, c.first_prompt AS first_prompt, c.updated AS updated,
          snippet(msg_fts, 0, char(1), char(2), '…', @tokens) AS snip
        FROM msg_fts JOIN msg m ON m.id = msg_fts.rowid JOIN chats c ON c.id = m.chat
        WHERE msg_fts MATCH @match AND msg_fts.rowid = CAST(@id AS INTEGER)`);
      rows = picked.map((id) => one.get({ match, tokens: LIBRARY.lines.snippetTokens, id }) as LineRow);
    } catch { return []; }
    const neigh = this.db.prepare('SELECT text FROM msg WHERE chat = ? AND seq = ?');
    const out: RecallLine[] = [];
    for (const r of rows) {
      const marked = marks(scrubSecrets(r.snip));
      const first = marked.matches[0] ?? (marked.snippet.length > 0 ? [0, 1] as [number, number] : undefined);
      if (!first || first[1] <= 0) continue;
      const before = p.perChat ? undefined : neigh.get(r.chat, r.seq - 1) as { text: string } | undefined;
      const after = p.perChat ? undefined : neigh.get(r.chat, r.seq + 1) as { text: string } | undefined;
      out.push({
        chatId: String(r.chat), cli: r.cli, nativeId: r.native_id, folder: r.folder,
        title: chatTitle({ custom_title: r.custom_title, title: r.title, first_prompt: r.first_prompt }),
        seq: r.seq, role: r.role === 'user' ? 'user' : 'assistant', ts: r.ts, usedAt: r.updated,
        snippet: marked.snippet, matches: marked.matches.length > 0 ? marked.matches : [first], matchStart: first[0], matchLength: first[1],
        before: before ? oneLine(scrubSecrets(before.text), LIBRARY.lines.contextChars) : '',
        after: after ? oneLine(scrubSecrets(after.text), LIBRARY.lines.contextChars) : '',
      });
    }
    return out;
  }

  /**
   * IDX-1165: the chats newest first, no query (the Past chats list). Paged: `before` is the last row's `updatedAt` and `beforeId` its id, so rows
   * that share a time are neither repeated nor skipped. Each row carries the chat's opening message as its snippet.
   */
  recent(p: RecallRecentParams): RecallHit[] {
    const limit = Math.min(p.limit ?? RECALL.recent.defaultLimit, RECALL.recent.maxLimit);
    const where: string[] = ['n > 0'];
    const args: Record<string, string | number> = { limit };
    if (p.cli) { where.push('cli = @cli'); args.cli = p.cli; }
    if (p.folder !== undefined && p.exact) { where.push('folder = @folder'); args.folder = p.folder; }
    else if (p.folder) { where.push("lower(folder) LIKE @folder ESCAPE '\\'"); args.folder = `%${p.folder.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`; }
    if (p.ownOnly) where.push('agent = 0');
    if (p.before !== undefined) {
      const id = Number(p.beforeId);
      if (p.beforeId !== undefined && Number.isInteger(id)) { where.push('(updated < @before OR (updated = @before AND id < @beforeId))'); args.beforeId = id; } else where.push('updated < @before');
      args.before = p.before;
    }
    const rows = this.db.prepare(`SELECT * FROM chats WHERE ${where.join(' AND ')} ORDER BY updated DESC, id DESC LIMIT @limit`).all(args) as ChatRow[];
    return rows.map((c) => {
      const snippet = scrubSecrets(oneLine(c.first_prompt, RECALL.text.shownTitleChars));
      return this.toHit(c, { seq: 0, role: 'user', snip: '', hits: 0, ts: c.updated }, snippet);
    });
  }

  /**
   * IDX-1405: the folders chats were saved in, the folder with the newest chat first, each with its count, its tools and its newest
   * `RECALL.folders.chatsEach` chats. Same filters as `recent` (tool, own chats only). '' = chats whose store keeps no folder.
   */
  folders(p: RecallFoldersParams): Array<Omit<RecallFolder, 'chats'> & { chats: RecallHit[] }> {
    const F = RECALL.folders;
    const where: string[] = ['n > 0'];
    const args: Record<string, string | number> = { limit: Math.min(p.limit ?? F.defaultLimit, F.maxLimit), offset: p.offset ?? 0 };
    if (p.cli) { where.push('cli = @cli'); args.cli = p.cli; }
    if (p.ownOnly) where.push('agent = 0');
    const rows = this.db.prepare(`SELECT folder, COUNT(*) AS count, MAX(updated) AS updated, GROUP_CONCAT(DISTINCT cli) AS clis FROM chats
      WHERE ${where.join(' AND ')} GROUP BY folder ORDER BY updated DESC, folder LIMIT @limit OFFSET @offset`).all(args) as Array<{ folder: string; count: number; updated: number; clis: string | null }>;
    const known = new Set<string>(RECALL_CLIS);
    return rows.map((r) => ({
      folder: r.folder, count: r.count, updatedAt: r.updated,
      clis: (r.clis ?? '').split(',').filter((c): c is RecallCli => known.has(c)).sort((a, b) => RECALL_CLIS.indexOf(a) - RECALL_CLIS.indexOf(b)),
      chats: this.recent({ folder: r.folder, exact: true, limit: F.chatsEach, ...(p.cli ? { cli: p.cli } : {}), ...(p.ownOnly ? { ownOnly: true } : {}) }),
    }));
  }

  /** IDX-1555: chats and the newest time per folder, in one read of this index (own chats only; no store is read). */
  folderCounts(held?: (cli: RecallCli, nativeId: string) => boolean): Array<{ folder: string; chats: number; lastActivityAt: number }> {
    const by: FolderCounts = new Map();
    for (const r of this.db.prepare(`SELECT folder, cli, native_id, updated FROM chats WHERE ${COUNTED}`).all() as CountRow[]) countChat(by, r, held);
    return [...by.values()];
  }

  /** The same, with the host's thread given back between slices of chats (ticket 2007). null = the index was closed meanwhile. */
  async folderCountsSliced(held?: (cli: RecallCli, nativeId: string) => boolean): Promise<Array<{ folder: string; chats: number; lastActivityAt: number }> | null> {
    const by: FolderCounts = new Map();
    const top = (this.db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM chats').get() as { m: number }).m;
    const part = this.db.prepare(`SELECT folder, cli, native_id, updated FROM chats WHERE id > ? AND id <= ? AND ${COUNTED} ORDER BY id`);
    for (let lo = 0; lo < top; lo += COUNT_SLICE) {
      if (lo > 0) await new Promise<void>((r) => { setImmediate(r); });
      if (!this.db.open) return null;
      section('past chats: count by folder', () => { for (const r of part.all(lo, lo + COUNT_SLICE) as CountRow[]) countChat(by, r, held); });
    }
    return [...by.values()];
  }

  lastPassAt(): number | null {
    const v = this.db.prepare("SELECT v FROM meta WHERE k = 'lastPassAt'").get() as { v: string } | undefined;
    return v ? Number(v.v) : null;
  }

  /** IDX-1405: names the app account whose folder holds a chat file (set by the service; absent = no account folders). */
  accountOf: ((path: string) => string | undefined) | undefined;

  private toHit(c: ChatRow, a: { seq: number; role: string; snip: string; hits: number; ts: number }, plain?: string): RecallHit {
    const { snippet, matches } = plain === undefined ? marks(scrubSecrets(a.snip)) : { snippet: plain, matches: [] as Array<[number, number]> };
    const account = this.accountOf?.(c.path);
    return {
      ...(account ? { account } : {}),
      id: String(c.id), cli: c.cli, nativeId: c.native_id, title: chatTitle(c), folder: c.folder, startedAt: c.started, updatedAt: c.updated, agent: c.agent === 1,
      seq: a.seq, role: a.role === 'user' ? 'user' : 'assistant', snippet, matches, hits: a.hits, ts: a.ts, repeats: [],
    };
  }

  chat(id: string): ChatRow | undefined {
    const n = Number(id);
    return Number.isInteger(n) ? (this.db.prepare('SELECT * FROM chats WHERE id = ?').get(n) as ChatRow | undefined) : undefined;
  }

  /** The messages around `seq`, capped at `maxChars` (secrets removed again on the way out). Undefined = no such chat. */
  read(p: { id: string; seq?: number | undefined; before?: number | undefined; after?: number | undefined; maxChars?: number | undefined }): Omit<RecallRead, 'heldBy' | 'projectId'> | undefined {
    const c = this.chat(p.id);
    if (!c) return undefined;
    const R = RECALL.read;
    const seq = Math.max(0, Math.min(p.seq ?? 0, Math.max(0, c.n - 1)));
    const before = Math.min(p.before ?? (p.seq === undefined ? 0 : R.around), R.maxMessages);
    const after = Math.min(p.after ?? R.around * 2, R.maxMessages);
    const rows = this.db.prepare('SELECT seq, role, ts, text FROM msg WHERE chat = ? AND seq >= ? AND seq <= ? ORDER BY seq').all(c.id, seq - before, seq + after) as Array<{ seq: number; role: string; ts: number; text: string }>;
    const max = p.maxChars ?? R.maxChars;
    // Spend the budget outward from the hit, so the hit itself is always in.
    const order = rows.map((r, i) => ({ r, i })).sort((x, y) => Math.abs(x.r.seq - seq) - Math.abs(y.r.seq - seq) || x.r.seq - y.r.seq);
    let left = max;
    let cut = false;
    const keep = new Map<number, RecallMessage>();
    for (const { r } of order) {
      if (left <= 0) { cut = true; break; }
      const clean = scrubSecrets(r.text);
      const text = clean.length > left ? `${clean.slice(0, left)}…` : clean;
      if (text.length < clean.length) cut = true;
      left -= text.length;
      keep.set(r.seq, { seq: r.seq, role: r.role === 'user' ? 'user' : 'assistant', ts: r.ts, text });
    }
    return {
      id: String(c.id), cli: c.cli, nativeId: c.native_id, title: chatTitle(c), folder: c.folder, startedAt: c.started, updatedAt: c.updated, agent: c.agent === 1,
      total: c.n, messages: [...keep.values()].sort((a, b) => a.seq - b.seq), cut,
      ...(this.accountOf?.(c.path) ? { account: this.accountOf(c.path)! } : {}),
    };
  }

  /** The chat of a CLI conversation id (to open a held IDX chat from a hit, or a hit from an IDX chat). */
  byNative(cli: RecallCli, nativeId: string): ChatRow | undefined {
    return this.db.prepare('SELECT * FROM chats WHERE cli = ? AND native_id = ? ORDER BY agent, updated DESC LIMIT 1').get(cli, nativeId) as ChatRow | undefined;
  }
}

export function chatTitle(c: Pick<ChatRow, 'custom_title' | 'title' | 'first_prompt'>): string {
  return c.custom_title || c.title || (c.first_prompt ? oneLine(c.first_prompt, RECALL.text.shownTitleChars) : RECALL.copy.untitled);
}

/** A snippet with its match marks turned into [start, length] pairs. */
export function marks(raw: string): { snippet: string; matches: Array<[number, number]> } {
  const flat = raw.replace(/\s/g, ' ');
  let snippet = '';
  const matches: Array<[number, number]> = [];
  let open = -1;
  for (const ch of flat) {
    if (ch === MARK_OPEN) open = snippet.length;
    else if (ch === MARK_CLOSE) { if (open >= 0 && snippet.length > open) matches.push([open, snippet.length - open]); open = -1; }
    else snippet += ch;
  }
  return { snippet, matches };
}

export const RECALL_CLI_SET: ReadonlySet<string> = new Set(RECALL_CLIS);
