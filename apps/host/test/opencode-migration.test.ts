import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { migrate, migrations } from '../src/db/database.js';

/** IDX-970 v51: 'opencode' joins the provider and chat-kind CHECKs; every existing row (and the columns added since v24) survives the table rebuilds. */
describe('migration v51 (opencode)', () => {
  it('keeps existing accounts and chats with all their columns, then accepts an OpenCode account and chat', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = OFF');
    const last = 50; // v51 (OpenCode) is under test; the later versions (v52 dsh, v53 smart titles, v54 review) follow
    for (let v = 0; v < last; v++) db.exec(migrations[v]!);
    db.pragma(`user_version = ${last}`);
    db.pragma('foreign_keys = ON');
    db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'P', '/tmp/p', 'repo', 1, 1)").run();
    db.prepare("INSERT INTO profiles (id, label, provider, kind) VALUES ('cursor', 'Cursor', 'cursor', 'cursor-default')").run();
    db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, preview, labels, last_activity_at, origin_project_name) VALUES ('s1', 'p1', 'cursor', 'cursor', 'T', 'idle', 1, 1, 1, 'hello', '[\"a\"]', 5, 'Elsewhere')").run();
    db.prepare("INSERT INTO messages (id, session_id, role, parts, ts) VALUES ('m1', 's1', 'user', '[]', 1)").run();
    const before = db.prepare('SELECT * FROM profiles ORDER BY id').all();
    expect(() => db.prepare("INSERT INTO profiles (id, label, provider) VALUES ('k', 'K', 'opencode')").run()).toThrow(/CHECK/);

    expect(migrate(db)).toBe(migrations.length);
    expect(db.pragma('foreign_key_check')).toEqual([]);
    expect(db.prepare('SELECT * FROM profiles ORDER BY id').all()).toEqual(before);
    expect(db.prepare("SELECT preview, labels, last_activity_at, origin_project_name FROM sessions WHERE id = 's1'").get()).toEqual({ preview: 'hello', labels: '["a"]', last_activity_at: 5, origin_project_name: 'Elsewhere' });
    expect(db.prepare("SELECT count(*) AS n FROM messages WHERE session_id = 's1'").get()).toEqual({ n: 1 });
    expect((db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('sessions_project', 'sessions_recent')").all() as unknown[]).length).toBe(2);

    db.prepare("INSERT INTO profiles (id, label, provider, kind) VALUES ('opencode', 'OpenCode', 'opencode', 'opencode-default')").run();
    db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('s2', 'p1', 'opencode', 'opencode', 'K', 'idle', 1, 1, 1)").run();
    expect(() => db.prepare("INSERT INTO profiles (id, label, provider) VALUES ('x', 'X', 'other')").run()).toThrow(/CHECK/);
  });
});
