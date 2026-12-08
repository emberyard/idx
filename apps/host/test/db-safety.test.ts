import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, utimesSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DB_SAFETY } from '@idx/protocol/config-db-safety';
import { migrations, openDatabase } from '../src/db/database.js';
import {
  backupFileName, listAsides, listBackups, moveAside, parseBackupName, pruneBackups, readBackupKeep, readBackupPrefs, readMarker, restoreBackup, startFresh, writeAck, writeBackupKeep, writeMarker, writeShortenDays,
  writeRestoreRequest,
} from '../src/db/recovery-files.js';
import { BackupService, DbProblemError, backupBeforeMigration, backupDatabase, inspectDatabaseFile, preflightDatabase, problemFromOpenError, recordCleanState, startCheckCanSkip } from '../src/db/safety.js';
import { startHost } from '../src/start-host.js';
import { handleStartFailure } from '../src/startup-failure.js';
import { FakeDriver } from '../src/testing.js';

/**
 * IDX-549 / IDX-511 fault injection, on COPIES in a scratch data dir. The nine cases of the audit: control, zero_byte,
 * truncated_half, garbage_header, bitflip_mid, newer_schema, readonly_db, plus the two bad-JSON-row cases which are IDX-550's
 * (a row that parses badly is not a damaged file; the file passes its check and opens).
 */

let root: string;
let golden: string;
beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-dbsafety-'))); golden = makeGolden(join(root, 'golden')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

const sha = (f: string): string => createHash('sha256').update(readFileSync(f)).digest('hex');
const log = (): void => undefined;

/** A real database from the real migrations with about 2 MB of chats in it, closed cleanly (one file, no -wal). */
function makeGolden(dir: string): string {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'idx.db');
  const db = openDatabase(file);
  db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'p1', '/tmp/p1', 'repo', 1, 1)").run();
  db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('s1', 'p1', 'personal', 'claude', 'T', 'idle', 1, 1, 1)").run();
  const ins = db.prepare("INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, 's1', 'user', ?, ?)");
  db.transaction(() => { for (let i = 0; i < 3000; i++) ins.run(`m${i}`, JSON.stringify([{ type: 'text', text: `message ${i} ${'x'.repeat(500)}` }]), i); })();
  db.close();
  return file;
}

/** A fresh data dir holding a COPY of the golden file mutated by `mutate`. */
function scratch(name: string, mutate: (file: string) => void = () => undefined): { dir: string; file: string } {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'idx.db');
  copyFileSync(golden, file);
  mutate(file);
  return { dir, file };
}

const cases: Record<string, { mutate: (f: string) => void; kind: string }> = {
  zero_byte: { mutate: (f) => truncateSync(f, 0), kind: 'empty' },
  truncated_half: { mutate: (f) => truncateSync(f, Math.floor(statSync(f).size / 2)), kind: 'corrupt' },
  garbage_header: { mutate: (f) => writeFileSync(f, Buffer.concat([Buffer.from('this is not a sqlite database at all '), Buffer.alloc(8192, 7)])), kind: 'not-sqlite' },
  bitflip_mid: { mutate: (f) => { const b = readFileSync(f); const at = Math.floor(b.length / 2); for (let i = 0; i < 40; i++) b[at + i * 997]! ^= 0xff; writeFileSync(f, b); }, kind: 'corrupt' },
  newer_schema: { mutate: (f) => { const d = new Database(f); d.pragma('user_version = 999'); d.close(); }, kind: 'newer' },
};

describe('the audit\'s database fault cases', () => {
  it('control: a healthy copy passes the check', () => {
    const { file } = scratch('control');
    expect(inspectDatabaseFile(file, migrations.length)).toMatchObject({ ok: true, schema: migrations.length, check: 'integrity' });
  });

  for (const [name, c] of Object.entries(cases)) {
    it(`${name}: found by the startup check as "${c.kind}", file left byte for byte as it was`, async () => {
      const { dir, file } = scratch(name, c.mutate);
      const before = existsSync(file) ? sha(file) : '';
      const size = statSync(file).size;
      const found = inspectDatabaseFile(file, migrations.length);
      expect(found).toMatchObject({ ok: false, kind: c.kind });
      await expect(preflightDatabase(dir, { appSchema: migrations.length, now: () => 5, log, appVersion: '0.0.0' })).rejects.toMatchObject({ report: { kind: c.kind, bytes: size } });
      expect(statSync(file).size).toBe(size);
      expect(sha(file)).toBe(before);
      expect(readdirSync(dir).sort()).toEqual(['idx.db']); // no -wal, no new file, no backup of a damaged file
    });

    it(`${name}: startHost refuses it with the report, releases the lock and changes nothing`, async () => {
      const { dir, file } = scratch(`h-${name}`, c.mutate);
      const before = sha(file);
      const err = await startHost({ dataDir: dir, eagerResume: 0, log, drivers: { claude: (id) => new FakeDriver(id) } }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(DbProblemError);
      expect((err as DbProblemError).report).toMatchObject({ kind: c.kind, appSchema: migrations.length, dataDir: dir });
      expect(existsSync(join(dir, 'host.json'))).toBe(false);
      expect(sha(file)).toBe(before);
      expect(handleStartFailure(err, { dataDir: dir, log, stdout: () => undefined })).toBe(DB_SAFETY.exitCode);
      expect(JSON.parse(readFileSync(join(dir, DB_SAFETY.files.problem), 'utf8'))).toMatchObject({ kind: c.kind });
    });
  }

  it('zero_byte: never becomes a clean install, even though the file looks like a first run', async () => {
    const { dir, file } = scratch('zero', (f) => truncateSync(f, 0));
    await expect(startHost({ dataDir: dir, eagerResume: 0, log, drivers: {} })).rejects.toBeInstanceOf(DbProblemError);
    expect(statSync(file).size).toBe(0);
  });

  it('readonly_db: the Mac refusing to write idx.db is a problem with the file, not a crash with a stack trace', async () => {
    const { dir, file } = scratch('ro', (f) => chmodSync(f, 0o400));
    const err = await startHost({ dataDir: dir, eagerResume: 0, log, drivers: {} }).catch((e: unknown) => e);
    chmodSync(file, 0o600);
    expect(err).toBeInstanceOf(DbProblemError);
    expect((err as DbProblemError).report.kind).toBe('unreadable');
    expect((err as DbProblemError).report.detail).toMatch(/read-only/);
  });

  it('bad JSON rows are not a damaged file: the file passes (their own handling is IDX-550)', () => {
    const { file } = scratch('badjson', (f) => { const d = new Database(f); d.prepare("UPDATE messages SET parts='{not json' WHERE id='m5'").run(); d.close(); });
    expect(inspectDatabaseFile(file, migrations.length)).toMatchObject({ ok: true });
  });

  it('a crash that left an uncheckpointed -wal is not a false alarm, and its rows are counted', () => {
    const { dir, file } = scratch('wal');
    const live = new Database(file);
    live.pragma('journal_mode = WAL');
    live.pragma('wal_autocheckpoint = 0');
    live.prepare("INSERT INTO messages (id, session_id, role, parts, ts) VALUES ('wal1', 's1', 'user', '[]', 1)").run();
    // the process "dies" here: copy the files as they lie on disk
    const crash = join(dir, 'crash');
    mkdirSync(crash);
    for (const s of ['', '-wal', '-shm']) if (existsSync(file + s)) copyFileSync(file + s, join(crash, `idx.db${s}`));
    live.close();
    expect(existsSync(join(crash, 'idx.db-wal'))).toBe(true);
    expect(inspectDatabaseFile(join(crash, 'idx.db'), migrations.length)).toMatchObject({ ok: true });
    const db = openDatabase(join(crash, 'idx.db'));
    expect(db.prepare("SELECT count(*) AS n FROM messages WHERE id = 'wal1'").get()).toEqual({ n: 1 });
    db.close();
  });

  it('SQLite error codes map to the right problem; a migration\'s own error is not one', () => {
    const o = { appSchema: 1, now: 1, appVersion: null };
    const mk = (code: string): Error => Object.assign(new Error('x'), { code });
    expect(problemFromOpenError(root, mk('SQLITE_BUSY'), o)?.report.kind).toBe('locked');
    expect(problemFromOpenError(root, mk('SQLITE_NOTADB'), o)?.report.kind).toBe('not-sqlite');
    expect(problemFromOpenError(root, mk('SQLITE_CORRUPT_VTAB'), o)?.report.kind).toBe('corrupt');
    expect(problemFromOpenError(root, mk('SQLITE_READONLY_DIRECTORY'), o)?.report.kind).toBe('unreadable');
    expect(problemFromOpenError(root, mk('SQLITE_ERROR'), o)).toBeNull();
    expect(problemFromOpenError(root, new Error('plain'), o)).toBeNull();
  });
});

describe('startup rules', () => {
  const pre = (dir: string, now = 1000) => preflightDatabase(dir, { appSchema: migrations.length, now: () => now, log, appVersion: null });

  it('a first run (no file, no marker) passes; a missing file after a clean start is a problem, not a fresh install', async () => {
    const dir = join(root, 'first');
    mkdirSync(dir);
    await expect(pre(dir)).resolves.toBeUndefined();
    writeMarker(dir, { size: 5000, schema: 1, at: 1 });
    await expect(pre(dir)).rejects.toMatchObject({ report: { kind: 'missing' } });
  });

  it('a file far smaller than at the last clean start asks first; the answer holds for one start', async () => {
    const { dir, file } = scratch('shrunk');
    writeMarker(dir, { size: statSync(file).size * 5, schema: migrations.length, at: 1 });
    await expect(pre(dir)).rejects.toMatchObject({ report: { kind: 'shrunk' } });
    writeAck(dir, 'shrunk', 1000);
    await expect(pre(dir, 2000)).resolves.toBeUndefined();
    await expect(pre(dir, 1000 + DB_SAFETY.ackTtlMs + 1)).rejects.toMatchObject({ report: { kind: 'shrunk' } });
  });

  it('a small marker never raises the shrunk alarm (fresh installs, tiny files)', async () => {
    const { dir } = scratch('small');
    writeMarker(dir, { size: 4096, schema: migrations.length, at: 1 });
    await expect(pre(dir)).resolves.toBeUndefined();
  });

  it('startHost leaves a marker and takes it again at close', async () => {
    const { dir } = scratch('marker');
    const host = await startHost({ dataDir: dir, eagerResume: 0, log, drivers: { claude: (id) => new FakeDriver(id) } });
    expect(readMarker(dir)).toMatchObject({ schema: migrations.length });
    await host.close();
    expect(readMarker(dir)?.size).toBe(statSync(join(dir, 'idx.db')).size);
  });
});

describe('backups', () => {
  it('starting twice does not arm a second pair of timers', () => {
    vi.useFakeTimers();
    try {
      const { dir, file } = scratch('timers');
      const db = openDatabase(file);
      const svc = new BackupService({ db, dataDir: dir, now: () => 1, log, firstCheckDelayMs: 60_000, checkEveryMs: 60_000 });
      const before = vi.getTimerCount();
      svc.start();
      const armed = vi.getTimerCount();
      expect(armed).toBe(before + 2);
      svc.start();
      expect(vi.getTimerCount()).toBe(armed);
      void svc.stop();
      expect(vi.getTimerCount()).toBe(before);
      db.close();
    } finally { vi.useRealTimers(); }
  });

  it('a backup is a consistent single file (no -wal), owner-only, checked, and readable as a database', async () => {
    const { dir, file } = scratch('b1');
    const db = openDatabase(file);
    const b = await backupDatabase(db, dir, { reason: 'manual', now: 1_700_000_000_000, keep: 7 });
    expect(b).toMatchObject({ reason: 'manual', schema: migrations.length, usable: true });
    const p = join(dir, DB_SAFETY.backupDir, b.name);
    expect(statSync(p).mode & 0o777).toBe(0o600);
    expect(readdirSync(join(dir, DB_SAFETY.backupDir))).toEqual([b.name]);
    const copy = new Database(p, { readonly: true });
    expect(copy.prepare('SELECT count(*) AS n FROM messages').get()).toEqual({ n: 3000 });
    expect(copy.pragma('integrity_check', { simple: true })).toBe('ok');
    copy.close();
    db.close();
  });

  it('is consistent while the host keeps writing (online backup, not a file copy)', async () => {
    const { dir, file } = scratch('b2');
    const db = openDatabase(file);
    const ins = db.prepare("INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, 's1', 'user', ?, ?)");
    let i = 0;
    const writer = setInterval(() => { db.transaction(() => { for (let k = 0; k < 20; k++) ins.run(`w${i++}`, '[]', i); })(); }, 1);
    const b = await backupDatabase(db, dir, { reason: 'daily', now: 1, keep: 7 });
    clearInterval(writer);
    const copy = new Database(join(dir, DB_SAFETY.backupDir, b.name), { readonly: true });
    expect(copy.pragma('integrity_check', { simple: true })).toBe('ok');
    expect((copy.prepare('SELECT count(*) AS n FROM messages').get() as { n: number }).n).toBeGreaterThanOrEqual(3000);
    copy.close();
    db.close();
  });

  it('keeps the newest N and removes only older backups; Reset is the default', async () => {
    const { dir, file } = scratch('b3');
    const db = openDatabase(file);
    for (let i = 0; i < 5; i++) await backupDatabase(db, dir, { reason: 'daily', now: 1_700_000_000_000 + i * 1000, keep: 3 });
    const names = listBackups(dir).map((b) => b.createdAt);
    expect(names).toEqual([1_700_000_004_000, 1_700_000_003_000, 1_700_000_002_000]);
    expect(readBackupKeep(dir)).toBe(DB_SAFETY.keep.default);
    expect(writeBackupKeep(dir, 2)).toBe(2);
    expect(readBackupKeep(dir)).toBe(2);
    expect(writeBackupKeep(dir, 9999)).toBe(DB_SAFETY.keep.max);
    expect(writeShortenDays(dir, 45)).toBe(45);
    expect(writeBackupKeep(dir, null)).toBe(DB_SAFETY.keep.default);
    expect(readBackupPrefs(dir).shortenDays).toBe(45);
    pruneBackups(dir, 1);
    expect(listBackups(dir)).toHaveLength(1);
    expect(existsSync(file)).toBe(true); // pruning never touches the database
    db.close();
  });

  it('a failed backup lists nothing and leaves no partial file', async () => {
    const { dir, file } = scratch('b4');
    const db = openDatabase(file);
    mkdirSync(join(dir, DB_SAFETY.backupDir));
    chmodSync(join(dir, DB_SAFETY.backupDir), 0o500);
    await expect(backupDatabase(db, dir, { reason: 'manual', now: 1, keep: 7 })).rejects.toThrow();
    chmodSync(join(dir, DB_SAFETY.backupDir), 0o700);
    expect(readdirSync(join(dir, DB_SAFETY.backupDir))).toEqual([]);
    db.close();
  });

  it('file names round-trip, and a stranger in the folder is ignored', () => {
    const n = backupFileName(1_700_000_000_123, 'pre-migration', 24);
    expect(parseBackupName(n)).toEqual({ createdAt: 1_700_000_000_123, reason: 'pre-migration', schema: 24 });
    expect(parseBackupName('notes.txt')).toBeNull();
    expect(parseBackupName('../idx-20261024T071548123Z-daily-v24.db')).toBeNull();
  });

  it('daily: once a day at most, counted from the newest backup of any kind', async () => {
    const { dir, file } = scratch('daily');
    const db = openDatabase(file);
    let now = 1_700_000_000_000;
    const svc = new BackupService({ db, dataDir: dir, now: () => now, log });
    expect(await svc.dailyIfDue()).not.toBeNull();
    now += 60 * 60 * 1000;
    expect(await svc.dailyIfDue()).toBeNull();
    now += DB_SAFETY.minIntervalMs;
    expect(await svc.dailyIfDue()).not.toBeNull();
    expect(listBackups(dir)).toHaveLength(2);
    await svc.stop();
    db.close();
  });

  it('a backup made by hand counts as today\'s, so the daily one does not follow it at once', async () => {
    const { dir, file } = scratch('manual');
    const db = openDatabase(file);
    const now = 1_700_000_000_000;
    const svc = new BackupService({ db, dataDir: dir, now: () => now, log });
    await svc.backupNow();
    expect(await svc.dailyIfDue()).toBeNull();
    await svc.stop();
    db.close();
  });
});

describe('before every migration', () => {
  /** A database at an older schema, built from the real migrations. */
  function atVersion(dir: string, v: number): string {
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'idx.db');
    const db = new Database(file);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = OFF');
    for (let i = 0; i < v; i++) { db.exec(migrations[i]!); db.pragma(`user_version = ${i + 1}`); }
    db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'p1', '/tmp/p1', 'repo', 1, 1)").run();
    db.close();
    return file;
  }

  it('is generic: any pending migration (not one named version) is preceded by a backup at the OLD schema', async () => {
    const dir = join(root, 'mig');
    atVersion(dir, migrations.length - 1);
    const b = await backupBeforeMigration(dir, migrations.length, { now: 1_700_000_000_000, keep: 7 });
    expect(b).toMatchObject({ reason: 'pre-migration', schema: migrations.length - 1, usable: true });
    const copy = new Database(join(dir, DB_SAFETY.backupDir, b!.name), { readonly: true });
    expect(copy.pragma('user_version', { simple: true })).toBe(migrations.length - 1);
    copy.close();
  });

  it('no backup when nothing is pending, and none for a file with nothing in it', async () => {
    const { dir } = scratch('nomig');
    expect(await backupBeforeMigration(dir, migrations.length, { now: 1, keep: 7 })).toBeNull();
    const empty = join(root, 'emptydir');
    mkdirSync(empty);
    expect(await backupBeforeMigration(empty, migrations.length, { now: 1, keep: 7 })).toBeNull();
  });

  it('startHost on an older database: backup first, then migrate; the backup still holds the old shape', async () => {
    const dir = join(root, 'mig2');
    atVersion(dir, migrations.length - 1);
    const host = await startHost({ dataDir: dir, eagerResume: 0, log, drivers: { claude: (id) => new FakeDriver(id) } });
    const backups = listBackups(dir);
    expect(backups.some((b) => b.reason === 'pre-migration' && b.schema === migrations.length - 1)).toBe(true);
    expect(host.context.deps.db.pragma('user_version', { simple: true })).toBe(migrations.length);
    await host.close();
  });

  it('a backup that cannot be made stops the migration and says so; "continue without" is the person\'s explicit choice', async () => {
    const dir = join(root, 'mig3');
    const file = atVersion(dir, migrations.length - 1);
    mkdirSync(join(dir, DB_SAFETY.backupDir));
    chmodSync(join(dir, DB_SAFETY.backupDir), 0o500);
    const before = sha(file);
    const err = await startHost({ dataDir: dir, eagerResume: 0, log, drivers: {} }).catch((e: unknown) => e);
    expect((err as DbProblemError).report.kind).toBe('backup-failed');
    expect(sha(file)).toBe(before); // not migrated
    writeAck(dir, 'backup-failed', Date.now());
    const host = await startHost({ dataDir: dir, eagerResume: 0, log, drivers: { claude: (id) => new FakeDriver(id) } });
    expect(host.context.deps.db.pragma('user_version', { simple: true })).toBe(migrations.length);
    await host.close();
    chmodSync(join(dir, DB_SAFETY.backupDir), 0o700);
  });
});

describe('recovery actions never delete', () => {
  it('start fresh moves idx.db and its -wal/-shm aside together, removes the marker, and lists them', () => {
    const { dir, file } = scratch('fresh');
    writeFileSync(`${file}-wal`, 'w');
    writeFileSync(`${file}-shm`, 's');
    writeMarker(dir, { size: 1, schema: 1, at: 1 });
    const { aside } = startFresh(dir, 1_700_000_000_000);
    expect(aside).toMatch(/idx\.db\.broken-\d{8}T\d{9}Z$/);
    expect(existsSync(file)).toBe(false);
    expect(readdirSync(dir).filter((n) => n.startsWith('idx.db.broken-')).length).toBe(3);
    expect(listAsides(dir)).toHaveLength(1);
    expect(readMarker(dir)).toBeNull();
  });

  it('moving aside twice in the same millisecond keeps both', () => {
    const { dir, file } = scratch('twice');
    moveAside(dir, 'broken', 5);
    copyFileSync(golden, file);
    moveAside(dir, 'broken', 5);
    expect(listAsides(dir)).toHaveLength(2);
  });

  it('restore puts a backup in place, keeps the previous file as idx.db.replaced-…, and refuses names that are not backups', async () => {
    const { dir, file } = scratch('restore');
    const db = openDatabase(file);
    const b = await backupDatabase(db, dir, { reason: 'manual', now: 1_700_000_000_000, keep: 7 });
    db.prepare("INSERT INTO messages (id, session_id, role, parts, ts) VALUES ('later', 's1', 'user', '[]', 1)").run();
    db.close();
    const r = restoreBackup(dir, b.name, 1_700_000_100_000);
    expect(r.aside).toMatch(/idx\.db\.replaced-/);
    const kept = new Database(r.aside!, { readonly: true });
    expect(kept.prepare("SELECT count(*) AS n FROM messages WHERE id = 'later'").get()).toEqual({ n: 1 }); // nothing lost
    kept.close();
    const now = new Database(file, { readonly: true });
    expect(now.prepare("SELECT count(*) AS n FROM messages WHERE id = 'later'").get()).toEqual({ n: 0 });
    now.close();
    const names = listBackups(dir);
    expect(names.map((b) => b.reason).sort()).toEqual(['before-restore', 'manual']); // the chosen backup stays, plus a copy taken first
    expect(() => restoreBackup(dir, '../../etc/passwd', 1)).toThrow();
    expect(() => restoreBackup(dir, 'idx-20200101T000000000Z-daily-v1.db', 1)).toThrow(/no longer/);
  });

  it('a damaged backup is refused and the current file is untouched', () => {
    const { dir, file } = scratch('badbackup');
    mkdirSync(join(dir, DB_SAFETY.backupDir));
    const name = backupFileName(1, 'daily', 1);
    writeFileSync(join(dir, DB_SAFETY.backupDir, name), 'not a database');
    const before = sha(file);
    expect(() => restoreBackup(dir, name, 2)).toThrow(/not a readable database/);
    expect(sha(file)).toBe(before);
    expect(listBackups(dir)[0]?.usable).toBe(false);
  });

  it('a restore asked for in Settings is applied by the next start, once; a failing one leaves the data alone and says so', async () => {
    const { dir, file } = scratch('req');
    const db = openDatabase(file);
    const b = await backupDatabase(db, dir, { reason: 'manual', now: 1_700_000_000_000, keep: 7 });
    db.prepare("INSERT INTO messages (id, session_id, role, parts, ts) VALUES ('later', 's1', 'user', '[]', 1)").run();
    db.close();
    writeRestoreRequest(dir, b.name, 1);
    await preflightDatabase(dir, { appSchema: migrations.length, now: () => 1_700_000_100_000, log, appVersion: null });
    expect(listAsides(dir)).toHaveLength(1);
    expect(existsSync(join(dir, DB_SAFETY.files.restoreRequest))).toBe(false);
    const before = sha(file);
    writeRestoreRequest(dir, 'idx-20200101T000000000Z-daily-v1.db', 1);
    await expect(preflightDatabase(dir, { appSchema: migrations.length, now: () => 3, log, appVersion: null })).rejects.toMatchObject({ report: { kind: 'restore-failed' } });
    expect(sha(file)).toBe(before);
    await expect(preflightDatabase(dir, { appSchema: migrations.length, now: () => 4, log, appVersion: null })).resolves.toBeUndefined(); // asked once only
  });

  it('recordCleanState and the report list the backups newest first', async () => {
    const { dir, file } = scratch('report');
    const db = openDatabase(file);
    await backupDatabase(db, dir, { reason: 'daily', now: 1_700_000_000_000, keep: 7 });
    await backupDatabase(db, dir, { reason: 'manual', now: 1_700_000_050_000, keep: 7 });
    db.close();
    recordCleanState(dir, migrations.length, 5);
    truncateSync(file, 0);
    const err = await preflightDatabase(dir, { appSchema: migrations.length, now: () => 6, log, appVersion: '9.9.9' }).catch((e: unknown) => e) as DbProblemError;
    expect(err.report.backups.map((b) => b.reason)).toEqual(['manual', 'daily']);
    expect(err.report.appVersion).toBe('9.9.9');
  });
});

// IDX-1676: the startup check is skipped only when a clean stop, an untouched file and a recent passing check prove nothing changed. Any doubt = the check runs.
describe('startup check shortcut (IDX-1676)', () => {
  const NOW = 1_800_000_000_000;
  const schema = migrations.length;
  const flip = (f: string): void => { const b = readFileSync(f); const at = Math.floor(b.length / 2); for (let i = 0; i < 40; i++) b[at + i * 997]! ^= 0xff; writeFileSync(f, b); };
  /** A data dir whose file is damaged but looks untouched (same size, same modified time) and whose marker says: clean stop, checked `checkedAgoMs` ago. */
  function damagedLookingClean(name: string, over: Partial<{ clean: boolean; checkedAgoMs: number | null; mtimeShift: number; schema: number }> = {}): string {
    const { dir, file } = scratch(name);
    const before = statSync(file);
    flip(file);
    utimesSync(file, before.atimeMs / 1000, before.mtimeMs / 1000);
    const m = statSync(file);
    writeMarker(dir, {
      size: m.size, schema: over.schema ?? schema, at: NOW - 1000, ...(over.clean === false ? {} : { clean: true }), mtimeMs: m.mtimeMs + (over.mtimeShift ?? 0),
      ...(over.checkedAgoMs === null ? {} : { checkedAt: NOW - (over.checkedAgoMs ?? 60_000) }),
    });
    return dir;
  }
  const run = (dir: string): Promise<void> => preflightDatabase(dir, { appSchema: schema, now: () => NOW, log, appVersion: 'test' });

  it('skips the full read when the last stop was clean, the file is untouched and a check passed recently', async () => {
    const dir = damagedLookingClean('skip');
    await expect(run(dir)).resolves.toBeUndefined();
    expect(readMarker(dir)?.checkedAt).toBe(NOW - 60_000); // a skipped check does not renew the date
  });
  it('control: without the proof the same damaged file is caught (no clean stop, a changed time, an old check, no check on record, another schema)', async () => {
    for (const [name, over] of Object.entries({
      noClean: { clean: false }, moved: { mtimeShift: 1000 }, old: { checkedAgoMs: DB_SAFETY.startCheckSkipMs + 1 }, never: { checkedAgoMs: null }, other: { schema: schema - 1 },
    })) {
      await expect(run(damagedLookingClean(name, over)), name).rejects.toBeInstanceOf(DbProblemError);
    }
  });
  it('a write-ahead file with content, or a file of another size, is never skipped', () => {
    const { dir, file } = scratch('wal');
    const st = statSync(file);
    const marker = { size: st.size, schema, at: NOW, clean: true, mtimeMs: st.mtimeMs, checkedAt: NOW - 1 };
    expect(startCheckCanSkip(file, marker, schema, NOW)).toBe(true);
    writeFileSync(`${file}-wal`, 'x');
    expect(startCheckCanSkip(file, marker, schema, NOW)).toBe(false);
    rmSync(`${file}-wal`);
    expect(startCheckCanSkip(file, { ...marker, size: st.size + 1 }, schema, NOW)).toBe(false);
    expect(startCheckCanSkip(file, { ...marker, checkedAt: NOW + 10 }, schema, NOW)).toBe(false);
    expect(dir).toBeTruthy();
  });
  it('only a clean stop writes the proof; a start writes none; the check date is kept', () => {
    const { dir } = scratch('mark');
    writeMarker(dir, { size: 1, schema, at: NOW, checkedAt: NOW });
    recordCleanState(dir, schema, NOW);
    expect(readMarker(dir)).toMatchObject({ schema, at: NOW, checkedAt: NOW });
    expect(readMarker(dir)?.clean).toBeUndefined();
    recordCleanState(dir, schema, NOW + 5, { stop: true });
    expect(readMarker(dir)).toMatchObject({ clean: true, checkedAt: NOW, mtimeMs: statSync(join(dir, 'idx.db')).mtimeMs });
    recordCleanState(dir, schema, NOW + 9, {});
    expect(readMarker(dir)?.clean).toBeUndefined();
    expect(readMarker(dir)?.checkedAt).toBe(NOW);
  });
});

describe('a check that ran is remembered (IDX-1676)', () => {
  it('a healthy file that was checked records the date, and the next start after a clean stop skips', async () => {
    const { dir, file } = scratch('remember');
    const NOW = 1_800_000_000_000;
    const pf = (now: number): Promise<void> => preflightDatabase(dir, { appSchema: migrations.length, now: () => now, log, appVersion: 'test' });
    writeMarker(dir, { size: statSync(file).size, schema: migrations.length, at: NOW - 5 }); // a start wrote this
    await pf(NOW);
    expect(readMarker(dir)?.checkedAt).toBe(NOW);
    recordCleanState(dir, migrations.length, NOW + 1, { stop: true });
    expect(startCheckCanSkip(file, readMarker(dir), migrations.length, NOW + 2)).toBe(true);
  });
});
