/**
 * IDX-67 observability, the node half: a size/age-rotated JSON-lines log and the error-record store. Used by the
 * Electron main process and the host (never the renderer). Writes are synchronous and small (one line), so two
 * processes appending to the same errors file interleave whole lines (O_APPEND).
 */
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DAY_MS, DATA_PERMISSIONS, OBSERVABILITY } from './config.js';
import { ErrorRecord, describeError, redact, safeContext, type ErrorRecordInput, type LogLevel } from './observability.js';

const FILE_MODE = DATA_PERMISSIONS.fileMode;

export interface RotationLimits { maxBytes: number; maxFiles: number; maxAgeDays: number }

/**
 * Appends lines to `path`; when the file would pass `maxBytes` it becomes `path.1` (`.1` → `.2` …, the oldest beyond
 * `maxFiles` is deleted). Rotated files older than `maxAgeDays` are deleted at open and at each rotation.
 */
export class RotatingFile {
  private size: number;
  /** IDX-1710: lines that could not be written since the last write that worked. */
  private dropped = 0;
  constructor(readonly path: string, private readonly limits: RotationLimits = OBSERVABILITY.log, private readonly now: () => number = Date.now) {
    mkdirSync(dirname(path), { recursive: true });
    this.size = existsSync(path) ? statSync(path).size : 0;
    this.pruneOld();
    // A live file older than the age limit starts over too (an app left closed for weeks).
    if (this.size > 0 && this.now() - statSync(path).mtimeMs > limits.maxAgeDays * DAY_MS) this.rotate();
  }

  append(line: string): void {
    const bytes = Buffer.byteLength(line) + 1;
    if (this.size > 0 && this.size + bytes > this.limits.maxBytes) this.rotate();
    // IDX-1710: every write opens the file again, so one failure never sticks. A folder removed mid-run is made again; lines
    // that still could not be written are counted and the next write that works says so (a silent gap reads as a dead logger).
    if (this.write(line) || (this.remakeFolder() && this.write(line))) return;
    this.dropped++;
  }

  private write(line: string): boolean {
    try {
      const gap = this.dropped > 0 ? `${JSON.stringify({ ts: new Date(this.now()).toISOString(), level: 'warn', component: 'log', msg: `${this.dropped} log line(s) could not be written before this one` })}\n` : '';
      const text = `${gap}${line}\n`;
      appendFileSync(this.path, text, { mode: FILE_MODE });
      this.size += Buffer.byteLength(text);
      this.dropped = 0;
      return true;
    } catch {
      return false; // logging never throws into the caller
    }
  }

  private remakeFolder(): boolean {
    try {
      if (existsSync(dirname(this.path))) return false;
      mkdirSync(dirname(this.path), { recursive: true });
      this.size = 0;
      return true;
    } catch { return false; }
  }

  /** The live file and its rotated siblings, newest first. */
  files(): string[] {
    const out: string[] = [];
    if (existsSync(this.path)) out.push(this.path);
    for (let i = 1; i <= this.limits.maxFiles; i++) if (existsSync(`${this.path}.${i}`)) out.push(`${this.path}.${i}`);
    return out;
  }

  rotate(): void {
    try {
      const last = `${this.path}.${this.limits.maxFiles}`;
      if (existsSync(last)) unlinkSync(last);
      for (let i = this.limits.maxFiles - 1; i >= 1; i--) {
        const from = `${this.path}.${i}`;
        if (existsSync(from)) renameSync(from, `${this.path}.${i + 1}`);
      }
      if (existsSync(this.path)) renameSync(this.path, `${this.path}.1`);
    } catch { /* a failed rotation keeps appending to the current file */ }
    this.size = existsSync(this.path) ? statSync(this.path).size : 0;
    this.pruneOld();
  }

  private pruneOld(): void {
    const dir = dirname(this.path);
    const base = basename(this.path);
    let names: string[] = [];
    try { names = readdirSync(dir); } catch { return; }
    for (const n of names) {
      const m = n.startsWith(`${base}.`) ? Number(n.slice(base.length + 1)) : NaN;
      if (!Number.isInteger(m) || m < 1) continue;
      const p = join(dir, n);
      try {
        if (m > this.limits.maxFiles || this.now() - statSync(p).mtimeMs > this.limits.maxAgeDays * DAY_MS) unlinkSync(p);
      } catch { /* gone already */ }
    }
  }
}

export interface LogFields { [key: string]: unknown }
export type JsonLog = (level: LogLevel, message: string, fields?: LogFields) => void;

/**
 * One JSON object per line: `{ ts, level, component, msg, ...context ids, err? }`. The message and any error are
 * redacted; extra fields pass through `safeContext` (ids only), so content can never ride along in a field.
 */
export function createJsonLogger(file: Pick<RotatingFile, 'append'>, component: string, opts: { home?: string; now?: () => number; echo?: (line: string, level: LogLevel) => void } = {}): JsonLog {
  const now = opts.now ?? Date.now;
  return (level, message, fields) => {
    const entry: Record<string, unknown> = {
      ts: new Date(now()).toISOString(), level, component,
      msg: redact(message, { home: opts.home, maxChars: OBSERVABILITY.log.messageMaxChars }),
      ...safeContext(fields, opts.home),
    };
    if (fields && 'err' in fields && fields.err !== undefined) entry.err = describeError(fields.err, opts.home);
    const line = JSON.stringify(entry);
    file.append(line);
    opts.echo?.(line, level);
  };
}

export interface ErrorStoreOptions {
  version: string;
  home?: string | undefined;
  now?: () => number;
  maxRecords?: number;
  retentionDays?: number;
}

/**
 * Error records, one JSON object per line in `<data>/diagnostics/errors.jsonl`. `add` appends (or bumps the count of
 * the same error seen moments ago in this process); `compact` (main, at start) keeps the newest `maxRecords` within
 * `retentionDays` and folds repeats. Reading tolerates torn or foreign lines.
 */
export class ErrorStore {
  private readonly now: () => number;
  /** Same error seen in this process: its record id, first time, and repeats not yet written. */
  private recent = new Map<string, { id: string; first: number; pending: number; lastWrite: number; lastTs: number }>();
  private writesSinceCompact = 0;
  constructor(readonly path: string, private readonly opts: ErrorStoreOptions) {
    this.now = opts.now ?? Date.now;
    mkdirSync(dirname(path), { recursive: true });
  }

  add(input: ErrorRecordInput, onAdded?: (r: ErrorRecord) => void): ErrorRecord {
    const home = this.opts.home;
    const ts = input.ts ?? this.now();
    const E = OBSERVABILITY.errors;
    const record = ErrorRecord.parse({
      id: randomUUID(), ts, count: 1, version: this.opts.version,
      component: input.component.slice(0, 80), kind: input.kind.slice(0, 40),
      message: redact(input.message, { home, maxChars: E.messageMaxChars }),
      ...(input.stack ? { stack: redact(input.stack, { home, maxChars: E.stackMaxChars }) } : {}),
      context: safeContext(input.context as Record<string, unknown> | undefined, home),
    });
    // The same error = same place (first stack frame) in the same chat / window, not just the same words.
    const frame = /\n\s*at [^\n]+/.exec(record.stack ?? '')?.[0] ?? '';
    const c = record.context;
    const key = [record.component, record.kind, record.message, frame, c.sessionId ?? '', c.windowId ?? '', c.projectId ?? ''].join('\u0000');
    const seen = this.recent.get(key);
    // A fixed window from the first occurrence (a steady repeat still starts a new record every window).
    if (seen && ts - seen.first < E.dedupeWindowMs) {
      seen.pending += 1;
      seen.lastTs = ts;
      // Repeats are written as one small "bump" line at most every bumpFlushMs (a render loop can't flood the disk).
      if (ts - seen.lastWrite >= E.bumpFlushMs) this.flushOne(seen);
      return { ...record, id: seen.id };
    }
    if (seen) this.flushOne(seen);
    this.recent.set(key, { id: record.id, first: ts, pending: 0, lastWrite: ts, lastTs: ts });
    if (this.recent.size > E.dedupeKeysMax) {
      for (const v of this.recent.values()) this.flushOne(v);
      this.recent = new Map([...this.recent].slice(-E.dedupeKeysMax / 2));
    }
    this.write(record);
    // Bounded while running too, not only at start: compact once this process has added maxRecords records.
    if (++this.writesSinceCompact >= (this.opts.maxRecords ?? E.maxRecords)) this.compact();
    onAdded?.(record);
    return record;
  }

  /** Newest first (at most maxRecords). */
  list(limit: number = OBSERVABILITY.errors.shown): ErrorRecord[] {
    return this.readAll().slice(-Math.min(limit, this.opts.maxRecords ?? OBSERVABILITY.errors.maxRecords)).reverse();
  }

  /** Occurrences since `since` (epoch ms) across every kept record: a record first seen earlier counts once. */
  countSince(since: number): number {
    let n = 0;
    for (const r of this.readAll()) {
      if (r.ts >= since) n += r.count;
      else if ((r.lastTs ?? r.ts) >= since) n += 1;
    }
    return n;
  }

  private flushOne(v: { id: string; pending: number; lastWrite: number; lastTs: number }): void {
    if (v.pending === 0) return;
    this.write({ bump: v.id, ts: v.lastTs, n: v.pending });
    v.pending = 0;
    v.lastWrite = v.lastTs;
  }

  /** Keep the newest `maxRecords` inside the retention window; rewrite the file with repeats folded. */
  compact(): { kept: number; dropped: number } {
    this.writesSinceCompact = 0;
    const all = this.readAll();
    const cutoff = this.now() - (this.opts.retentionDays ?? OBSERVABILITY.errors.retentionDays) * DAY_MS;
    const keep = all.filter((r) => (r.lastTs ?? r.ts) >= cutoff).slice(-(this.opts.maxRecords ?? OBSERVABILITY.errors.maxRecords));
    try {
      writeFileSync(this.path, keep.map((r) => JSON.stringify(r)).join('\n') + (keep.length ? '\n' : ''), { mode: FILE_MODE });
    } catch { /* keep the old file */ }
    return { kept: keep.length, dropped: all.length - keep.length };
  }

  clear(): void {
    try { writeFileSync(this.path, '', { mode: FILE_MODE }); } catch { /* nothing to clear */ }
  }

  private write(obj: unknown): void {
    try { appendFileSync(this.path, `${JSON.stringify(obj)}\n`, { mode: FILE_MODE }); } catch { /* never throw from error capture */ }
  }

  /** Oldest first, bumps folded in. */
  private readAll(): ErrorRecord[] {
    for (const v of this.recent.values()) this.flushOne(v);
    let text = '';
    try { text = readFileSync(this.path, 'utf8'); } catch { return []; }
    const byId = new Map<string, ErrorRecord>();
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let raw: unknown;
      try { raw = JSON.parse(line); } catch { continue; }
      if (raw && typeof raw === 'object' && 'bump' in raw) {
        const b = raw as { bump: unknown; ts: unknown; n?: unknown };
        const r = typeof b.bump === 'string' ? byId.get(b.bump) : undefined;
        if (r && typeof b.ts === 'number') { r.count += typeof b.n === 'number' && b.n > 0 ? b.n : 1; r.lastTs = b.ts; }
        continue;
      }
      const parsed = ErrorRecord.safeParse(raw);
      if (parsed.success) byId.set(parsed.data.id, parsed.data);
    }
    return [...byId.values()];
  }
}

/** The last `maxBytes` of a text file (from a line start), or '' when it is missing. */
export function readTail(path: string, maxBytes: number): string {
  try {
    const buf = readFileSync(path);
    if (buf.length <= maxBytes) return buf.toString('utf8');
    const tail = buf.subarray(buf.length - maxBytes).toString('utf8');
    const nl = tail.indexOf('\n');
    return nl >= 0 ? tail.slice(nl + 1) : tail;
  } catch {
    return '';
  }
}

/**
 * Bytes under a folder, in one pass and without blocking the caller's event loop (ticket 1751): every directory read and stat is awaited, so
 * a 150,000-file data folder is measured in the background while the app keeps answering. `groups` are top-level names; each file is
 * counted into its group (by its first path part) and into the total. Files only, symlinks not followed, stops after `maxEntries`.
 */
export async function folderUsageAsync(dir: string, groups: readonly string[], maxEntries = 200_000): Promise<{ total: number; groups: Record<string, number> }> {
  const { readdir, stat } = await import('node:fs/promises');
  const out: Record<string, number> = Object.fromEntries(groups.map((g) => [g, 0]));
  let total = 0;
  let seen = 0;
  const walk = async (d: string, group: string | null): Promise<void> => {
    let entries: import('node:fs').Dirent[];
    try { entries = await readdir(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (++seen > maxEntries) return;
      const p = join(d, e.name);
      const g = group ?? (groups.includes(e.name) ? e.name : null);
      if (e.isDirectory()) await walk(p, g);
      else if (e.isFile()) {
        try { const n = (await stat(p)).size; total += n; if (g !== null) out[g] = (out[g] ?? 0) + n; } catch { /* raced */ }
      }
    }
  };
  await walk(dir, null);
  return { total, groups: out };
}

/** Total bytes under a folder (files only, symlinks not followed). */
export function folderBytes(dir: string, maxEntries = 200_000): number {
  let total = 0;
  let seen = 0;
  const walk = (d: string): void => {
    let entries: import('node:fs').Dirent[];
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (++seen > maxEntries) return;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) { try { total += statSync(p).size; } catch { /* raced */ } }
    }
  };
  walk(dir);
  return total;
}
