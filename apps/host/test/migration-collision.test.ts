import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { migrate, migrations } from '../src/db/database.js';
import { backupFileName, backupsDir, dbFile, listBackups, pruneBackups } from '../src/db/recovery-files.js';
import { backupBeforeMigration } from '../src/db/safety.js';

const here = dirname(fileURLToPath(import.meta.url));
const tables = (db: Database.Database): string[] =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name);

/** The schedules tables exactly as the 21 Nov Nightly created them when they held the number 60. */
const SCHEDULES_AS_V60 = migrations[60]!.replaceAll(' IF NOT EXISTS', '');

describe('a file from the build that numbered the schedules tables v60', () => {
  it('upgrades to the newest schema and ends with the same tables as a new file', () => {
    const old = new Database(':memory:');
    old.pragma('foreign_keys = OFF');
    for (let v = 0; v < 59; v++) old.exec(migrations[v]!);
    old.exec(SCHEDULES_AS_V60);
    old.pragma('user_version = 60');
    expect(tables(old)).toContain('work_schedules');
    expect(tables(old)).not.toContain('chat_outputs');

    expect(migrate(old)).toBe(migrations.length);

    const fresh = new Database(':memory:');
    migrate(fresh);
    expect(tables(old).sort()).toEqual(tables(fresh).sort());
    expect(tables(old)).toEqual(expect.arrayContaining(['chat_outputs', 'work_schedules', 'work_schedule_runs', 'acp_agents']));
  });

  it('keeps a schedule that was saved before the upgrade', () => {
    const old = new Database(':memory:');
    old.pragma('foreign_keys = OFF');
    for (let v = 0; v < 59; v++) old.exec(migrations[v]!);
    old.exec(SCHEDULES_AS_V60);
    old.pragma('user_version = 60');
    old.prepare("INSERT INTO work_schedules (id, project_id, prompt, kind, permission_mode, cadence_json, where_chat, shape, created_at, updated_at) VALUES ('s1','p1','hello','chat','ask','{}','new','one',1,1)").run();
    migrate(old);
    expect(old.prepare('SELECT prompt FROM work_schedules WHERE id = ?').get('s1')).toEqual({ prompt: 'hello' });
  });
});

describe('shipped migrations are never edited, reordered or inserted before', () => {
  it('matches the recorded fingerprint of every shipped entry', () => {
    const recorded = JSON.parse(readFileSync(join(here, 'fixtures/migration-fingerprints.json'), 'utf8')) as string[];
    const now = migrations.map((m) => createHash('sha256').update(m).digest('hex').slice(0, 16));
    // A new migration goes at the END and its fingerprint is appended to the fixture. Any other difference means a
    // shipped entry changed or two pull requests took the same number: fix the migration list, not the fixture.
    expect(now.slice(0, recorded.length)).toEqual(recorded);
    expect(now.length).toBe(recorded.length);
  });
});

describe('a failed upgrade that is retried', () => {
  const stale = (dir: string, schema: number): void => {
    const db = new Database(dbFile(dir));
    db.pragma('foreign_keys = OFF');
    for (let v = 0; v < schema; v++) db.exec(migrations[v]!);
    db.pragma(`user_version = ${schema}`);
    db.close();
  };

  it('takes one copy, not one per start', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-retry-'));
    stale(dir, migrations.length - 1);
    const first = await backupBeforeMigration(dir, migrations.length, { now: 1_800_000_000_000, keep: 7 });
    const second = await backupBeforeMigration(dir, migrations.length, { now: 1_800_000_036_000, keep: 7 });
    const third = await backupBeforeMigration(dir, migrations.length, { now: 1_800_000_072_000, keep: 7 });
    expect(second?.name).toBe(first?.name);
    expect(third?.name).toBe(first?.name);
    expect(listBackups(dir).filter((b) => b.reason === 'pre-migration')).toHaveLength(1);
  });

  it('takes a new copy when the file was written after the earlier copy and hours have passed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-retry-'));
    stale(dir, migrations.length - 1);
    const first = await backupBeforeMigration(dir, migrations.length, { now: 1_800_000_000_000, keep: 7 });
    const later = 1_800_000_000_000 + 7 * 60 * 60 * 1000;
    utimesSync(dbFile(dir), later / 1000, later / 1000);
    const second = await backupBeforeMigration(dir, migrations.length, { now: later + 1000, keep: 7 });
    expect(second?.name).not.toBe(first?.name);
  });

  it('pruning keeps the newest copy before each upgrade and removes the repeats', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-prune-'));
    const db = new Database(dbFile(dir)); db.exec('CREATE TABLE t (a)'); db.close();
    const body = readFileSync(dbFile(dir));
    mkdirSync(backupsDir(dir), { recursive: true });
    for (let i = 0; i < 12; i++) writeFileSync(join(backupsDir(dir), backupFileName(1_800_000_000_000 + i * 36_000, 'pre-migration', 60)), body);
    writeFileSync(join(backupsDir(dir), backupFileName(1_700_000_000_000, 'pre-migration', 55)), body);
    pruneBackups(dir, 3, 1_800_000_500_000);
    const left = listBackups(dir);
    expect(left.filter((b) => b.schema === 60)).toHaveLength(3);
    expect(left.filter((b) => b.schema === 55)).toHaveLength(1);
  });
});
