import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { closeSync, constants as fsConstants, copyFileSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import type { Stats } from 'node:fs';
import { basename, extname, isAbsolute, join, resolve, sep } from 'node:path';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { scrubSecrets } from '@idx/protocol/config-recall';
import { OUTPUTS, outputContinueText, outputKind, outputMime, type OutputKind } from '@idx/protocol/config-search';
import type { OutputFile, OutputPreview } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';
import { revealPath } from '../files/reveal.js';

/**
 * Copies of the files a chat wrote (reports, pictures, pages, documents). The copy lives in the app data folder, so it
 * stays when the working copy is removed. Code edits are not outputs. A copy that fails is skipped; the chat is not failed.
 */

/** `sent`: the agent handed it to the person (SendUserFile), so it is kept wherever it lives. */
export interface OutputKeepFile { path: string; sent?: boolean }

interface OutputRow {
  id: string;
  session_id: string;
  project_id: string;
  chat_title: string;
  source_path: string;
  name: string;
  kind: OutputKind;
  bytes: number;
  copy_path: string;
  excerpt: string | null;
  source_mtime: number | null;
  created_at: number;
}

export class OutputsService {
  private told: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly d: {
    db: Db;
    dataDir: string;
    now: () => number;
    log: (m: string, e?: unknown) => void;
    /** Tests only: what opens a file. Default is macOS `open`. */
    opener?: ((path: string) => Promise<void>) | undefined;
    /** IDX-1420: the chat's folders now, so a click re-checks that the file is still inside them. Unknown = open the kept copy. */
    folderOf?: ((sessionId: string) => { roots: string[] } | undefined) | undefined;
    /** ticket 1962: the list changed. Said once for a burst of files. */
    changed?: (() => void) | undefined;
  }) {}

  /** Copy each allowed file that sits inside one of `roots`. Never throws. */
  keep(sessionId: string, projectId: string, title: string, roots: readonly string[], files: readonly OutputKeepFile[]): void {
    for (const f of files) {
      try { this.one(sessionId, projectId, title, roots, f.path, f.sent === true); }
      catch (err) { this.d.log('output copy skipped', err); }
    }
  }

  /** Read recent file-write rows and copy anything still on disk. Runs off the start path. */
  backfill(folderOf: (sessionId: string) => { projectId: string; title: string; roots: string[] } | undefined): void {
    const timer = setTimeout(() => {
      try { this.backfillNow(folderOf); }
      catch (err) { this.d.log('output backfill failed', err); }
    }, OUTPUTS.backfillDelayMs);
    timer.unref?.();
  }

  /** ticket 1905: newest first, a slice at a time, down to where the last look ended. One read of every stored row held the engine for a second at each start. */
  private backfillNow(folderOf: (sessionId: string) => { projectId: string; title: string; roots: string[] } | undefined): void {
    const top = Number((this.d.db.prepare('SELECT max(rowid) AS r FROM messages').get() as { r: number | null }).r ?? 0);
    const saved = Number((this.d.db.prepare('SELECT value FROM settings WHERE key = ?').get(OUTPUTS.backfillKey) as { value: string } | undefined)?.value ?? 0);
    const low = saved > 0 && saved <= top ? saved : 0;
    const slice = this.d.db.prepare(`SELECT session_id, parts FROM messages WHERE rowid > ? AND rowid <= ? AND role = 'system' AND parts LIKE '%"type":"files_changed"%' ORDER BY rowid DESC`);
    let high = top;
    let left = OUTPUTS.backfillMessages;
    const step = (): void => {
      try {
        const from = Math.max(low, high - OUTPUTS.backfillSliceRows);
        const rows = (slice.all(from, high) as Array<{ session_id: string; parts: string }>).slice(0, left);
        this.keepFrom(rows, folderOf);
        left -= rows.length;
        high = from;
        if (high > low && left > 0) { setTimeout(step, OUTPUTS.backfillPauseMs).unref?.(); return; }
        this.d.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(OUTPUTS.backfillKey, String(top));
      } catch (err) { this.d.log('output backfill failed', err); }
    };
    step();
  }

  private keepFrom(rows: ReadonlyArray<{ session_id: string; parts: string }>, folderOf: (sessionId: string) => { projectId: string; title: string; roots: string[] } | undefined): void {
    for (const row of rows) {
      const where = folderOf(row.session_id);
      if (!where) continue;
      let parts: unknown;
      try { parts = JSON.parse(row.parts); } catch { continue; }
      if (!Array.isArray(parts)) continue;
      const files: OutputKeepFile[] = [];
      for (const p of parts) {
        if (!p || typeof p !== 'object' || (p as { type?: string }).type !== 'files_changed') continue;
        const list = (p as { files?: Array<{ path?: string }> }).files ?? [];
        for (const f of list) if (f?.path) files.push({ path: f.path });
      }
      if (files.length > 0) this.keep(row.session_id, where.projectId, where.title, where.roots, files);
    }
  }

  list(projectId?: string, query?: string): OutputFile[] {
    const where: string[] = [];
    const args: Array<string | number> = [];
    if (projectId) { where.push('project_id = ?'); args.push(projectId); }
    // ticket 1933: the words are asked of every file, not only of the newest rows on the page.
    for (const w of query?.trim().split(/\s+/).filter(Boolean) ?? []) {
      where.push("(name LIKE ? ESCAPE '\\' OR excerpt LIKE ? ESCAPE '\\' OR chat_title LIKE ? ESCAPE '\\')");
      args.push(likeWord(w), likeWord(w), likeWord(w));
    }
    const rows = this.d.db.prepare(`SELECT * FROM chat_outputs ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC LIMIT ?`)
      .all(...args, OUTPUTS.listLimit) as OutputRow[];
    return rows.map((r) => this.toFile(r));
  }

  /** Words must all appear in the name or the kept excerpt. `agents` limits to chats of those agents. */
  search(words: readonly string[], opts: { projectIds?: readonly string[] | undefined; since?: number | undefined; until?: number | undefined; agents?: readonly string[] | undefined; limit: number }): Array<OutputRow & { session_kind: string | null }> {
    if (words.length === 0) return [];
    const where: string[] = [];
    const args: Array<string | number> = [];
    if (opts.projectIds) { where.push(`o.project_id IN (${opts.projectIds.map(() => '?').join(', ')})`); args.push(...opts.projectIds); }
    if (opts.since !== undefined) { where.push('o.created_at >= ?'); args.push(opts.since); }
    if (opts.until !== undefined) { where.push('o.created_at <= ?'); args.push(opts.until); }
    if (opts.agents && opts.agents.length > 0) {
      const agy = opts.agents.includes('antigravity');
      const kinds = opts.agents.filter((a) => a !== 'antigravity');
      const parts: string[] = [];
      if (kinds.length > 0) { parts.push(`s.kind IN (${kinds.map(() => '?').join(', ')})`); args.push(...kinds); }
      if (agy) parts.push(`s.profile_id IN (SELECT id FROM profiles WHERE kind LIKE 'antigravity%')`);
      if (parts.length > 0) where.push(`(${parts.join(' OR ')})`);
    }
    // ticket 1933: every word is in the query, before the limit, so an old file is found too.
    for (const w of words) {
      where.push("(o.name LIKE ? ESCAPE '\\' OR o.excerpt LIKE ? ESCAPE '\\')");
      args.push(likeWord(w), likeWord(w));
    }
    return this.d.db.prepare(`SELECT o.*, s.kind AS session_kind FROM chat_outputs o LEFT JOIN sessions s ON s.id = o.session_id WHERE ${where.join(' AND ')} ORDER BY o.created_at DESC LIMIT ?`)
      .all(...args, opts.limit) as Array<OutputRow & { session_kind: string | null }>;
  }

  preview(id: string): OutputPreview {
    const row = this.row(id);
    const gone = !existsSync(row.source_path);
    // ticket 1918: the file as it is now; the kept copy only when the original is gone (or is now a link out of the chat's folder).
    const path = this.liveSource(row) ?? (existsSync(row.copy_path) ? row.copy_path : '');
    const madeBy = this.madeBy(row);
    const base = { id: row.id, kind: row.kind, name: row.name, sourceGone: gone, ...(madeBy ? { madeBy } : {}) };
    if (!path) return { ...base, sourceGone: true, missing: true, note: OUTPUTS.copy.missing };
    try {
      const size = statSync(path).size;
      if (row.kind === 'image' || row.kind === 'pdf') {
        if (size > OUTPUTS.previewBytes) return { ...base, note: OUTPUTS.copy.tooBig };
        const dataUrl = `data:${outputMime(row.name, row.kind)};base64,${readFileSync(path).toString('base64')}`;
        return { ...base, dataUrl, ...(gone ? { note: OUTPUTS.copy.sourceGone } : {}) };
      }
      if (size > OUTPUTS.previewBytes) return { ...base, note: OUTPUTS.copy.tooBig };
      const whole = readFileSync(path, 'utf8');
      const cut = whole.length > OUTPUTS.previewChars;
      // A page cut mid-markup draws wrong: say it is too large instead.
      if (cut && row.kind === 'html') return { ...base, note: OUTPUTS.copy.tooBig };
      const text = scrubSecrets(cut ? whole.slice(0, OUTPUTS.previewChars) : whole);
      return { ...base, text, ...(cut ? { cut: true, note: OUTPUTS.copy.cut } : gone ? { note: OUTPUTS.copy.sourceGone } : {}) };
    } catch (err) {
      this.d.log('output preview failed', err);
      return { ...base, missing: true, note: OUTPUTS.copy.previewFailed };
    }
  }

  private liveSource(row: OutputRow): string | null {
    let link: boolean;
    try { link = lstatSync(row.source_path).isSymbolicLink(); } catch { return null; }
    if (!link) return row.source_path;
    return realInside(this.d.folderOf?.(row.session_id)?.roots ?? [], row.source_path);
  }

  /** The message of the chat that made (or sent) the file, newest first, so the page can go to it. */
  private madeBy(row: OutputRow): { messageId: string; ts: number } | null {
    const needle = JSON.stringify(row.source_path).slice(1, -1);
    const hit = this.d.db.prepare(`SELECT id, ts FROM messages WHERE session_id = ? AND role IN ('assistant', 'system') AND instr(parts, ?) > 0 ORDER BY ts DESC, rowid DESC LIMIT 1`)
      .get(row.session_id, needle) as { id: string; ts: number } | undefined;
    return hit ? { messageId: hit.id, ts: hit.ts } : null;
  }

  async reveal(id: string): Promise<{ ok: true; path: string }> {
    const path = this.livingPath(id);
    await revealPath({ path, app: 'finder' });
    return { ok: true, path };
  }

  async open(id: string): Promise<{ ok: true }> {
    // IDX-1411: the desktop's open guard does not see this path. A link named report.html that points at a script would be handed to the OS
    // as that script (Terminal runs an executable one). Resolve every link; open only a real document.
    // IDX-1420: the source is re-checked against the chat's folders at the click (a file can become a link out of the folder after it was
    // kept); with the folders unknown, the kept copy is opened. A document with an execute bit (every file on exFAT or from some zips) opens
    // as a private copy without it, instead of being refused.
    const row = this.row(id);
    const path = this.openable(row);
    const opener = this.d.opener ?? ((p: string) => new Promise<void>((resolvePromise, reject) => { execFile('open', [p], (err) => (err ? reject(err) : resolvePromise())); }));
    await opener(path);
    return { ok: true };
  }

  continue(id: string): { projectId: string; text: string; name: string } {
    const row = this.row(id);
    if (row.project_id === '00000000-0000-4000-8000-000000000000') throw new RpcError(RpcErrorCode.Conflict, OUTPUTS.copy.noProject);
    const path = existsSync(row.source_path) ? row.source_path : row.copy_path;
    return { projectId: row.project_id, name: row.name, text: outputContinueText(row.name, path, (row.excerpt ?? '').slice(0, OUTPUTS.continueExcerpt)) };
  }

  /**
   * What to hand the OS for this output: the real source when it is still a regular document inside the chat's folders, else the kept copy
   * inside the data folder; a file with an execute bit is replaced by a private copy without it. Anything else is a Conflict / NotFound.
   */
  private openable(row: OutputRow): string {
    const roots = this.d.folderOf ? this.d.folderOf(row.session_id)?.roots : undefined;
    const keptDir = join(this.d.dataDir, OUTPUTS.dirName);
    let real: string | null = null;
    if (existsSync(row.source_path)) {
      // No folders known (tests and older callers without folderOf keep the old behaviour of trusting the resolved source).
      real = roots && roots.length > 0 ? realInside(roots, row.source_path) : this.d.folderOf ? null : safeReal(row.source_path);
      if (real === null && !existsSync(row.copy_path)) throw new RpcError(RpcErrorCode.Conflict, OUTPUTS.copy.refusedOpen);
    }
    if (real === null) {
      if (!existsSync(row.copy_path)) throw new RpcError(RpcErrorCode.NotFound, OUTPUTS.copy.missing);
      real = realInside([keptDir], row.copy_path);
      if (real === null) throw new RpcError(RpcErrorCode.Conflict, OUTPUTS.copy.refusedOpen);
    }
    let st: Stats;
    try { st = statSync(real); } catch { throw new RpcError(RpcErrorCode.NotFound, OUTPUTS.copy.missing); }
    if (!st.isFile() || outputKind(basename(real)) === null) throw new RpcError(RpcErrorCode.Conflict, OUTPUTS.copy.refusedOpen);
    if ((st.mode & 0o111) === 0) return real;
    return this.privateCopy(row, real, st);
  }

  /** A copy without an execute bit in the data folder, read through a descriptor that refuses a link and must be the file just checked. */
  private privateCopy(row: OutputRow, real: string, checked: Stats): string {
    if (checked.size > OUTPUTS.maxBytes) throw new RpcError(RpcErrorCode.Conflict, OUTPUTS.copy.refusedOpen);
    let fd: number;
    try { fd = openSync(real, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW); } catch { throw new RpcError(RpcErrorCode.Conflict, OUTPUTS.copy.refusedOpen); }
    let bytes: Buffer;
    try {
      const st = fstatSync(fd);
      if (!st.isFile() || st.ino !== checked.ino || st.dev !== checked.dev || st.size > OUTPUTS.maxBytes) throw new RpcError(RpcErrorCode.Conflict, OUTPUTS.copy.refusedOpen);
      bytes = Buffer.alloc(st.size);
      let off = 0;
      while (off < st.size) { const n = readSync(fd, bytes, off, st.size - off, off); if (n <= 0) break; off += n; }
      bytes = bytes.subarray(0, off);
    } finally { closeSync(fd); }
    const dir = join(this.d.dataDir, OUTPUTS.dirName, row.id, 'open');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const out = join(dir, safeName(basename(real)));
    const tmp = `${out}.${process.pid}.tmp`;
    writeFileSync(tmp, bytes, { mode: 0o600 });
    renameSync(tmp, out);
    return out;
  }

  private livingPath(id: string): string {
    const row = this.row(id);
    if (existsSync(row.source_path)) return row.source_path;
    if (existsSync(row.copy_path)) return row.copy_path;
    throw new RpcError(RpcErrorCode.NotFound, OUTPUTS.copy.missing);
  }

  private row(id: string): OutputRow {
    const row = this.d.db.prepare('SELECT * FROM chat_outputs WHERE id = ?').get(id) as OutputRow | undefined;
    if (!row) throw new RpcError(RpcErrorCode.NotFound, OUTPUTS.copy.missing);
    return row;
  }

  private toFile(r: OutputRow): OutputFile {
    return {
      id: r.id, sessionId: r.session_id, projectId: r.project_id, chatTitle: r.chat_title || OUTPUTS.copy.chatGone,
      name: r.name, kind: r.kind, bytes: r.bytes, createdAt: r.created_at, sourceGone: !existsSync(r.source_path),
    };
  }

  private one(sessionId: string, projectId: string, title: string, roots: readonly string[], rawPath: string, sent: boolean): void {
    const kind = outputKind(rawPath);
    if (!kind) return;
    const abs = isAbsolute(rawPath) ? rawPath : resolve(roots[0] ?? '', rawPath);
    if (!existsSync(abs)) return;
    // IDX-1411: the file itself, links resolved, must be inside the folder and be a document too. A link out of the folder is not copied.
    const real = sent ? safeReal(abs) : realInside(roots, abs);
    if (real === null || outputKind(basename(real)) === null) return;
    const st = statSync(real);
    if (!st.isFile() || st.size > OUTPUTS.maxBytes || st.size <= 0) return;
    const id = createHash('sha1').update(`${sessionId}\0${abs}`).digest('hex');
    const prev = this.d.db.prepare('SELECT source_mtime, copy_path FROM chat_outputs WHERE session_id = ? AND source_path = ?').get(sessionId, abs) as { source_mtime: number | null; copy_path: string } | undefined;
    if (prev && prev.source_mtime === st.mtimeMs && existsSync(prev.copy_path)) return;
    const safe = safeName(basename(abs));
    const dir = join(this.d.dataDir, OUTPUTS.dirName, id);
    mkdirSync(dir, { recursive: true });
    const copy = join(dir, safe);
    copyFileSync(real, copy);
    const excerpt = textExcerpt(real, kind);
    this.d.db.prepare(`INSERT INTO chat_outputs (id, session_id, project_id, chat_title, source_path, name, kind, bytes, copy_path, excerpt, source_mtime, created_at)
      VALUES (@id, @session_id, @project_id, @chat_title, @source_path, @name, @kind, @bytes, @copy_path, @excerpt, @source_mtime, @created_at)
      ON CONFLICT(session_id, source_path) DO UPDATE SET
        chat_title = excluded.chat_title, name = excluded.name, kind = excluded.kind, bytes = excluded.bytes,
        copy_path = excluded.copy_path, excerpt = excluded.excerpt, source_mtime = excluded.source_mtime,
        -- ticket 1962: a file written again is the newest one; copying an unchanged file again keeps its date.
        created_at = CASE WHEN source_mtime IS excluded.source_mtime THEN created_at ELSE excluded.created_at END`)
      .run({
        id, session_id: sessionId, project_id: projectId, chat_title: title.slice(0, 200), source_path: abs, name: basename(abs),
        kind, bytes: st.size, copy_path: copy, excerpt, source_mtime: st.mtimeMs, created_at: this.d.now(),
      });
    if (this.told === undefined && this.d.changed) {
      this.told = setTimeout(() => { this.told = undefined; this.d.changed?.(); }, OUTPUTS.changedAfterMs);
      this.told.unref?.();
    }
  }
}

const likeWord = (w: string): string => `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** IDX-1420: a file-system-safe name of at most 120 characters that keeps its extension (the kind and the app that opens it come from it). */
export function safeName(name: string): string {
  const clean = name.replace(/[^\w.\- ]+/g, '_');
  const ext = extname(clean).slice(0, 16);
  const stem = clean.slice(0, clean.length - extname(clean).length);
  return `${stem.slice(0, 120 - ext.length)}${ext}` || 'file';
}

function safeReal(file: string): string | null {
  try { return realpathSync(file); } catch { return null; }
}

/** `file` with every link resolved when it lies inside one of `roots` (also resolved); else null. */
function realInside(roots: readonly string[], file: string): string | null {
  let real: string;
  try { real = realpathSync(file); } catch { return null; }
  for (const root of roots) {
    if (!root) continue;
    let base: string;
    try { base = realpathSync(root); } catch { continue; }
    if (real === base || real.startsWith(base.endsWith(sep) ? base : base + sep)) return real;
  }
  return null;
}

function textExcerpt(path: string, kind: OutputKind): string | null {
  if (kind === 'image' || kind === 'pdf') return null;
  try { return scrubSecrets(readFileSync(path, 'utf8').slice(0, OUTPUTS.excerptChars)); }
  catch { return null; }
}
