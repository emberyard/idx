import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DB_SAFETY } from '@idx/protocol/config-db-safety';
import { migrations, openDatabase } from '../src/db/database.js';
import { backupFileName, dbFile, listAsides, listBackups, pruneBackups, readBackupKeep, readBackupPrefs, restoreBackup, writeBackupKeep } from '../src/db/recovery-files.js';
import { inspectDatabaseFile, preflightDatabase } from '../src/db/safety.js';
import { HostAlreadyRunningError, assertNoLiveHost, readLock, releaseLock, reserveLock, writeLock } from '../src/lockfile.js';
import { ShadowStore } from '../src/snapshots/shadow-store.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const scratch = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'idx-1196-'));
  dirs.push(d);
  return d;
};
const log = (): void => undefined;
const pre = (dir: string) => preflightDatabase(dir, { appSchema: migrations.length, now: () => 10, log, appVersion: null });

function seed(file: string): void {
  const db = openDatabase(file);
  db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p', 'p', '/p', 'repo', 1, 1)").run();
  db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('s', 'p', 'personal', 'claude', 't', 'idle', 1, 1, 1)").run();
  db.prepare("INSERT INTO messages (id, session_id, role, parts, ts) VALUES ('kept', 's', 'user', ?, 1)").run(JSON.stringify([{ type: 'text', text: 'checkpointed-row' }]));
  db.pragma('wal_checkpoint(TRUNCATE)');
  db.close();
}

describe('IDX-1196 persistence edges', () => {
  it('a torn recovery json file is not a first run and does not shrink how many backups are kept', async () => {
    const missing = scratch();
    writeFileSync(join(missing, DB_SAFETY.files.marker), '{"size":');
    await expect(pre(missing)).rejects.toMatchObject({ report: { kind: 'missing' } });
    expect(existsSync(dbFile(missing))).toBe(false);

    const healthy = scratch();
    seed(dbFile(healthy));
    writeFileSync(join(healthy, DB_SAFETY.files.marker), '{"size":');
    await expect(pre(healthy)).resolves.toBeUndefined();
    const db = openDatabase(dbFile(healthy));
    expect(db.prepare("SELECT parts FROM messages WHERE id = 'kept'").get()).toEqual({ parts: JSON.stringify([{ type: 'text', text: 'checkpointed-row' }]) });
    db.close();

    expect(readBackupKeep(scratch())).toBe(DB_SAFETY.keep.default);
    const prefs = scratch();
    expect(writeBackupKeep(prefs, 12)).toBe(12);
    const torn = scratch();
    const bdir = join(torn, DB_SAFETY.backupDir);
    mkdirSync(bdir);
    const header = Buffer.alloc(4096); Buffer.from('SQLite format 3\0', 'latin1').copy(header); header.writeUInt16BE(4096, 16);
    for (let i = 0; i < 10; i++) writeFileSync(join(bdir, backupFileName(1_700_000_000_000 + i * 1000, 'daily', 4)), header);
    writeFileSync(join(torn, DB_SAFETY.files.backupSettings), '{"keep":60');
    expect(readBackupKeep(torn)).toBe(DB_SAFETY.keep.max);
    expect(readBackupPrefs(torn).shortenDays).toBe(DB_SAFETY.retention.ageDays.max);
    pruneBackups(torn, readBackupKeep(torn));
    expect(listBackups(torn)).toHaveLength(10);
  });

  it('a truncated sqlite backup is not restored, and a torn wal sidecar keeps checkpointed rows', () => {
    const dir = scratch();
    const file = dbFile(dir);
    seed(file);
    const good = readFileSync(file);
    const bdir = join(dir, DB_SAFETY.backupDir);
    mkdirSync(bdir);
    const headerName = backupFileName(1_700_000_000_000, 'daily', 1);
    const tornName = backupFileName(1_700_000_001_000, 'manual', 1);
    const okName = backupFileName(1_700_000_002_000, 'daily', 1);
    writeFileSync(join(bdir, headerName), good.subarray(0, 16));
    writeFileSync(join(bdir, tornName), good.subarray(0, 100));
    writeFileSync(join(bdir, okName), good);
    const listed = listBackups(dir);
    expect(listed.find((b) => b.name === headerName)?.usable).toBe(false);
    expect(listed.find((b) => b.name === tornName)?.usable).toBe(false);
    expect(listed.find((b) => b.name === okName)?.usable).toBe(true);
    expect(() => restoreBackup(dir, headerName, 5)).toThrow(/not a readable database/);
    expect(() => restoreBackup(dir, tornName, 6)).toThrow(/not a readable database/);
    expect(readFileSync(file)).toEqual(good);
    expect(listAsides(dir)).toEqual([]);
    expect(readdirSync(bdir).filter((n) => n.endsWith('-wal') || n.endsWith('-shm'))).toEqual([]);

    const live = openDatabase(file);
    live.pragma('wal_autocheckpoint = 0');
    live.prepare("INSERT INTO messages (id, session_id, role, parts, ts) VALUES ('pending', 's', 'user', '[]', 2)").run();
    const crash = join(dir, 'crash');
    mkdirSync(crash);
    const crashed = join(crash, 'idx.db');
    copyFileSync(file, crashed);
    copyFileSync(`${file}-wal`, `${crashed}-wal`);
    if (existsSync(`${file}-shm`)) copyFileSync(`${file}-shm`, `${crashed}-shm`);
    const walSize = statSync(`${crashed}-wal`).size;
    expect(walSize).toBeGreaterThan(32);
    truncateSync(`${crashed}-wal`, walSize - 8);
    live.close();
    expect(inspectDatabaseFile(crashed, migrations.length)).toMatchObject({ ok: true });
    const recovered = openDatabase(crashed);
    expect(recovered.prepare("SELECT id FROM messages ORDER BY id").all()).toEqual([{ id: 'kept' }]);
    recovered.close();
  });

  it('a corrupt snapshot log is not an empty history, and a torn last line keeps earlier records', async () => {
    const base = scratch();
    const work = join(base, 'work');
    mkdirSync(work);
    writeFileSync(join(work, 'café.txt'), 'one\n');
    const store = new ShadowStore({ root: join(base, 'snaps'), log, now: () => 1_700_000_000_000 });
    expect(store.entries('none')).toEqual([]);
    const snap = await store.snapshot('p1', work, { reason: 'turn-end' });
    const listed = execFileSync('git', ['--git-dir', store.gitDir('p1'), 'ls-tree', '-r', '--name-only', snap.id], { encoding: 'utf8' });
    expect(listed.normalize('NFC')).toContain('café.txt');
    const jsonl = join(store.gitDir('p1'), 'idx', 'snapshots.jsonl');
    const good = readFileSync(jsonl);
    const corrupt = '{{{not-json';
    writeFileSync(jsonl, corrupt);
    await expect(store.snapshot('p1', work, { reason: 'check' })).rejects.toThrow(/corrupt snapshot record/);
    await expect(store.prune('p1', 0)).rejects.toThrow(/corrupt snapshot record/);
    expect(readFileSync(jsonl, 'utf8')).toBe(corrupt);
    expect(execFileSync('git', ['--git-dir', store.gitDir('p1'), 'rev-parse', '--verify', `refs/idx/s/${snap.id}`], { encoding: 'utf8' }).trim()).toBe(snap.id);
    writeFileSync(jsonl, Buffer.concat([good, Buffer.from('{"id":')]));
    expect(store.entries('p1').map((e) => e.id)).toEqual([snap.id]);
    await store.settled();
  }, 20_000);

  it('a later duplicate turn record with no start does not erase a valid recovery point', async () => {
    const base = scratch();
    const work = join(base, 'work');
    mkdirSync(work);
    writeFileSync(join(work, 'a.txt'), 'v\n');
    const store = new ShadowStore({ root: join(base, 'snaps'), log, now: () => 1_700_000_000_000 });
    const snap = await store.snapshot('p1', work, { reason: 'turn-start' });
    const line = { kind: 'turn' as const, sessionId: 's', messageId: 'm', startedAt: 10, start: snap.id, startValid: true };
    await store.record('p1', line);
    await store.record('p1', { ...line, startedAt: 11, start: null, startValid: false });
    expect(store.turnLines('p1').filter((l) => l.kind === 'turn')).toHaveLength(2);
    expect(store.turn('p1', 's', 'm').turn).toMatchObject({ start: snap.id, startValid: true, startedAt: 10 });
    await store.record('p1', { ...line, startedAt: 12 });
    expect(store.turn('p1', 's', 'm').turn).toMatchObject({ start: snap.id, startValid: true, startedAt: 12 });
    await store.settled();
  }, 20_000);

  it('an unreadable lockfile is not replaced, and a torn lockfile is not a live lock', () => {
    const dir = scratch();
    const file = join(dir, 'host.json');
    const body = { pid: 999_999, port: 4100, token: 'x'.repeat(64), version: '0.1.0', protocol: 1, startedAt: 1 };
    const raw = JSON.stringify(body);
    writeFileSync(file, raw);
    chmodSync(file, 0);
    try {
      let denied = false;
      try { readFileSync(file); } catch (err) { denied = (err as NodeJS.ErrnoException).code === 'EACCES'; }
      expect(denied).toBe(true);
      expect(() => readLock(file)).toThrow(HostAlreadyRunningError);
      expect(() => writeLock(file, { ...body, pid: process.pid }, () => false)).toThrow(HostAlreadyRunningError);
      expect(existsSync(`${file}.${process.pid}.tmp`)).toBe(false);
    } finally {
      chmodSync(file, 0o600);
    }
    expect(readFileSync(file, 'utf8')).toBe(raw);
    expect(() => reserveLock(file)).not.toThrow();
    releaseLock(file);

    writeFileSync(file, raw.slice(0, 12));
    expect(readLock(file)).toBeNull();
    expect(() => assertNoLiveHost(file, () => true)).not.toThrow();
    writeLock(file, { ...body, pid: process.pid }, () => false);
    expect(readLock(file)?.pid).toBe(process.pid);
    releaseLock(file);
    expect(existsSync(file)).toBe(false);
  });
});
