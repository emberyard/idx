import { execFileSync } from 'node:child_process';
import { accessSync, chmodSync, constants, existsSync, mkdirSync, renameSync, rmSync, statSync, statfsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { Worker } from 'node:worker_threads';
import Database from 'better-sqlite3';
import { DATA_PERMISSIONS } from '@idx/protocol/config';
import { DB_SAFETY, type BackupInfo, type BackupReason, type DbProblemKind, type RecoveryReport, type SyncedFolderInfo } from '@idx/protocol/config-db-safety';
import { syncedDataFolder } from './synced-folder.js';
import type { Log } from '../context.js';
import { migrations, type Db } from './database.js';
import {
  type DbMarker, backupFileName, backupsDir, backupsFolderBytes, buildReport, clearRestoreRequest, dbFile, hasAck, listAsides, listBackups, parseBackupName, pruneBackups, readBackupKeep,
  readBackupPrefs, readMarker, readRestoreRequest, removeStalePartials, restoreBackup, writeBackupKeep, writeMarker, writeRestoreRequest, writeShortenDays,
} from './recovery-files.js';
import { hostIsQuiet, incrementalVacuum, maintenanceIsDue, readMaintenanceNote, trimLargeBlobs, vacuumInto, writeMaintenanceNote, type MaintenanceNote } from './retention.js';

/**
 * IDX-549: the SQLite half of database safety. Reads the file the way the host will (read-only, so a damaged file is
 * never changed by a check), takes backups with SQLite's online backup API (consistent, never a raw copy of a live WAL
 * file; a clone only while the file is quiet, see `cloneQuietFile`), and decides at startup whether the host may open idx.db at all.
 */

export type Inspection =
  | { ok: true; schema: number; bytes: number; check: 'integrity' | 'quick' | 'skipped' }
  | { ok: false; kind: DbProblemKind; detail: string; schema: number | null; bytes: number };

/** What SQLite's error code means for the person. */
function kindOfError(err: unknown): { kind: DbProblemKind; detail: string } {
  const code = (err as { code?: unknown } | null)?.code;
  const detail = err instanceof Error ? err.message : String(err);
  const c = typeof code === 'string' ? code : '';
  if (c.startsWith('SQLITE_NOTADB')) return { kind: 'not-sqlite', detail };
  if (c.startsWith('SQLITE_CORRUPT')) return { kind: 'corrupt', detail };
  if (c.startsWith('SQLITE_BUSY') || c.startsWith('SQLITE_LOCKED')) return { kind: 'locked', detail };
  if (/malformed|not a database|disk image/i.test(detail)) return { kind: /not a database/i.test(detail) ? 'not-sqlite' : 'corrupt', detail };
  return { kind: 'unreadable', detail };
}

/**
 * A failure of `openDatabase` that is about the file, not about a bug: SQLite said the file is not a database, is damaged,
 * is locked, or cannot be opened or written. Anything else (a migration's own error) is not one of these and returns null.
 */
export function problemFromOpenError(dataDir: string, err: unknown, o: { appSchema: number; now: number; appVersion: string | null }): DbProblemError | null {
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code !== 'string' || !/^SQLITE_(NOTADB|CORRUPT|BUSY|LOCKED|CANTOPEN|PERM|READONLY|IOERR|FULL|AUTH)/.test(code)) return null;
  const k = kindOfError(err);
  let bytes = 0;
  try { bytes = statSync(dbFile(dataDir)).size; } catch { /* none */ }
  return new DbProblemError(buildReport(dataDir, { kind: k.kind, detail: k.detail, bytes, schema: null, appSchema: o.appSchema, now: o.now, appVersion: o.appVersion }));
}

/** Looks at one database file without changing it. Never throws. */
export function inspectDatabaseFile(file: string, appSchema: number, o: { skipCheck?: boolean } = {}): Inspection {
  let bytes = 0;
  try { bytes = statSync(file).size; } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT' ? { ok: false, kind: 'missing', detail: 'The file does not exist.', schema: null, bytes: 0 } : { ok: false, ...kindOfError(err), schema: null, bytes: 0 };
  }
  if (bytes === 0) return { ok: false, kind: 'empty', detail: 'The file is 0 bytes.', schema: null, bytes };
  let db: Database.Database | undefined;
  let schema: number | null = null;
  // A read-only connection to a WAL database creates empty -wal/-shm files; the ones this check made are removed again, so a damaged file is left exactly as found.
  const sideBefore = ['-wal', '-shm'].map((s) => existsSync(file + s));
  try {
    db = new Database(file, { readonly: true, fileMustExist: true });
    db.pragma('busy_timeout = 2000');
    schema = db.pragma('user_version', { simple: true }) as number;
    if (schema > appSchema) return { ok: false, kind: 'newer', detail: `The file is schema v${schema}; this build knows up to v${appSchema}.`, schema, bytes };
    if (o.skipCheck) return { ok: true, schema, bytes, check: 'skipped' };
    const full = bytes <= DB_SAFETY.fullCheckMaxBytes;
    const rows = db.pragma(full ? 'integrity_check(5)' : 'quick_check(5)') as Array<Record<string, string>>;
    const lines = rows.map((r) => Object.values(r)[0] ?? '');
    if (lines.length === 1 && lines[0] === 'ok') return { ok: true, schema, bytes, check: full ? 'integrity' : 'quick' };
    return { ok: false, kind: 'corrupt', detail: `${full ? 'integrity_check' : 'quick_check'}: ${lines.join('; ')}`, schema, bytes };
  } catch (err) {
    const k = kindOfError(err);
    return { ok: false, ...k, schema, bytes };
  } finally {
    try { db?.close(); } catch { /* ignore */ }
    ['-wal', '-shm'].forEach((s, i) => {
      try { if (!sideBefore[i] && existsSync(file + s) && statSync(file + s).size <= DB_SAFETY.sidecarMaxBytes && (s === '-shm' || statSync(file + s).size === 0)) rmSync(file + s, { force: true }); } catch { /* ignore */ }
    });
  }
}

export class DbBackupError extends Error {
  constructor(message: string) { super(message); this.name = 'DbBackupError'; }
}

/** The host refuses to open the database: carries what the Recovery screen shows. */
export class DbProblemError extends Error {
  constructor(readonly report: RecoveryReport) { super(`database problem (${report.kind}): ${report.detail}`); this.name = 'DbProblemError'; }
}

const inflight = new Map<string, Promise<BackupInfo>>();

/**
 * One safe copy of the database into the backups folder, then pruning to `keep`. Uses SQLite's online backup (a consistent
 * snapshot even while the host writes), writes to `.partial`, checks the copy opens and passes the check, and only then
 * renames it into place. A failed copy leaves nothing listed. At most one backup per data folder runs at a time.
 */
export function backupDatabase(source: Db, dataDir: string, o: { reason: BackupReason; now: number; keep: number; /** The file passed its check in this start. */ sourceChecked?: boolean }): Promise<BackupInfo> {
  const running = inflight.get(dataDir);
  if (running) return running;
  const p = runBackup(source, dataDir, o).finally(() => { inflight.delete(dataDir); });
  inflight.set(dataDir, p);
  return p;
}

/** `cp -c` is used because Node's own clone flag copies every byte on a Mac (measured 24 Dec 2026, 1.5 GB: 1.2 s against 5 ms). `apfs`: the file system's own number. */
const CLONE = { apfs: 26, timeoutMs: 10_000 };

/**
 * IDX-1902: a copy-on-write clone of the file (APFS), done in a moment whatever its size; the page-by-page copy took 5.6 s at 1.5 GB before every upgrade.
 * Only when the file alone is the whole database: the write-ahead file is folded in first (a read-only source cannot, so it must already be empty), and
 * nothing may have touched the file while it was cloned. Everything here is synchronous, so this process cannot write in between. False = not possible
 * here (another disk format, a write waiting, any error): the caller copies page by page as before. The clone goes through the same check as any copy.
 */
function cloneQuietFile(source: Db, to: string): boolean {
  const quiet = (): { size: number; mtimeMs: number } | null => {
    try { if (statSync(`${source.name}-wal`).size > 0) return null; } catch { /* no write-ahead file */ }
    const { size, mtimeMs } = statSync(source.name);
    return size > 0 ? { size, mtimeMs } : null;
  };
  try {
    if (process.platform !== 'darwin' || source.memory || source.inTransaction) return false;
    if (statfsSync(source.name).type !== CLONE.apfs || statfsSync(dirname(to)).type !== CLONE.apfs) return false; // elsewhere `cp -c` quietly makes a slow, full copy
    if (!source.readonly) {
      const [folded] = source.pragma('wal_checkpoint(TRUNCATE)') as Array<{ busy: number }>;
      if (folded?.busy !== 0) return false;
    }
    const before = quiet();
    if (!before) return false;
    execFileSync('/bin/cp', ['-c', source.name, to], { stdio: 'ignore', timeout: CLONE.timeoutMs });
    const after = quiet();
    if (after && after.size === before.size && after.mtimeMs === before.mtimeMs && statSync(to).size === before.size) return true;
  } catch { /* the page-by-page copy below */ }
  rmSync(to, { force: true });
  return false;
}

async function runBackup(source: Db, dataDir: string, o: { reason: BackupReason; now: number; keep: number; sourceChecked?: boolean }): Promise<BackupInfo> {
  const dir = backupsDir(dataDir);
  mkdirSync(dir, { recursive: true, mode: DATA_PERMISSIONS.dirMode });
  removeStalePartials(dataDir, o.now);
  const schema = source.pragma('user_version', { simple: true }) as number;
  const dbBytes = (source.pragma('page_count', { simple: true }) as number) * (source.pragma('page_size', { simple: true }) as number);
  try {
    const fs = statfsSync(dir);
    if (fs.bavail * fs.bsize < dbBytes * DB_SAFETY.freeSpaceFactor) throw new DbBackupError(`Not enough free disk space (need about ${Math.ceil((dbBytes * DB_SAFETY.freeSpaceFactor) / DB_SAFETY.mebibyte)} MB).`);
  } catch (err) {
    if (err instanceof DbBackupError) throw err; // statfs missing on this platform: go on, the copy itself will fail if the disk is full
  }
  let stamp = o.now;
  let name = backupFileName(stamp, o.reason, schema);
  while (existsSync(join(dir, name))) name = backupFileName(++stamp, o.reason, schema);
  const final = join(dir, name);
  const partial = `${final}.partial`;
  rmSync(partial, { force: true });
  try {
    const cloned = cloneQuietFile(source, partial);
    if (!cloned) await source.backup(partial);
    // IDX-1902: a clone holds the very bytes the start-up check just passed (or proved unchanged), so an upgrade does not read all of them a second time.
    if (cloned && o.sourceChecked) openCopy(partial, schema).close();
    else await verifyCopyOffThread(partial, schema); // IDX-1601: the check of a large copy takes seconds; it must not hold the host's thread
    chmodSync(partial, DATA_PERMISSIONS.fileMode);
    renameSync(partial, final);
  } catch (err) {
    rmSync(partial, { force: true });
    rmSync(`${partial}-wal`, { force: true });
    rmSync(`${partial}-shm`, { force: true });
    throw err instanceof DbBackupError ? err : new DbBackupError(err instanceof Error ? err.message : String(err));
  }
  pruneBackups(dataDir, o.keep, Date.now(), migrations.length);
  return listBackups(dataDir).find((b) => b.name === name) ?? { name, bytes: statSync(final).size, createdAt: stamp, reason: o.reason, schema, usable: true };
}

/**
 * IDX-1601: the same check on another thread. `integrity_check` / `quick_check` of a copy of a 500 MB database held the host's only thread
 * for about two seconds (longer on a busy Mac), once a day and before each migration. If the thread cannot be started, the check runs here.
 */
const VERIFY_WORKER = `
const { workerData, parentPort } = require('node:worker_threads');
try {
  const Database = require(workerData.sqlite);
  const db = new Database(workerData.file, { fileMustExist: true });
  try {
    db.pragma('journal_mode = DELETE');
    const rows = db.pragma(workerData.full ? 'integrity_check(5)' : 'quick_check(5)').map((r) => String(Object.values(r)[0]));
    parentPort.postMessage({ rows, version: db.pragma('user_version', { simple: true }) });
  } finally { db.close(); }
} catch (err) { parentPort.postMessage({ error: String(err && err.message ? err.message : err) }); }
`;

async function verifyCopyOffThread(file: string, schema: number): Promise<void> {
  let answer: { rows?: string[]; version?: number; error?: string } | null = null;
  try {
    const sqlite = createRequire(import.meta.url).resolve('better-sqlite3');
    const full = statSync(file).size <= DB_SAFETY.fullCheckMaxBytes;
    answer = await new Promise((resolve, reject) => {
      const w = new Worker(VERIFY_WORKER, { eval: true, workerData: { file, full, sqlite } });
      w.once('message', (m: { rows?: string[]; version?: number; error?: string }) => { resolve(m); void w.terminate(); });
      w.once('error', reject);
      w.once('exit', (code) => { if (code !== 0) reject(new Error(`check thread ended with ${code}`)); });
    });
  } catch { answer = null; }
  if (answer === null) { verifyCopy(file, schema); return; } // no thread available: check here, as before
  if (answer.error !== undefined) throw new DbBackupError(answer.error);
  const rows = answer.rows ?? [];
  if (rows.length !== 1 || rows[0] !== 'ok') throw new DbBackupError(`The copy failed its check: ${rows.join('; ')}`);
  if (answer.version !== schema) throw new DbBackupError('The copy has a different schema version than the original.');
}

/** The copy must open, be one plain file (no WAL) and carry the same schema version. The caller closes it. */
function openCopy(file: string, schema: number): Db {
  const db = new Database(file, { fileMustExist: true });
  try {
    db.pragma('journal_mode = DELETE');
    if ((db.pragma('user_version', { simple: true }) as number) !== schema) throw new DbBackupError('The copy has a different schema version than the original.');
    return db;
  } catch (err) { db.close(); throw err; }
}

/** The same, and it must pass the check. */
function verifyCopy(file: string, schema: number): void {
  const db = openCopy(file, schema);
  try {
    const full = statSync(file).size <= DB_SAFETY.fullCheckMaxBytes;
    const rows = db.pragma(full ? 'integrity_check(5)' : 'quick_check(5)') as Array<Record<string, string>>;
    const first = rows[0] ? Object.values(rows[0])[0] : undefined;
    if (rows.length !== 1 || first !== 'ok') throw new DbBackupError(`The copy failed its check: ${rows.map((r) => Object.values(r)[0]).join('; ')}`);
  } finally {
    db.close();
  }
}

/**
 * Before any migration runs: if idx.db is behind this build's schema, take a backup first. Generic on purpose: it asks
 * "is a migration pending?" (user_version < appSchema), not which one, so a future migration is covered without change.
 * Returns the backup, or null when nothing is pending or there is nothing to protect.
 */
/** A failed upgrade retried within this window reuses the copy it already has. */
const PRE_MIGRATION_REUSE_MS = 6 * 60 * 60 * 1000;

export async function backupBeforeMigration(dataDir: string, appSchema: number, o: { now: number; keep: number }): Promise<BackupInfo | null> {
  const file = dbFile(dataDir);
  if (!existsSync(file) || statSync(file).size === 0) return null;
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const schema = db.pragma('user_version', { simple: true }) as number;
    if (schema >= appSchema) return null;
    // An upgrade that fails is retried on the next start with the file unchanged. One copy of that file is enough:
    // reuse the copy taken for this schema when the file has not been written since, or when it is only minutes old.
    const earlier = listBackups(dataDir).find((b) => b.reason === 'pre-migration' && b.schema === schema && b.usable);
    if (earlier) {
      let written = statSync(file).mtimeMs;
      try { written = Math.max(written, statSync(`${file}-wal`).mtimeMs); } catch { /* no write-ahead file */ }
      if (earlier.createdAt >= written || o.now - earlier.createdAt < PRE_MIGRATION_REUSE_MS) return earlier;
    }
    return await backupDatabase(db, dataDir, { reason: 'pre-migration', sourceChecked: true, ...o });
  } finally {
    db.close();
  }
}

/**
 * The main file's size at a clean moment, so a later start can tell a file that shrank. IDX-1676: a clean STOP (`stop: true`) also records the file's modified time and
 * that nothing waits in the write-ahead file; `checkedAt` is when a full check last passed (written by the preflight when it ran one; kept here).
 */
export function recordCleanState(dataDir: string, schema: number, now: number, o: { stop?: boolean } = {}): void {
  try {
    const file = dbFile(dataDir);
    const st = statSync(file);
    const before = readMarker(dataDir);
    const checkedAt = before?.checkedAt;
    let walBytes = 0;
    try { walBytes = statSync(`${file}-wal`).size; } catch { /* no write-ahead file */ }
    writeMarker(dataDir, { size: st.size, schema, at: now, ...(o.stop && walBytes === 0 ? { clean: true, mtimeMs: st.mtimeMs } : {}), ...(checkedAt !== undefined ? { checkedAt } : {}) });
  } catch { /* the marker is a convenience; never block a start or a quit */ }
}

/** True when the startup check may be skipped: see `DB_SAFETY.startCheckSkipMs`. Every condition is a proof that nothing wrote to the file since a clean stop that followed a passing check. */
export function startCheckCanSkip(file: string, marker: DbMarker | null, appSchema: number, now: number): boolean {
  const limit = DB_SAFETY.startCheckSkipMs;
  if (limit <= 0 || !marker || marker.clean !== true || marker.checkedAt === undefined || marker.mtimeMs === undefined) return false;
  // IDX-1902: an older schema is fine: the size and time below prove it is the very file that passed, and an upgrade checks its own copy before it changes anything.
  if (marker.schema > appSchema || now - marker.checkedAt >= limit || marker.checkedAt > now) return false;
  try {
    const st = statSync(file);
    if (st.size !== marker.size || st.mtimeMs !== marker.mtimeMs) return false;
    try { if (statSync(`${file}-wal`).size > 0) return false; } catch { /* no write-ahead file: good */ }
    return true;
  } catch { return false; }
}

/**
 * Decides whether the host may open idx.db. Applies a restore asked for in Settings first, then checks the file, then takes
 * the backup before a pending migration. Throws `DbProblemError` with the Recovery screen's report; returns when it is safe to open.
 */
export async function preflightDatabase(dataDir: string, o: { appSchema: number; now: () => number; log: Log; appVersion: string | null; synced?: (dataDir: string) => SyncedFolderInfo | null }): Promise<void> {
  const problem = (kind: DbProblemKind, detail: string, bytes: number, schema: number | null, synced?: SyncedFolderInfo): DbProblemError =>
    new DbProblemError(buildReport(dataDir, { kind, detail, bytes, schema, appSchema: o.appSchema, now: o.now(), appVersion: o.appVersion, ...(synced ? { synced } : {}) }));
  const file = dbFile(dataDir);

  // IDX-1444: before anything touches idx.db. A warning: Open it anyway counts for this start only, so it shows again next time.
  const synced = (o.synced ?? syncedDataFolder)(dataDir);
  if (synced) {
    o.log(`data folder is on ${synced.service}: ${synced.realPath}`);
    if (!hasAck(dataDir, 'synced-folder', o.now())) {
      const bytes = existsSync(file) ? statSync(file).size : 0;
      throw problem('synced-folder', `The data folder ${synced.linked ? 'is a link to' : 'is'} ${synced.realPath} (${synced.service}).`, bytes, null, synced);
    }
  }

  const request = readRestoreRequest(dataDir);
  if (request) {
    clearRestoreRequest(dataDir); // asked once: a failing restore must not loop
    try {
      const r = restoreBackup(dataDir, request.name, o.now(), o.appSchema);
      o.log(`restored backup ${request.name}; previous file kept at ${r.aside ?? '(none)'}`);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      o.log('restore failed; current data unchanged', err);
      throw problem('restore-failed', detail, existsSync(file) ? statSync(file).size : 0, null);
    }
  }

  const marker = readMarker(dataDir);
  if (!existsSync(file)) {
    // A torn or empty marker still proves a previous start. Parsing it as "no marker" would look like a first run.
    const markerOnDisk = existsSync(join(dataDir, DB_SAFETY.files.marker));
    if (marker || markerOnDisk) throw problem('missing', 'idx.db is not in the data folder, but a previous start recorded one.', 0, null);
    return; // a first run
  }
  const skipCheck = startCheckCanSkip(file, marker, o.appSchema, o.now());
  const found = inspectDatabaseFile(file, o.appSchema, { skipCheck });
  if (!found.ok) throw problem(found.kind, found.detail, found.bytes, found.schema);
  // IDX-1676: a check that really ran and passed is remembered (without the clean-stop proof: that only a clean stop may write), so a later start can skip it.
  if (!skipCheck) { try { writeMarker(dataDir, { size: marker?.size ?? found.bytes, schema: marker?.schema ?? (found.schema ?? o.appSchema), at: marker?.at ?? o.now(), checkedAt: o.now() }); } catch { /* the marker is a convenience */ } }
  try { accessSync(file, constants.W_OK); } catch (err) {
    throw problem('unreadable', `idx.db is read-only for this user (${(err as NodeJS.ErrnoException).code ?? 'no write access'}); it needs to be writable.`, found.bytes, found.schema);
  }
  if (marker && marker.size >= DB_SAFETY.shrunk.minBytes && found.bytes < marker.size * DB_SAFETY.shrunk.ratio && !hasAck(dataDir, 'shrunk', o.now())) {
    throw problem('shrunk', `idx.db is ${found.bytes} bytes; at the last clean start it was ${marker.size}.`, found.bytes, found.schema);
  }
  if (found.schema < o.appSchema) {
    try {
      const b = await backupBeforeMigration(dataDir, o.appSchema, { now: o.now(), keep: readBackupKeep(dataDir) });
      if (b) o.log(`backup before migration v${found.schema} to v${o.appSchema}: ${b.name}`);
    } catch (err) {
      if (!hasAck(dataDir, 'backup-failed', o.now())) throw problem('backup-failed', err instanceof Error ? err.message : String(err), found.bytes, found.schema);
      o.log('backup before migration failed; continuing because the person chose to', err);
    }
  }
}

export interface BackupStatus {
  dir: string;
  keep: number;
  keepDefault: number;
  keepMin: number;
  keepMax: number;
  shortenDays: number;
  shortenDefault: number;
  shortenMin: number;
  shortenMax: number;
  backups: BackupInfo[];
  /** Files kept aside by earlier recoveries. */
  asides: number;
  dbBytes: number;
  /** IDX-1443: every byte in the backups folder. */
  totalBytes: number;
  /** ticket 1867: the last daily backup failed; null after a good one. */
  dailyFailed: { at: number; message: string } | null;
  /** Newest schema this build can open. A backup above this is listed and refused. */
  appSchema: number;
  /** The last quiet shorten, or null when it has never run. */
  maintenance: MaintenanceNote | null;
}

/** What the running host does about backups: the daily one, Backup now, the keep setting, and a requested restore. */
export class BackupService {
  private timer: ReturnType<typeof setInterval> | undefined;
  private first: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  private maintaining: Promise<void> | undefined;
  private dailyFailed: { at: number; message: string } | null = null;

  constructor(private readonly deps: { db: Db; dataDir: string; now: () => number; log: Log; firstCheckDelayMs?: number; checkEveryMs?: number; onWriteFailed?: () => void }) {}

  status(): BackupStatus {
    const { dataDir } = this.deps;
    let dbBytes = 0;
    try { dbBytes = statSync(dbFile(dataDir)).size; } catch { /* none */ }
    return {
      dir: backupsDir(dataDir), keep: readBackupKeep(dataDir), keepDefault: DB_SAFETY.keep.default, keepMin: DB_SAFETY.keep.min, keepMax: DB_SAFETY.keep.max,
      shortenDays: readBackupPrefs(dataDir).shortenDays, shortenDefault: DB_SAFETY.retention.ageDays.default, shortenMin: DB_SAFETY.retention.ageDays.min, shortenMax: DB_SAFETY.retention.ageDays.max,
      backups: listBackups(dataDir), asides: listAsides(dataDir).length, dbBytes, totalBytes: backupsFolderBytes(dataDir), appSchema: migrations.length,
      maintenance: readMaintenanceNote(dataDir), dailyFailed: this.dailyFailed,
    };
  }

  async backupNow(reason: BackupReason = 'manual'): Promise<BackupInfo> {
    const b = await backupDatabase(this.deps.db, this.deps.dataDir, { reason, now: this.deps.now(), keep: readBackupKeep(this.deps.dataDir) });
    this.dailyFailed = null;
    return b;
  }

  /** `null` = Reset. Prunes at once when the new number is smaller. */
  setKeep(keep: number | null, shortenDays?: number | null): { keep: number; shortenDays: number } {
    const n = writeBackupKeep(this.deps.dataDir, keep);
    const days = shortenDays === undefined ? readBackupPrefs(this.deps.dataDir).shortenDays : writeShortenDays(this.deps.dataDir, shortenDays);
    pruneBackups(this.deps.dataDir, n, this.deps.now(), migrations.length);
    return { keep: n, shortenDays: days };
  }

  /** The daily backup: when the newest backup of any kind is older than a day. */
  async dailyIfDue(): Promise<BackupInfo | null> {
    if (this.stopped) return null;
    const newest = listBackups(this.deps.dataDir)[0];
    const now = this.deps.now();
    if (newest && !(now - newest.createdAt >= DB_SAFETY.minIntervalMs)) return null;
    try {
      const b = await this.backupNow('daily');
      this.deps.log(`daily backup: ${b.name}`);
      return b;
    } catch (err) {
      this.deps.log('daily backup failed', err);
      this.dailyFailed = { at: now, message: err instanceof Error ? err.message : String(err) };
      this.deps.onWriteFailed?.();
      return null;
    }
  }

  /**
   * Quiet maintenance: shorten old large tool outputs (only after a backup succeeded) and write a compacted copy.
   * Conversation text is never removed. The live file is not replaced.
   */
  maintainIfDue(): Promise<void> {
    this.maintaining ??= this.maintain().finally(() => { this.maintaining = undefined; });
    return this.maintaining;
  }

  private async maintain(): Promise<void> {
    if (this.stopped) return;
    const now = this.deps.now();
    if (!hostIsQuiet(this.deps.db, now)) return;
    if (!maintenanceIsDue(this.deps.dataDir, now)) return;
    try {
      const newest = listBackups(this.deps.dataDir)[0];
      if (!newest || now - newest.createdAt > DB_SAFETY.checkEveryMs) await this.backupNow('maintenance');
      const trimmed = trimLargeBlobs(this.deps.db, { now, ageMs: readBackupPrefs(this.deps.dataDir).shortenDays * DB_SAFETY.minIntervalMs });
      incrementalVacuum(this.deps.db);
      // ticket 1867: nothing shortened = no copy and no check; otherwise both run in a worker thread.
      const copy = trimmed.messages + trimmed.permissions === 0 ? null : await vacuumInto(this.deps.db, this.deps.dataDir);
      writeMaintenanceNote(this.deps.dataDir, { at: now, messages: trimmed.messages, permissions: trimmed.permissions, compact: copy !== null });
      this.deps.log(`maintenance: shortened ${trimmed.messages} tool outputs and ${trimmed.permissions} permission inputs${copy ? '' : ' (no compact copy)'}`);
    } catch (err) {
      this.deps.log('maintenance skipped', err);
    }
  }

  start(): void {
    if (this.first || this.timer) return;
    this.first = setTimeout(() => { void this.dailyIfDue(); }, this.deps.firstCheckDelayMs ?? DB_SAFETY.firstCheckDelayMs);
    this.first.unref?.();
    this.timer = setInterval(() => { void this.dailyIfDue().then(() => this.maintainIfDue()); }, this.deps.checkEveryMs ?? DB_SAFETY.checkEveryMs);
    this.timer.unref?.();
  }

  /** Stops the timers and waits for a backup in flight (the database must not close under it). */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.first) clearTimeout(this.first);
    if (this.timer) clearInterval(this.timer);
    this.first = undefined;
    this.timer = undefined;
    await this.maintaining;
    await inflight.get(this.deps.dataDir)?.catch(() => undefined);
  }
}
