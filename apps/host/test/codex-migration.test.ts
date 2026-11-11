import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { migrate, migrations } from '../src/db/database.js';

/** IDX-1167 v56: 'codex' joins the provider and chat-kind CHECKs; every existing row (and the columns added since v52, `smart`) survives the table rebuilds. */
describe('migration v56 (codex)', () => {
  it('keeps existing accounts and chats with all their columns, then accepts a Codex account and chat', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = OFF');
    const last = 55;
    for (let v = 0; v < last; v++) db.exec(migrations[v]!);
    db.pragma(`user_version = ${last}`);
    db.pragma('foreign_keys = ON');
    db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'P', '/tmp/p', 'repo', 1, 1)").run();
    db.prepare("INSERT INTO profiles (id, label, provider, kind) VALUES ('kimi', 'Kimi', 'kimi', 'kimi-default')").run();
    db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, preview, labels, smart, last_activity_at) VALUES ('s1', 'p1', 'kimi', 'kimi', 'T', 'idle', 1, 1, 1, 'hello', '[\"a\"]', '{\"t\":1}', 5)").run();
    db.prepare("INSERT INTO messages (id, session_id, role, parts, ts) VALUES ('m1', 's1', 'user', '[]', 1)").run();
    db.prepare("INSERT INTO ship_state (session_id) VALUES ('s1')").run();
    const before = db.prepare('SELECT * FROM profiles ORDER BY id').all();
    expect(() => db.prepare("INSERT INTO profiles (id, label, provider) VALUES ('c', 'C', 'codex')").run()).toThrow(/CHECK/);

    expect(migrate(db)).toBe(migrations.length);
    expect(db.pragma('foreign_key_check')).toEqual([]);
    expect(db.prepare('SELECT * FROM profiles ORDER BY id').all()).toEqual(before);
    expect(db.prepare("SELECT preview, labels, smart, last_activity_at FROM sessions WHERE id = 's1'").get()).toEqual({ preview: 'hello', labels: '["a"]', smart: '{"t":1}', last_activity_at: 5 });
    expect(db.prepare("SELECT count(*) AS n FROM messages WHERE session_id = 's1'").get()).toEqual({ n: 1 });
    expect(db.prepare("SELECT count(*) AS n FROM ship_state WHERE session_id = 's1'").get()).toEqual({ n: 1 });
    expect((db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('sessions_project', 'sessions_recent')").all() as unknown[]).length).toBe(2);

    db.prepare("INSERT INTO profiles (id, label, provider, kind) VALUES ('codex', 'Codex', 'codex', 'codex-default')").run();
    db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('s2', 'p1', 'codex', 'codex', 'C', 'idle', 1, 1, 1)").run();
    expect(() => db.prepare("INSERT INTO profiles (id, label, provider) VALUES ('x', 'X', 'other')").run()).toThrow(/CHECK/);
  });
});
