import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EAGER_RESUME_COUNT } from '@idx/protocol/config';
import { migrate, migrations, openDatabase } from '../src/db/database.js';

describe('database', () => {
  it('resolves @idx/protocol from source', () => {
    expect(EAGER_RESUME_COUNT).toBe(8);
  });

  it('creates every table and seeds the personal profile', () => {
    const db = openDatabase(':memory:');
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>).map((r) => r.name);
    expect(tables).toEqual(expect.arrayContaining(['attention', 'messages', 'permissions', 'profiles', 'projects', 'sessions', 'windows']));
    expect(db.pragma('user_version', { simple: true })).toBe(migrations.length);
    expect(db.prepare('SELECT id, provider FROM profiles ORDER BY id').all()).toEqual([{ id: 'gemini', provider: 'gemini' }, { id: 'personal', provider: 'claude' }]);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    db.close();
  });

  it('is idempotent and refuses a newer schema', () => {
    const db = openDatabase(':memory:');
    expect(migrate(db)).toBe(migrations.length);
    db.pragma(`user_version = ${migrations.length + 1}`);
    expect(() => migrate(db)).toThrow(/newer than this build/);
    db.close();
  });

  it('persists to a file across reopen', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-db-'));
    const file = join(dir, 'idx.db');
    const a = openDatabase(file);
    a.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'n', '/x', 'repo', 1, 1)").run();
    a.close();
    const b = openDatabase(file);
    expect(b.prepare('SELECT COUNT(*) AS n FROM projects').get()).toEqual({ n: 1 });
    b.close();
    rmSync(dir, { recursive: true, force: true });
  });
});
