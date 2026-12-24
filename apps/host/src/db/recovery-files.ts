import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import Database from 'better-sqlite3';
import { join } from 'node:path';
import { DATA_PERMISSIONS, ROLLBACK, idxPathsFromRoot } from '@idx/protocol/config';
import { DB_SAFETY, type BackupInfo, type BackupReason, type DbProblemKind, type RecoveryReport, type SyncedFolderInfo } from '@idx/protocol/config-db-safety';

/**
 * IDX-549: everything about idx.db and its backups that needs only the file system (no SQLite), so the desktop's main
 * process can run the Recovery screen's actions when no host is running. The SQLite half (checks, the online backup) is
 * `safety.ts`. Nothing here deletes data except pruning backups beyond the keep count and our own half-written copies.
 */

const SIDE_FILES = ['', '-wal', '-shm', '-journal'] as const;
const NAME_RE = /^idx-(\d{8}T\d{9}Z)-([a-z-]+)-v(\d+)\.db$/;

export const dbFile = (dataDir: string): string => idxPathsFromRoot(dataDir).db;
export const backupsDir = (dataDir: string): string => join(dataDir, DB_SAFETY.backupDir);
const control = (dataDir: string, name: string): string => join(dataDir, name);

/** `20261024T071548123Z` (UTC, sorts as text). */
export function stampOf(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace('.', '');
}

function parseStamp(stamp: string): number {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z$/.exec(stamp);
  return m ? Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!, +m[7]!) : 0;
}

export function backupFileName(now: number, reason: BackupReason, schema: number): string {
  return `${DB_SAFETY.filePrefix}${stampOf(now)}-${reason}-v${schema}${DB_SAFETY.fileSuffix}`;
}

export function parseBackupName(name: string): { createdAt: number; reason: BackupReason | 'unknown'; schema: number } | null {
  const m = NAME_RE.exec(name);
  if (!m) return null;
  const reason = (DB_SAFETY.reasons as readonly string[]).includes(m[2]!) ? (m[2] as BackupReason) : 'unknown';
  return { createdAt: parseStamp(m[1]!), reason, schema: Number(m[3]) };
}

/**
 * A copy whose header and length describe a whole database file. A header-only or short file is not usable:
 * restoring it would replace the live database. This does not open SQLite. A short file can stall that open,
 * and listing backups must stay a file-system read.
 */
function sqliteCopyUsable(file: string): boolean {
  if (!hasSqliteHeader(file)) return false;
  // Page size is a power of two from 512 to 65536. A stored 1 means the largest page. The field starts after the magic.
  const pageMin = 2 ** 9;
  const pageMax = 2 ** (2 ** 4);
  const at = DB_SAFETY.sqliteHeader.length;
  let size = 0;
  let page = 0;
  let fd: number | undefined;
  try {
    size = statSync(file).size;
    fd = openSync(file, 'r');
    const buf = Buffer.alloc(2);
    if (readSync(fd, buf, 0, buf.length, at) !== buf.length) return false;
    const raw = buf.readUInt16BE(0);
    page = raw === 1 ? pageMax : raw;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) try { closeSync(fd); } catch { /* ignore */ }
  }
  // A torn copy is shorter than one page, or not a whole number of pages.
  if (page < pageMin || page > pageMax || (page & (page - 1)) !== 0) return false;
  return size >= page && size % page === 0;
}

/** True when the first bytes are the SQLite header (a cheap "is this even a database" test). */
export function hasSqliteHeader(file: string): boolean {
  let fd: number | undefined;
  try {
    fd = openSync(file, 'r');
    const buf = Buffer.alloc(DB_SAFETY.sqliteHeader.length);
    const n = readSync(fd, buf, 0, buf.length, 0);
    return n === buf.length && buf.toString('latin1') === DB_SAFETY.sqliteHeader;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) try { closeSync(fd); } catch { /* ignore */ }
  }
}

/** Backups, newest first. A half-written `.partial` copy is not listed. */
export function listBackups(dataDir: string): BackupInfo[] {
  const dir = backupsDir(dataDir);
  let names: string[];
  try { names = readdirSync(dir); } catch { return []; }
  const out: BackupInfo[] = [];
  for (const name of names) {
    const p = parseBackupName(name);
    if (!p) continue;
    let bytes = 0;
    try { bytes = statSync(join(dir, name)).size; } catch { continue; }
    out.push({ name, bytes, createdAt: p.createdAt, reason: p.reason, schema: p.schema, usable: bytes > 0 && sqliteCopyUsable(join(dir, name)) });
  }
  return out.sort((a, b) => b.createdAt - a.createdAt || (a.name < b.name ? 1 : -1));
}

/**
 * The names pruning keeps (IDX-1443): the newest `keep`; the newest readable copy of each of the newest
 * `DB_SAFETY.prune.schemas` schema versions; the newest pre-migration copy of a version when it is younger than
 * `prune.preMigrationMaxAgeMs` (at most `prune.preMigrationMax`, newest first); and always the newest readable copy. Pure: `all` is `listBackups` (newest first).
 * `appSchema` is the running build's schema: the recent versions are counted at or below it (after Install previous version,
 * the next step back needs the copy below), and the newest copy of every version above it stays (the data you came from).
 * `pinned` names stay whatever the rules say (a restore asked for and not yet applied).
 */
export function backupsToKeep(all: readonly BackupInfo[], keep: number, now: number, appSchema = Number.POSITIVE_INFINITY, pinned: readonly string[] = []): Set<string> {
  const stay = new Set(all.slice(0, Math.max(1, keep)).map((b) => b.name));
  const newestUsable = all.find((b) => b.usable);
  if (newestUsable) stay.add(newestUsable.name);
  const versions = [...new Set(all.filter((b) => b.usable && b.schema !== null).map((b) => b.schema as number))].sort((a, b) => b - a);
  const recent = new Set([...versions.filter((v) => v <= appSchema).slice(0, DB_SAFETY.prune.schemas), ...versions.filter((v) => v > appSchema)]);
  for (const n of pinned) stay.add(n);
  const seenSchema = new Set<number>();
  const seenPreMigration = new Set<number | null>();
  let upgrades = 0;
  for (const b of all) {
    if (!b.usable) continue;
    // `all` is newest first: one copy before each upgrade is the record; a start that failed and was retried made more of the same file.
    if (b.reason === 'pre-migration' && !seenPreMigration.has(b.schema)) {
      seenPreMigration.add(b.schema);
      if (now - b.createdAt < DB_SAFETY.prune.preMigrationMaxAgeMs && upgrades < DB_SAFETY.prune.preMigrationMax) { upgrades += 1; stay.add(b.name); }
    }
    if (b.schema !== null && recent.has(b.schema) && !seenSchema.has(b.schema)) { seenSchema.add(b.schema); stay.add(b.name); }
  }
  return stay;
}

/** Every byte of safety copies: the backups folder (named copies, the spare maintenance copy, leftovers) and the files kept aside by recoveries. */
export function backupsFolderBytes(dataDir: string): number {
  const size = (f: string): number => { try { const s = statSync(f); return s.isFile() ? s.size : 0; } catch { return 0; } };
  const dir = backupsDir(dataDir);
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { /* none yet */ }
  let total = names.reduce((t, n) => t + size(join(dir, n)), 0);
  for (const a of listAsides(dataDir)) for (const s of SIDE_FILES) total += size(join(dataDir, `${a}${s}`));
  return total;
}

/**
 * Keeps what `backupsToKeep` says and removes the other named backups. Returns the removed names.
 * Also drops `.broken` / `.replaced` asides whose stamp is older than `aside.maxAgeMs`.
 */
export function pruneBackups(dataDir: string, keep: number, now = Date.now(), appSchema?: number): string[] {
  const all = listBackups(dataDir);
  const asked = readRestoreRequest(dataDir)?.name;
  const stay = backupsToKeep(all, keep, now, appSchema, asked ? [asked] : []);
  const gone: string[] = [];
  for (const b of all) {
    if (stay.has(b.name)) continue;
    try { rmSync(join(backupsDir(dataDir), b.name), { force: true }); gone.push(b.name); } catch { /* a locked file is pruned next time */ }
  }
  gone.push(...pruneAsides(dataDir, now));
  return gone;
}

/** Removes aside files (and their -wal/-shm/-journal) whose stamp is older than the keep window. */
export function pruneAsides(dataDir: string, now: number, maxAgeMs = DB_SAFETY.aside.maxAgeMs): string[] {
  const gone: string[] = [];
  for (const name of listAsides(dataDir)) {
    const m = /-(\d{8}T\d{9}Z)/.exec(name);
    const at = m ? parseStamp(m[1]!) : 0;
    if (!at || now - at < maxAgeMs) continue;
    const main = join(dataDir, name);
    for (const s of SIDE_FILES) {
      const f = `${main}${s}`;
      if (!existsSync(f)) continue;
      try { rmSync(f, { force: true }); } catch { /* next time */ }
    }
    if (!existsSync(main)) gone.push(name);
  }
  return gone;
}

/** Removes our own half-written copies (a backup that died midway). A copy changed in the last 10 minutes may be in progress and is left. */
export function removeStalePartials(dataDir: string, now: number): void {
  const dir = backupsDir(dataDir);
  let names: string[];
  try { names = readdirSync(dir); } catch { return; }
  for (const n of names) {
    if (!n.endsWith('.partial')) continue;
    try { if (now - statSync(join(dir, n)).mtimeMs > DB_SAFETY.partialStaleMs) rmSync(join(dir, n), { force: true }); } catch { /* ignore */ }
  }
}

/** Files kept aside by earlier recoveries (idx.db.broken-<stamp>, idx.db.replaced-<stamp>), main files only. */
export function listAsides(dataDir: string): string[] {
  try {
    return readdirSync(dataDir).filter((n) => new RegExp(`^idx\\.db\\.(${DB_SAFETY.aside.broken}|${DB_SAFETY.aside.replaced})-[0-9TZ]+(-\\d+)?$`).test(n)).sort();
  } catch { return []; }
}

/**
 * Moves idx.db and its -wal / -shm / -journal out of the way as `idx.db.<kind>-<stamp>[suffix]`. They stay together
 * (a stale -wal beside a different main file would corrupt it). Returns the main file's new path, or null if there was none.
 */
export function moveAside(dataDir: string, kind: 'broken' | 'replaced', now: number): string | null {
  const db = dbFile(dataDir);
  let tag = `${kind}-${stampOf(now)}`;
  for (let i = 2; SIDE_FILES.some((s) => existsSync(`${db}.${tag}${s}`)); i++) tag = `${kind}-${stampOf(now)}-${i}`;
  let main: string | null = null;
  const moved: Array<[string, string]> = [];
  try {
    for (const s of SIDE_FILES) {
      if (!existsSync(`${db}${s}`)) continue;
      renameSync(`${db}${s}`, `${db}.${tag}${s}`);
      moved.push([`${db}${s}`, `${db}.${tag}${s}`]);
      if (s === '') main = `${db}.${tag}`;
    }
  } catch (err) {
    for (const [from, to] of moved.reverse()) try { renameSync(to, from); } catch { /* best effort */ }
    throw err;
  }
  return main;
}

/** Start fresh: the current file is kept aside as idx.db.broken-<time>, and the "has run before" marker goes so an empty folder is a normal first run. */
export function startFresh(dataDir: string, now: number): { aside: string | null } {
  const aside = moveAside(dataDir, 'broken', now);
  rmSync(control(dataDir, DB_SAFETY.files.marker), { force: true });
  return { aside };
}

/** SQLite stores user_version at byte 60, big-endian. Read without opening the file. */
export function readUserVersion(file: string): number {
  let fd: number | undefined;
  try {
    fd = openSync(file, 'r');
    const buf = Buffer.alloc(4);
    const n = readSync(fd, buf, 0, 4, DB_SAFETY.sqliteUserVersionOffset);
    return n === 4 ? buf.readUInt32BE(0) : 0;
  } catch {
    return 0;
  } finally {
    if (fd !== undefined) try { closeSync(fd); } catch { /* ignore */ }
  }
}

/**
 * A named copy of the current file before it is replaced. Folds a leftover -wal in when the file opens, so the
 * copy is one file. A file that will not open is still copied as-is: the aside remains the other copy.
 */
function backupBeforeRestore(dataDir: string, now: number): void {
  const db = dbFile(dataDir);
  if (!existsSync(db) || !hasSqliteHeader(db)) return;
  let schema = readUserVersion(db);
  try {
    const live = new Database(db);
    try {
      live.pragma('wal_checkpoint(TRUNCATE)');
      schema = live.pragma('user_version', { simple: true }) as number;
    } finally {
      live.close();
    }
  } catch { /* copy the bytes we have */ }
  const dir = backupsDir(dataDir);
  mkdirSync(dir, { recursive: true, mode: DATA_PERMISSIONS.dirMode });
  let stamp = now;
  let fileName = backupFileName(stamp, 'before-restore', schema);
  while (existsSync(join(dir, fileName))) fileName = backupFileName(++stamp, 'before-restore', schema);
  const dest = join(dir, fileName);
  copyFileSync(db, dest);
  chmodSync(dest, DATA_PERMISSIONS.fileMode);
}

/** Puts a backup in place. The current file is kept aside as idx.db.replaced-<time>; a bad backup name or file changes nothing. A readable current file is also copied into backups as before-restore first. */
export function restoreBackup(dataDir: string, name: string, now: number, maxSchema?: number): { aside: string | null } {
  const parsed = parseBackupName(name);
  if (parsed === null) throw new Error('That is not a backup file name.');
  if (maxSchema !== undefined && parsed.schema > maxSchema) throw new Error('That backup is from a newer version of this app.');
  const src = join(backupsDir(dataDir), name);
  if (!existsSync(src)) throw new Error('That backup is no longer in the backups folder.');
  if (!sqliteCopyUsable(src)) throw new Error('That backup is not a readable database.');
  backupBeforeRestore(dataDir, now);
  const db = dbFile(dataDir);
  const staged = `${db}.restoring`;
  rmSync(staged, { force: true });
  copyFileSync(src, staged);
  chmodSync(staged, DATA_PERMISSIONS.fileMode);
  let aside: string | null;
  try {
    aside = moveAside(dataDir, 'replaced', now);
    renameSync(staged, db);
  } catch (err) {
    rmSync(staged, { force: true });
    throw err;
  }
  rmSync(control(dataDir, DB_SAFETY.files.marker), { force: true });
  return { aside };
}

/** ticket 1926: a restore that must not stand: the restored file is kept aside and the one it replaced (`aside`) comes back, side files too. */
export function undoRestore(dataDir: string, aside: string, now: number): void {
  if (!existsSync(aside)) throw new Error('The database that was replaced is no longer there.');
  moveAside(dataDir, 'replaced', now);
  const db = dbFile(dataDir);
  for (const s of SIDE_FILES) if (existsSync(`${aside}${s}`)) renameSync(`${aside}${s}`, `${db}${s}`);
  rmSync(control(dataDir, DB_SAFETY.files.marker), { force: true });
}

// ---- small control files (all JSON, owner-only) ----

function readJson<T>(file: string): T | null {
  try { return JSON.parse(readFileSync(file, 'utf8')) as T; } catch { return null; }
}
function writeJson(file: string, value: unknown): void {
  mkdirSync(join(file, '..'), { recursive: true, mode: DATA_PERMISSIONS.dirMode });
  writeFileSync(file, JSON.stringify(value), { mode: DATA_PERMISSIONS.fileMode });
}

/**
 * `clean` is true only in the marker a CLEAN STOP wrote; the start's own marker leaves it out, so a crash never looks clean. IDX-1676: with `mtimeMs` (idx.db's modified time at that
 * stop) and `checkedAt` (when a full check last passed) the next start can skip re-reading a file nobody has touched.
 */
export interface DbMarker { size: number; schema: number; at: number; clean?: boolean; mtimeMs?: number; checkedAt?: number }
export const readMarker = (dataDir: string): DbMarker | null => readJson<DbMarker>(control(dataDir, DB_SAFETY.files.marker));
export const writeMarker = (dataDir: string, m: DbMarker): void => { writeJson(control(dataDir, DB_SAFETY.files.marker), m); };

export const readProblem = (dataDir: string): RecoveryReport | null => readJson<RecoveryReport>(control(dataDir, DB_SAFETY.files.problem));
export const writeProblem = (dataDir: string, r: RecoveryReport): void => { writeJson(control(dataDir, DB_SAFETY.files.problem), r); };
export const clearProblem = (dataDir: string): void => { rmSync(control(dataDir, DB_SAFETY.files.problem), { force: true }); };

/** "Open it anyway": the person's answer to a warning, good for one start soon after. */
type AckFile = { kind?: string; at?: number; kinds?: Record<string, number> };
/** Every kind answered with Open it anyway, and when. One start can pass several warnings (IDX-1444: a synced folder that also shrank). */
const ackKinds = (dataDir: string): Record<string, number> => {
  const a = readJson<AckFile>(control(dataDir, DB_SAFETY.files.ack));
  if (!a) return {};
  const out: Record<string, number> = {};
  if (a.kinds && typeof a.kinds === 'object') for (const [k, v] of Object.entries(a.kinds)) if (typeof v === 'number') out[k] = v;
  if (typeof a.kind === 'string' && typeof a.at === 'number') out[a.kind] = a.at; // the older one-kind file
  return out;
};
export const writeAck = (dataDir: string, kind: DbProblemKind, now: number): void => {
  const kinds = Object.fromEntries(Object.entries(ackKinds(dataDir)).filter(([, at]) => now - at >= 0 && now - at <= DB_SAFETY.ackTtlMs));
  writeJson(control(dataDir, DB_SAFETY.files.ack), { kinds: { ...kinds, [kind]: now } });
};
export const hasAck = (dataDir: string, kind: DbProblemKind, now: number): boolean => {
  const at = ackKinds(dataDir)[kind];
  return at !== undefined && now - at >= 0 && now - at <= DB_SAFETY.ackTtlMs;
};
export const clearAck = (dataDir: string): void => { rmSync(control(dataDir, DB_SAFETY.files.ack), { force: true }); };

/** A restore asked for while the app runs (Settings > Data > Restore…); the host applies it at its next start, before it opens idx.db. */
export const writeRestoreRequest = (dataDir: string, name: string, now: number): void => { writeJson(control(dataDir, DB_SAFETY.files.restoreRequest), { name, at: now }); };
export const readRestoreRequest = (dataDir: string): { name: string; at: number } | null => readJson<{ name: string; at: number }>(control(dataDir, DB_SAFETY.files.restoreRequest));
export const clearRestoreRequest = (dataDir: string): void => { rmSync(control(dataDir, DB_SAFETY.files.restoreRequest), { force: true }); };

type BackupPrefs = { keep?: unknown; shortenDays?: unknown };

function clampKeep(v: number): number {
  return Math.min(DB_SAFETY.keep.max, Math.max(DB_SAFETY.keep.min, Math.round(v)));
}
function clampDays(v: number): number {
  const a = DB_SAFETY.retention.ageDays;
  return Math.min(a.max, Math.max(a.min, Math.round(v)));
}

/** Choices that must be readable before idx.db opens. Missing keys use the defaults. A torn file does not. */
export function readBackupPrefs(dataDir: string): { keep: number; shortenDays: number } {
  const file = control(dataDir, DB_SAFETY.files.backupSettings);
  const j = readJson<BackupPrefs>(file);
  // Crash mid-write leaves a torn file. Treating it as "missing" would prune down to the default and delete backups.
  if (j === null && existsSync(file)) return { keep: DB_SAFETY.keep.max, shortenDays: DB_SAFETY.retention.ageDays.max };
  const prefs = j ?? {};
  const keep = typeof prefs.keep === 'number' && Number.isInteger(prefs.keep) ? clampKeep(prefs.keep) : DB_SAFETY.keep.default;
  const shortenDays = typeof prefs.shortenDays === 'number' && Number.isInteger(prefs.shortenDays) ? clampDays(prefs.shortenDays) : DB_SAFETY.retention.ageDays.default;
  return { keep, shortenDays };
}

/** The number of backups kept: the person's choice (Settings > Data), else the default. */
export function readBackupKeep(dataDir: string): number {
  return readBackupPrefs(dataDir).keep;
}

function writePrefs(dataDir: string, patch: { keep?: number | null; shortenDays?: number | null }): { keep: number; shortenDays: number } {
  const file = control(dataDir, DB_SAFETY.files.backupSettings);
  const prev = readJson<BackupPrefs>(file) ?? {};
  const next: { keep?: number; shortenDays?: number } = {};
  if (typeof prev.keep === 'number') next.keep = prev.keep;
  if (typeof prev.shortenDays === 'number') next.shortenDays = prev.shortenDays;
  if (patch.keep === null) delete next.keep;
  else if (typeof patch.keep === 'number') next.keep = clampKeep(patch.keep);
  if (patch.shortenDays === null) delete next.shortenDays;
  else if (typeof patch.shortenDays === 'number') next.shortenDays = clampDays(patch.shortenDays);
  if (next.keep === undefined && next.shortenDays === undefined) rmSync(file, { force: true });
  else writeJson(file, next);
  return readBackupPrefs(dataDir);
}

/** `null` = Reset to the default. Other keys in the file stay. */
export function writeBackupKeep(dataDir: string, keep: number | null): number {
  return writePrefs(dataDir, { keep }).keep;
}

/** `null` = Reset. How many days before a large old tool result may be shortened. */
export function writeShortenDays(dataDir: string, days: number | null): number {
  return writePrefs(dataDir, { shortenDays: days }).shortenDays;
}

/** The report a refused start carries: what is wrong, plus the backups the person can restore. */
export function buildReport(dataDir: string, f: { kind: DbProblemKind; detail: string; bytes: number; schema: number | null; appSchema: number; now: number; appVersion: string | null; synced?: SyncedFolderInfo }): RecoveryReport {
  return { kind: f.kind, detail: f.detail, dataDir, file: dbFile(dataDir), bytes: f.bytes, schema: f.schema, appSchema: f.appSchema, at: f.now, appVersion: f.appVersion, backups: listBackups(dataDir), ...(f.synced ? { synced: f.synced } : {}) };
}

/**
 * IDX-708: which database schema each app version used, as `{ "<version>": <schema> }` beside idx.db. The host records its
 * own pair at every clean start; Install previous version reads it (then `ROLLBACK.knownSchemas`) to decide whether the
 * older version can open today's file. Never throws.
 */
export function readVersionSchemas(dataDir: string): Record<string, number> {
  const v = readJson<Record<string, unknown>>(control(dataDir, ROLLBACK.versionSchemasFile));
  const out: Record<string, number> = {};
  if (v && typeof v === 'object') for (const [k, n] of Object.entries(v)) if (/^\d+\.\d+\.\d+$/.test(k) && Number.isInteger(n)) out[k] = n as number;
  return out;
}
export function recordVersionSchema(dataDir: string, version: string, schema: number): void {
  try {
    const all = readVersionSchemas(dataDir);
    if (all[version] === schema) return;
    writeJson(control(dataDir, ROLLBACK.versionSchemasFile), { ...all, [version]: schema });
  } catch { /* a convenience: never block a start */ }
}
