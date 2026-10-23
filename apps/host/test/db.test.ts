import { chmodSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { EAGER_RESUME_COUNT } from '@idx/protocol/config';
import { migrate, migrations, openDatabase } from '../src/db/database.js';

const mode = (f: string): number => statSync(f).mode & 0o777;

describe('database', () => {
  it('resolves @idx/protocol from source', () => {
    expect(EAGER_RESUME_COUNT).toBe(0);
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

  it('v23 (IDX-458) widens provider and kind to grok, keeps every row and column, and still refuses other values', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    for (let v = 0; v < 22; v++) { db.exec(migrations[v]!); db.pragma(`user_version = ${v + 1}`); }
    db.prepare("INSERT INTO profiles (id, label, provider, env, kind, note) VALUES ('w', 'Work', 'claude', '{}', 'claude-subscription', 'keep me')").run();
    db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p', 'p', '/p', 'repo', 1, 1)").run();
    db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, preview, restart_interrupt) VALUES ('s', 'p', 'w', 'gemini', 'T', 'idle', 1, 2, 3, 'hello', '{\"at\":1}')").run();
    db.prepare("INSERT INTO outbox (id, session_id, text, delivery, held_by, state, created_at) VALUES ('o', 's', 'x', 'send', 'host', 'queued', 1)").run();
    expect(migrate(db)).toBe(migrations.length);
    expect(db.prepare("SELECT label, provider, kind, note FROM profiles WHERE id = 'w'").get()).toEqual({ label: 'Work', provider: 'claude', kind: 'claude-subscription', note: 'keep me' });
    expect(db.prepare("SELECT kind, title, preview, restart_interrupt FROM sessions WHERE id = 's'").get()).toEqual({ kind: 'gemini', title: 'T', preview: 'hello', restart_interrupt: '{"at":1}' });
    expect(db.prepare("SELECT count(*) AS n FROM outbox").get()).toEqual({ n: 1 }); // the child row survived the rebuild
    db.prepare("INSERT INTO profiles (id, label, provider, env, kind) VALUES ('g', 'Grok', 'grok', '{}', 'grok-default')").run();
    db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('s2', 'p', 'g', 'grok', 'G', 'idle', 1, 1, 1)").run();
    expect(() => db.prepare("INSERT INTO profiles (id, label, provider, env) VALUES ('x', 'X', 'nope', '{}')").run()).toThrow();
    expect(() => db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('s3', 'p', 'g', 'nope', 'N', 'idle', 1, 1, 1)").run()).toThrow();
    expect(db.pragma('foreign_key_check')).toEqual([]);
    expect((db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'sessions'").all() as Array<{ name: string }>).map((r) => r.name)).toEqual(expect.arrayContaining(['sessions_project', 'sessions_recent']));
    db.close();
  });

  it('creates idx.db and its WAL/SHM files owner-only (0600)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-db-mode-'));
    try {
      const file = join(dir, 'idx.db');
      const db = openDatabase(file);
      db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p', 'p', '/p', 'repo', 1, 1)").run();
      for (const f of [file, `${file}-wal`, `${file}-shm`]) expect(mode(f), f).toBe(0o600);
      db.close();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('tightens a database an older build left 0644', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-db-mode-'));
    try {
      const file = join(dir, 'idx.db');
      openDatabase(file).close();
      chmodSync(file, 0o644);
      writeFileSync(`${file}-shm`, ''); chmodSync(`${file}-shm`, 0o644);
      const db = openDatabase(file);
      expect(mode(file)).toBe(0o600);
      expect(mode(`${file}-shm`)).toBe(0o600);
      db.close();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('is idempotent and refuses a newer schema', () => {
    const db = openDatabase(':memory:');
    expect(migrate(db)).toBe(migrations.length);
    db.pragma(`user_version = ${migrations.length + 1}`);
    expect(() => migrate(db)).toThrow(/newer than this build/);
    db.close();
  });

  it('migrates v0 → latest one step at a time, with no gaps, and every step leaves the schema valid', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    for (let v = 0; v < migrations.length; v++) {
      expect(db.pragma('user_version', { simple: true })).toBe(v);
      expect(typeof migrations[v]).toBe('string');
      expect(migrations[v]!.trim().length).toBeGreaterThan(0);
      db.exec(migrations[v]!);
      db.pragma(`user_version = ${v + 1}`);
      expect(db.pragma('foreign_key_check')).toEqual([]);
    }
    expect(migrate(db)).toBe(migrations.length);
    const cols = (t: string): string[] => (db.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string }>).map((c) => c.name);
    // IDX-62 (v7), IDX-63 (v8), IDX-68 accounts (v9), IDX-65 browser views (v10), IDX-76 preview (v11), IDX-77 handoff (v12)
    // IDX-110 quick (v13), IDX-174 archive reason (v14) and IDX-180 title source (v15) land, in that order.
    expect(migrations.length).toBe(24); // ticket 202 adds v21 (chat_options); IDX-422 adds v22 (restart_interrupt); IDX-458 adds v23 (grok kind); IDX-459 adds v24 (cursor kind)
    expect(cols('sessions')).toContain('restart_interrupt'); // IDX-422 (v22)
    expect(cols('profiles')).toContain('note'); // ticket 282 (v20)
    expect(cols('profiles')).toEqual(expect.arrayContaining(['sharing_mode', 'sharing_items'])); // ticket 279 (v19)
    expect(cols('profiles')).toEqual(expect.arrayContaining(['folder', 'folder_origin', 'folder_created_at', 'last_checked_at'])); // IDX-277 (v18)
    expect(cols('retired_folders')).toContain('removed_at');
    expect(cols('sessions')).toEqual(expect.arrayContaining(['title_source', 'title_full']));
    expect(cols('projects')).toContain('quick');
    expect(cols('profiles')).toEqual(expect.arrayContaining(['kind', 'config']));
    expect(cols('messages')).toContain('parent_tool_use_id');
    expect(cols('sessions')).toEqual(expect.arrayContaining(['phone_access', 'transcript_mark', 'preview', 'handoff']));
    db.close();
  });

  it('IDX-110 v13: a sandbox with at most one chat (not pinned) is a quick chat; a multi-chat or pinned one and repos are not', () => {
    const db = new Database(':memory:');
    for (let v = 0; v < 12; v++) db.exec(migrations[v]!);
    const project = (id: string, kind: string, pinned = 0) => db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at, pinned) VALUES (?, ?, ?, ?, 1, 1, ?)").run(id, id, `/x/${id}`, kind, pinned);
    let n = 0;
    const chat = (pid: string, kind = 'claude', archived = 0) => db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, archived) VALUES (?, ?, 'personal', ?, 't', 'idle', 1, 1, 1, ?)").run(`s${++n}`, pid, kind, archived);
    project('empty', 'sandbox'); project('one', 'sandbox'); chat('one'); chat('one', 'shell'); chat('one', 'claude', 1);
    project('two', 'sandbox'); chat('two'); chat('two', 'gemini'); project('pinned', 'sandbox', 1); project('repo', 'repo');
    db.exec(migrations[12]!);
    expect(Object.fromEntries((db.prepare('SELECT id, quick FROM projects').all() as Array<{ id: string; quick: number }>).map((r) => [r.id, r.quick])))
      .toEqual({ empty: 1, one: 1, two: 0, pinned: 0, repo: 0 });
    db.close();
  });

  it('IDX-65 v10: views keep their rows and accept a popped-out browser tab', () => {
    const db = new Database(':memory:');
    for (let v = 0; v < 9; v++) db.exec(migrations[v]!);
    db.exec(`INSERT INTO views (id, kind, project_id, ref, target_key, window_id, home_window_id, created_at) VALUES ('v1', 'session', 'p1', '{"sessionId":"s1"}', 'session:s1', 'w2', 'w1', 1)`);
    expect(() => db.exec(`INSERT INTO views VALUES ('v2', 'browser', 'p1', '{}', 'browser:t1', 'w3', 'w1', 2)`)).toThrow(/CHECK/);
    db.exec(migrations[9]!);
    db.exec(`INSERT INTO views (id, kind, project_id, ref, target_key, window_id, home_window_id, created_at) VALUES ('v2', 'browser', 'p1', '{"tabId":"t1"}', 'browser:t1', 'w3', 'w1', 2)`);
    expect(db.prepare('SELECT id, kind FROM views ORDER BY id').all()).toEqual([{ id: 'v1', kind: 'session' }, { id: 'v2', kind: 'browser' }]);
    expect(() => db.exec(`INSERT INTO views VALUES ('v3', 'browser', 'p1', '{}', 'browser:t1', 'w4', NULL, 3)`)).toThrow(/UNIQUE/);
    expect(() => db.exec(`INSERT INTO views VALUES ('v4', 'nope', 'p1', '{}', 'x', 'w4', NULL, 3)`)).toThrow(/CHECK/);
    db.close();
  });

  it('IDX-191: v16 moves an old stored 14-day clean-up to the Never default, once, and keeps any other explicit number', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-cleanup-'));
    try {
      const make = (name: string, value: string | null): string => {
        const file = join(dir, name);
        const db = new Database(file);
        db.pragma('foreign_keys = ON');
        for (let v = 0; v < 15; v++) db.exec(migrations[v]!);
        db.pragma('user_version = 15');
        db.exec("INSERT INTO settings (key, value) VALUES ('claudePath', '\"/opt/claude\"')");
        if (value !== null) db.prepare("INSERT INTO settings (key, value) VALUES ('sandboxCleanupDays', ?)").run(value);
        db.close();
        return file;
      };
      const read = (file: string): Record<string, string> => {
        const db = openDatabase(file);
        const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{ key: string; value: string }>;
        db.close();
        return Object.fromEntries(rows.map((r) => [r.key, r.value]));
      };
      expect(read(make('stored14.db', '14'))).toEqual({ claudePath: '"/opt/claude"' }); // the old default: gone, so it reads as Never
      expect(read(make('stored30.db', '30'))).toEqual({ claudePath: '"/opt/claude"', sandboxCleanupDays: '30' }); // explicit: kept
      expect(read(make('stored0.db', '0'))).toEqual({ claudePath: '"/opt/claude"', sandboxCleanupDays: '0' });
      expect(read(make('never-set.db', null))).toEqual({ claudePath: '"/opt/claude"' });
      // Once: a 14 chosen after the upgrade is an explicit choice and survives later starts.
      const file = join(dir, 'stored14.db');
      const db = openDatabase(file);
      db.prepare("INSERT INTO settings (key, value) VALUES ('sandboxCleanupDays', '14')").run();
      db.close();
      expect(read(file).sandboxCleanupDays).toBe('14');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('a v0.1.6 database (v6) upgrades through v7 and v8 and keeps its rows', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    for (let v = 0; v < 6; v++) db.exec(migrations[v]!);
    db.pragma('user_version = 6');
    db.exec(`INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'n', '/x', 'repo', 1, 1);
      INSERT INTO sessions (id, project_id, profile_id, kind, title, status, permission_mode, created_at, updated_at, last_event_at)
        VALUES ('s1', 'p1', 'personal', 'claude', 't', 'idle', 'ask', 1, 1, 1);
      INSERT INTO messages (id, session_id, role, parts, ts) VALUES ('m1', 's1', 'user', '[]', 1);`);
    expect(migrate(db)).toBe(migrations.length);
    expect(db.prepare("SELECT parent_tool_use_id AS p FROM messages WHERE id = 'm1'").get()).toEqual({ p: null });
    expect(db.prepare("SELECT phone_access AS a, transcript_mark AS m FROM sessions WHERE id = 's1'").get()).toEqual({ a: null, m: null });
    db.close();
  });

  it('v4 widens permission_mode to every IDX mode and keeps v3 rows, children and indexes', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    for (let v = 0; v < 3; v++) db.exec(migrations[v]!);
    db.pragma('user_version = 3');
    db.exec(`INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'n', '/x', 'repo', 1, 1);
      INSERT INTO sessions (id, project_id, profile_id, kind, title, status, permission_mode, created_at, updated_at, last_event_at)
        VALUES ('s1', 'p1', 'personal', 'claude', 't', 'idle', 'auto', 1, 1, 1);
      INSERT INTO messages (id, session_id, role, parts, ts) VALUES ('m1', 's1', 'user', '[]', 1);
      INSERT INTO attention (session_id, project_id, kind, since) VALUES ('s1', 'p1', 'done', 1);`);
    expect(() => db.prepare("UPDATE sessions SET permission_mode = 'bypass' WHERE id = 's1'").run()).toThrow(/CHECK/);
    expect(migrate(db)).toBe(migrations.length);
    expect(db.prepare("SELECT permission_mode FROM sessions WHERE id = 's1'").get()).toEqual({ permission_mode: 'auto' });
    expect(db.prepare('SELECT COUNT(*) AS n FROM messages').get()).toEqual({ n: 1 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM attention').get()).toEqual({ n: 1 });
    for (const mode of ['ask', 'accept-edits', 'plan', 'auto', 'dont-ask', 'bypass']) {
      db.prepare('UPDATE sessions SET permission_mode = ? WHERE id = ?').run(mode, 's1');
    }
    expect(() => db.prepare("UPDATE sessions SET permission_mode = 'yolo' WHERE id = 's1'").run()).toThrow(/CHECK/);
    const indexes = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'sessions' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>).map((r) => r.name);
    expect(indexes).toEqual(['sessions_project', 'sessions_recent']);
    // Foreign keys are back on and still enforced against the rebuilt table.
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(() => db.prepare("INSERT INTO messages (id, session_id, role, parts, ts) VALUES ('m2', 'nope', 'user', '[]', 1)").run()).toThrow(/FOREIGN KEY/);
    db.prepare("DELETE FROM sessions WHERE id = 's1'").run();
    expect(db.prepare('SELECT COUNT(*) AS n FROM messages').get()).toEqual({ n: 0 });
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
