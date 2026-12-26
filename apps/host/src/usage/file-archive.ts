import { createHash } from 'node:crypto';
import { cpus, loadavg } from 'node:os';
import { mkdir, open, stat, truncate } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { USAGE_LEDGER_STORE } from '@idx/protocol/config-usage-ledger';
import { DISK_SPACE } from '@idx/protocol/config-disk-space';
import type { Db } from '../db/database.js';
import { listChatFiles, type ChatFile, type RecallHomes } from '../recall/sources.js';

/**
 * IDX-1595: an append-only archive of each agent's saved chat files, in the app's own data folder. Agents delete their files after about a month (Claude Code:
 * `cleanupPeriodDays`, default 30), and the usage record must outlive them. Rules:
 * - The originals are only ever READ (opened 'r'): never changed, moved or deleted.
 * - A file that GREW (the same first bytes, more after) has only its new bytes appended to its archive copy; a file that was REWRITTEN or shrank is kept as
 *   a second version beside the first (`.v2`): nothing in the archive is ever overwritten or deleted by this code.
 * - `usage_archive` is the checksum list (sha256 of each archived version, its size, when). It stores a hash of the source path, never the path.
 * - A size limit (`usageArchiveCapGb`): at the limit new bytes are not copied, and one plain line says so.
 * - Behind the Labs row `usage.archive` (ships On): Off stops copying at once and never deletes the archive. Also follows the one `usageTracking` switch, honours
 *   "off means off" per agent (a switched-off agent's folder is never opened), never runs at host start (first pass after `work.firstMs`), pauses between files
 *   and while the Mac is busy, and copies in pieces so it never holds the host's thread.
 */

const W = USAGE_LEDGER_STORE.work;

export interface ArchiveDeps {
  db: Db;
  /** The app's data folder; the archive lives in `<dataDir>/usage-archive`. */
  dataDir: string;
  now: () => number;
  log: (msg: string, err?: unknown) => void;
  /** Labs row on AND `usageTracking` on. */
  enabled: () => boolean;
  capBytes: () => number;
  homes: () => RecallHomes;
  skip?: (() => ReadonlySet<string>) | undefined;
  busy?: (() => boolean) | undefined;
  /** ticket 1867: true while free disk space is low: nothing new is copied. */
  lowSpace?: (() => boolean) | undefined;
  /** ticket 1933: a pass left files uncopied because of the size limit (the windows say so once). */
  full?: ((line: string, capBytes: number) => void) | undefined;
  list?: ((skip: ReadonlySet<string>) => Promise<ChatFile[]>) | undefined;
  sleep?: ((ms: number) => Promise<void>) | undefined;
}

export interface ArchiveResult { files: number; bytes: number; skippedForCap: number; stopped: boolean }

interface Held { version: number; rel_name: string; bytes: number; sha256: string }

const defaultBusy = (): boolean => loadavg()[0]! > cpus().length;
const keyOf = (path: string): string => createHash('sha1').update(path).digest('hex').slice(0, 20);
const safeName = (s: string): string => s.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120);

export class FileArchive {
  #running: Promise<ArchiveResult> | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #stopped = false;
  #lastAt: number | null = null;
  #capReached = false;
  #lowSpace = false;

  constructor(private readonly d: ArchiveDeps) {}

  get dir(): string { return join(this.d.dataDir, USAGE_LEDGER_STORE.archive.dir); }

  start(): void {
    if (this.#stopped) return;
    this.#schedule(W.firstMs + 30_000);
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
      void this.passNow().catch((e) => { this.d.log('usage archive failed', e); }).finally(() => { this.#schedule(W.everyMs); });
    }, ms);
    t.unref?.();
    this.#timer = t;
  }

  lastRunAt(): number | null { return this.#lastAt; }
  capReached(): boolean { return this.#capReached; }
  capBytes(): number { return this.d.capBytes(); }
  running(): boolean { return this.#running !== null; }

  stats(): { files: number; bytes: number } {
    try {
      const r = this.d.db.prepare('SELECT COUNT(DISTINCT source_key) AS f, COALESCE(SUM(bytes), 0) AS b FROM usage_archive').get() as { f: number; b: number };
      return { files: r.f, bytes: r.b };
    } catch { return { files: 0, bytes: 0 }; }
  }

  /** The one plain line to show when the limit stopped the copying (null otherwise). */
  capLine(): string | null {
    if (this.#lowSpace) return DISK_SPACE.copy.archivePaused;
    if (!this.#capReached) return null;
    const cap = this.d.capBytes();
    return USAGE_LEDGER_STORE.copy.capReached((this.stats().bytes / 1e9).toFixed(1), Math.round(cap / 1e9));
  }

  passNow(): Promise<ArchiveResult> {
    if (this.#running) return this.#running;
    const p = this.#pass().finally(() => { this.#running = null; });
    this.#running = p;
    return p;
  }

  async #pause(ms: number): Promise<void> {
    if (this.d.sleep) return this.d.sleep(ms);
    await new Promise<void>((r) => { const t = setTimeout(r, ms); t.unref?.(); });
  }

  async #pass(): Promise<ArchiveResult> {
    const out: ArchiveResult = { files: 0, bytes: 0, skippedForCap: 0, stopped: false };
    if (!this.d.enabled()) return out;
    const skip = this.d.skip?.() ?? new Set<string>();
    const listed = this.d.list ? await this.d.list(skip) : (await listChatFiles(this.d.homes(), skip)).files;
    await mkdir(this.dir, { recursive: true });
    const busy = this.d.busy ?? defaultBusy;
    let used = this.stats().bytes;
    const cap = this.d.capBytes();
    this.#capReached = false;
    this.#lowSpace = false;
    // IDX-1681: a file that has not changed is skipped with a hash and a lookup and no pause, so a long list was one unbroken stretch of the host's thread.
    // The walk gives the thread back after every `work.sliceMs`.
    let sliceAt = Date.now();
    for (const f of listed) {
      if (Date.now() - sliceAt >= W.sliceMs) { await this.#pause(busy() ? W.busyPauseMs : W.pauseMs); sliceAt = Date.now(); }
      if (this.#stopped || !this.d.enabled()) { out.stopped = true; break; }
      if (skip.has(f.cli)) continue;
      const key = keyOf(f.path);
      const held = this.#latest(key);
      if (held && held.bytes === f.size) continue; // unchanged
      const need = held && f.size > held.bytes ? f.size - held.bytes : f.size;
      if (this.d.lowSpace?.()) { this.#lowSpace = true; out.stopped = true; break; }
      if (used + need > cap) { this.#capReached = true; out.skippedForCap++; continue; }
      if (busy()) await this.#pause(W.busyPauseMs);
      try {
        const added = await this.#archive(f, key, held);
        if (added > 0) { used += added; out.bytes += added; out.files++; }
      } catch (e) { this.d.log('usage archive: a file could not be copied', e); }
      await this.#pause(W.pauseMs);
    }
    this.#lastAt = this.d.now();
    const line = this.capLine();
    if (this.#capReached && line) this.d.full?.(line, cap);
    return out;
  }

  /** IDX-1681: prepared once (one lookup per listed file, thousands per pass). */
  #latestStmt: ReturnType<Db['prepare']> | null = null;
  #latest(key: string): Held | undefined {
    this.#latestStmt ??= this.d.db.prepare('SELECT version, rel_name, bytes, sha256 FROM usage_archive WHERE source_key = ? ORDER BY version DESC LIMIT 1');
    return this.#latestStmt.get(key) as Held | undefined;
  }

  /** Copies one file (or just its grown tail). Returns the bytes added to the archive. Nothing is recorded unless the whole piece was read. */
  async #archive(f: ChatFile, key: string, held: Held | undefined): Promise<number> {
    const src = await open(f.path, 'r'); // read only
    try {
      const size = (await src.stat()).size; // the size NOW; exactly this many bytes are taken
      const buf = Buffer.allocUnsafe(W.copyChunkBytes);
      const sha = createHash('sha256');
      let version = 1;
      let rel = `${f.cli}/${key.slice(0, 8)}-${safeName(basename(f.path))}`;
      let mode: 'new' | 'append' = 'new';
      let start = 0;
      if (held) {
        // The same first bytes?  Hash them (they are also part of the new whole-file checksum).
        let pos = 0;
        const prefix = createHash('sha256');
        while (pos < held.bytes && pos < size) {
          const { bytesRead } = await src.read(buf, 0, Math.min(buf.length, held.bytes - pos), pos);
          if (bytesRead <= 0) break;
          prefix.update(buf.subarray(0, bytesRead));
          sha.update(buf.subarray(0, bytesRead));
          pos += bytesRead;
        }
        if (size > held.bytes && pos === held.bytes && prefix.digest('hex') === held.sha256) { mode = 'append'; start = held.bytes; version = held.version; rel = held.rel_name; }
        else { version = held.version + 1; rel = `${held.rel_name.replace(/\.v\d+$/, '')}.v${version}`; start = 0; }
      }
      const full = join(this.dir, rel);
      await mkdir(join(this.dir, f.cli), { recursive: true });
      // A crash between appending and recording leaves the archive file longer than its record: cut it back to what was recorded (our own file, never the original).
      if (mode === 'append') { try { if ((await stat(full)).size > held!.bytes) await truncate(full, held!.bytes); } catch { /* missing: treated as a new copy below */ } }
      const wsum = mode === 'append' ? sha : createHash('sha256');
      const dst = await open(full, mode === 'append' ? 'a' : 'wx').catch(async (e: NodeJS.ErrnoException) => {
        if (e.code === 'EEXIST') return open(full, 'w'); // our own earlier, unrecorded partial copy
        throw e;
      });
      let pos = start;
      let wrote = 0;
      try {
        while (pos < size) {
          const { bytesRead } = await src.read(buf, 0, Math.min(buf.length, size - pos), pos);
          if (bytesRead <= 0) break;
          const piece = buf.subarray(0, bytesRead);
          wsum.update(piece);
          await dst.write(piece);
          pos += bytesRead;
          wrote += bytesRead;
          await new Promise<void>((r) => { setImmediate(r); });
        }
      } finally { await dst.close(); }
      if (pos !== size) throw new Error('the source shrank while it was copied; nothing recorded');
      const now = this.d.now();
      const digest = wsum.digest('hex');
      this.d.db.prepare(`INSERT INTO usage_archive (source_key, version, agent, rel_name, bytes, sha256, first_at, updated_at) VALUES (?,?,?,?,?,?,?,?)
        ON CONFLICT(source_key, version) DO UPDATE SET bytes = excluded.bytes, sha256 = excluded.sha256, updated_at = excluded.updated_at`)
        .run(key, version, f.cli, rel, size, digest, now, now);
      return wrote;
    } finally { await src.close(); }
  }
}
