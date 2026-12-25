import { createHash } from 'node:crypto';
import { cpus, loadavg } from 'node:os';
import { basename } from 'node:path';
import { USAGE_LEDGER_STORE } from '@idx/protocol/config-usage-ledger';
import { section } from '../health/loop-watch.js';
import type { Db } from '../db/database.js';
import { readHead, readLinesFrom } from '../recall/lines.js';
import { listChatFiles, listSessionFiles, type ChatFile, type RecallHomes } from '../recall/sources.js';
import { claudeUsageLine } from './claude-file-lines.js';
import type { MessageLedger, MessageRowInput } from './message-ledger.js';

/**
 * IDX-1595 (b, c): the background reader over the agents' saved chat files. It finds the files the app already knows how to find (the Past chats
 * listing), reads each one from where it stopped last time, and writes one ledger row per reply, deduped by the reply's own message id, so a reply written on
 * several lines, copied into a backup or mirror, resumed into a new file, or already seen live counts ONCE. The first pass over files it has never read IS the
 * backfill. Read-only (files opened 'r'); nothing is written but IDX's own rows. Claude chat files carry per-reply usage with an id, so they are read; the
 * other agents' files are kept in the archive (file-archive.ts) but not read for usage yet (docs/adapters/usage.md says why, per agent).
 *
 * Budget: everything runs in slices of at most `work.sliceMs` with a pause between (longer when the Mac is busy), never at host start, one pass at a time. The
 * host's stall watch (loop-watch.ts) names anything that holds the thread; a test holds this to well under 100 ms at 600,000 rows and 150,000 replies.
 */

const W = USAGE_LEDGER_STORE.work;
const BACKFILL_KEY = '__backfill_done__';

export interface FileScanDeps {
  db: Db;
  ledger: MessageLedger;
  now: () => number;
  log: (msg: string, err?: unknown) => void;
  homes: () => RecallHomes;
  /** Agents switched off: their folders are never opened. */
  skip?: (() => ReadonlySet<string>) | undefined;
  /** The chat that holds a Claude session id, if any (its project and account ride on the rows). */
  held?: ((sessionId: string) => { sessionId: string; projectId: string; profileId: string } | undefined) | undefined;
  projectOf?: ((folder: string) => string | undefined) | undefined;
  /** The account and plan label whose own folder holds this file. Absent or undefined = not known (null on the row). */
  accountOfFile?: ((file: string) => { id: string; plan: string | null } | undefined) | undefined;
  /** True while the Mac is busy: the pass pauses longer between slices. Default: one-minute load above the CPU count. */
  busy?: (() => boolean) | undefined;
  /** Test hook: the listing (default: the Past chats listing). */
  list?: ((skip: ReadonlySet<string>) => Promise<ChatFile[]>) | undefined;
  /** Test hook: pause between slices (default setTimeout). */
  sleep?: ((ms: number) => Promise<void>) | undefined;
  /** Called after a pass wrote rows (the resets sweep rides on it). */
  afterPass?: (() => void) | undefined;
}

export interface ScanResult { files: number; rows: number; linesTooLong: number; backfillDone: boolean; stopped: boolean }

const keyOf = (path: string): string => createHash('sha1').update(path).digest('hex').slice(0, 20);
const defaultBusy = (): boolean => loadavg()[0]! > cpus().length;

export class FileScan {
  #running: Promise<ScanResult> | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #stopped = false;
  #lastAt: number | null = null;
  #filesRead = 0;

  constructor(private readonly d: FileScanDeps) {}

  /** The first pass runs after `work.firstMs`, then every `work.everyMs`. Never at host start itself. */
  start(): void {
    if (this.#stopped) return;
    this.#schedule(W.firstMs);
  }

  stop(): void {
    this.#stopped = true;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }

  #schedule(ms: number): void {
    if (this.#stopped) return;
    if (this.#timer) clearTimeout(this.#timer);
    const t = setTimeout(() => {
      if (this.#timer === t) this.#timer = null;
      void this.passNow().catch((e) => { this.d.log('usage file scan failed', e); }).finally(() => { this.#schedule(W.everyMs); });
    }, ms);
    t.unref?.();
    this.#timer = t;
  }

  running(): boolean { return this.#running !== null; }
  lastScanAt(): number | null { return this.#lastAt; }
  filesRead(): number { return this.#filesRead; }
  backfillDone(): boolean { return this.#has(BACKFILL_KEY); }
  linesTooLong(): number { try { return (this.d.db.prepare('SELECT COALESCE(SUM(lines_too_long), 0) AS n FROM usage_file_cursor').get() as { n: number }).n; } catch { return 0; } }

  /** One pass now (one at a time; a second caller waits for the running one). */
  passNow(): Promise<ScanResult> {
    if (this.#running) return this.#running;
    const p = this.#pass().finally(() => { this.#running = null; });
    this.#running = p;
    return p;
  }

  /** Ticket 1986: one conversation and its helpers, now (a chat in its terminal). Rows dedupe, so a pass running beside it is harmless. */
  async readSession(folder: string, sessionId: string): Promise<void> {
    if (this.#stopped || !this.d.ledger.enabled() || this.d.skip?.().has('claude')) return;
    let sliceAt = Date.now();
    for (const f of await listSessionFiles(this.d.homes(), folder, sessionId)) {
      const key = keyOf(f.path);
      const cur = this.#cursor(key);
      if (Date.now() - sliceAt >= W.sliceMs) { await this.#pause(W.pauseMs); sliceAt = Date.now(); if (this.#stopped) return; }
      if (cur && cur.size === f.size && cur.mtime_ms === f.mtimeMs) continue;
      await this.#file(f, key, cur);
    }
    // Ticket 1998: no after-pass step here: it goes through every stored usage reading, and the next full pass does it.
  }

  #has(key: string): boolean { try { return this.d.db.prepare('SELECT 1 FROM usage_file_cursor WHERE file_key = ?').get(key) !== undefined; } catch { return false; } }

  async #pause(ms: number): Promise<void> {
    if (this.d.sleep) return this.d.sleep(ms);
    await new Promise<void>((r) => { const t = setTimeout(r, ms); t.unref?.(); });
  }

  /** IDX-1681: prepared once (a pass looks up thousands of files; compiling the statement each time was most of the cost of a skipped file). */
  #cursorStmt: ReturnType<Db['prepare']> | null = null;
  #cursor(key: string): { size: number; mtime_ms: number; read_offset: number; head_sum: string | null } | undefined {
    this.#cursorStmt ??= this.d.db.prepare('SELECT size, mtime_ms, read_offset, head_sum FROM usage_file_cursor WHERE file_key = ?');
    return this.#cursorStmt.get(key) as { size: number; mtime_ms: number; read_offset: number; head_sum: string | null } | undefined;
  }

  async #pass(): Promise<ScanResult> {
    const out: ScanResult = { files: 0, rows: 0, linesTooLong: 0, backfillDone: this.backfillDone(), stopped: false };
    if (!this.d.ledger.enabled()) return out;
    const skip = this.d.skip?.() ?? new Set<string>();
    if (skip.has('claude')) return out;
    const listed = this.d.list ? await this.d.list(skip) : (await listChatFiles(this.d.homes(), skip)).files;
    const files = listed.filter((f) => f.format === 'claude');
    const busy = this.d.busy ?? defaultBusy;
    let reachedCap = false;
    let pending = 0;
    // IDX-1681: a file that has not changed costs a hash and a lookup and used to cost no pause at all, so a long list was one unbroken stretch of the host's
    // thread. The walk now gives the thread back after every `work.sliceMs`, like the reading does.
    let sliceAt = Date.now();
    for (const f of files) {
      if (Date.now() - sliceAt >= W.sliceMs) { await this.#pause(busy() ? W.busyPauseMs : W.pauseMs); sliceAt = Date.now(); }
      if (this.#stopped || !this.d.ledger.enabled()) { out.stopped = true; break; }
      const key = keyOf(f.path);
      const cur = this.#cursor(key);
      if (cur && cur.size === f.size && cur.mtime_ms === f.mtimeMs) continue;
      if (out.files >= W.filesPerPass) { reachedCap = true; pending++; continue; }
      if (busy()) await this.#pause(W.busyPauseMs);
      try {
        const r = await this.#file(f, key, cur);
        out.rows += r.rows; out.linesTooLong += r.tooLong; out.files++; this.#filesRead++;
      } catch (e) { this.d.log('usage file scan: a file could not be read', e); }
    }
    this.#lastAt = this.d.now();
    if (!out.stopped && !reachedCap && pending === 0 && !out.backfillDone) {
      this.d.db.prepare("INSERT OR IGNORE INTO usage_file_cursor (file_key, agent, ino, size, mtime_ms, read_offset, lines_too_long, seen_at) VALUES (?, 'meta', NULL, 0, 0, 0, 0, ?)").run(BACKFILL_KEY, this.d.now());
      out.backfillDone = true;
    }
    if (out.rows > 0) { try { this.d.afterPass?.(); } catch (e) { this.d.log('usage file scan: after-pass step failed', e); } }
    return out;
  }

  async #file(f: ChatFile, key: string, cur: { size: number; mtime_ms: number; read_offset: number; head_sum: string | null } | undefined): Promise<{ rows: number; tooLong: number }> {
    // The head of the file tells a file that grew from one that was replaced; a replaced one is read again from the start (rows dedupe, so this only costs time).
    const headLen = 4096;
    let from = 0;
    if (cur && f.size >= cur.read_offset && cur.head_sum !== null) {
      const head = await readHead(f.path, Math.min(headLen, cur.read_offset)).catch(() => '');
      if (sum(head) === cur.head_sum) from = cur.read_offset;
    }
    const helperFile = f.agent;
    const helperId = helperFile ? basename(f.path, '.jsonl') : null;
    const sessionId = f.nativeId.includes('/') ? f.nativeId.slice(0, f.nativeId.indexOf('/')) : f.nativeId;
    const held = this.d.held?.(sessionId);
    const acct = held ? undefined : this.d.accountOfFile?.(f.path);
    const batch: MessageRowInput[] = [];
    const chats = new Map<string, number>(); // chat id -> newest reply time seen (for dropping its whole-turn rows)
    let rows = 0;
    let sliceAt = Date.now();
    let folder: string | undefined;
    let project: string | null | undefined = held?.projectId;
    const flush = (): void => {
      if (batch.length === 0) return;
      rows += section('usage file scan: save replies', () => this.d.ledger.upsertMany(batch));
      batch.length = 0;
    };
    const maybeYield = async (): Promise<void> => {
      if (Date.now() - sliceAt < W.sliceMs) return;
      flush();
      await this.#pause((this.d.busy ?? defaultBusy)() ? W.busyPauseMs : W.pauseMs);
      sliceAt = Date.now();
    };
    const read = await readLinesFrom(f.path, from, async (line) => {
      const u = claudeUsageLine(line, helperFile, helperId);
      if (u) {
        if (folder === undefined && u.folder) { folder = u.folder; if (project === undefined) project = this.d.projectOf?.(folder) ?? null; }
        batch.push({
          key: `claude:${u.messageId}`, ts: u.ts, agent: 'claude', accountId: held?.profileId ?? acct?.id ?? null, plan: acct?.plan ?? null, model: u.model,
          inTokens: u.inTokens, outTokens: u.outTokens, cacheWriteTokens: u.cacheWriteTokens, cacheWrite1hTokens: u.cacheWrite1hTokens, cacheReadTokens: u.cacheReadTokens,
          source: 'file', chatId: held?.sessionId ?? null, outsideKey: held ? null : `claude:${sessionId}`, projectId: project ?? null,
          role: u.helper ? 'helper' : 'main', helperId: u.helperId,
        });
        if (held) chats.set(held.sessionId, Math.max(chats.get(held.sessionId) ?? 0, u.ts));
        if (batch.length >= W.batchRows) flush();
      }
      await maybeYield();
    }, { chunkBytes: W.chunkBytes, maxLineBytes: W.maxLineBytes });
    flush();
    for (const [chat, ts] of chats) section('usage file scan: drop whole-turn rows', () => this.d.ledger.dropTurnRows(chat, ts + 60_000));
    const headSum = sum(await readHead(f.path, Math.min(headLen, read.offset)).catch(() => ''));
    this.d.db.prepare(`INSERT INTO usage_file_cursor (file_key, agent, ino, size, mtime_ms, read_offset, head_sum, lines_too_long, seen_at) VALUES (?,?,?,?,?,?,?,?,?)
      ON CONFLICT(file_key) DO UPDATE SET ino = excluded.ino, size = excluded.size, mtime_ms = excluded.mtime_ms, read_offset = excluded.read_offset, head_sum = excluded.head_sum,
      lines_too_long = usage_file_cursor.lines_too_long + excluded.lines_too_long, seen_at = excluded.seen_at`)
      .run(key, 'claude', f.ino, f.size, f.mtimeMs, read.offset, headSum, read.skipped, this.d.now());
    return { rows, tooLong: read.skipped };
  }
}

const sum = (s: string): string => createHash('sha1').update(s).digest('hex');
