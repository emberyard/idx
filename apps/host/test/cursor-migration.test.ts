import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { migrate, migrations } from '../src/db/database.js';

/** IDX-459 v23: 'cursor' joins the provider and chat-kind CHECKs; every existing row survives the table rebuilds. */
describe('migration v23 (cursor)', () => {
  it('keeps existing accounts, chats, messages and their links, then accepts a Cursor account and chat', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = OFF');
    for (let v = 0; v < 22; v++) db.exec(migrations[v]!);
    db.pragma('user_version = 22');
    db.pragma('foreign_keys = ON');
    db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'P', '/tmp/p', 'repo', 1, 1)").run();
    db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, preview, chat_options) VALUES ('s1', 'p1', 'personal', 'claude', 'T', 'idle', 1, 1, 1, 'hello', '{\"effort\":\"high\"}')").run();
    db.prepare("INSERT INTO messages (id, session_id, role, parts, ts) VALUES ('m1', 's1', 'user', '[]', 1)").run();
    const before = (db.prepare("SELECT id, label, provider, kind FROM profiles ORDER BY id").all());
    expect(() => db.prepare("INSERT INTO profiles (id, label, provider) VALUES ('c', 'C', 'cursor')").run()).toThrow(/CHECK/);

    expect(migrate(db)).toBe(migrations.length);
    expect(db.pragma('foreign_key_check')).toEqual([]);
    expect(db.prepare("SELECT id, label, provider, kind FROM profiles ORDER BY id").all()).toEqual(before);
    expect(db.prepare("SELECT preview, chat_options FROM sessions WHERE id = 's1'").get()).toEqual({ preview: 'hello', chat_options: '{"effort":"high"}' });
    expect(db.prepare("SELECT count(*) AS n FROM messages WHERE session_id = 's1'").get()).toEqual({ n: 1 });
    expect((db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('sessions_project', 'sessions_recent')").all() as unknown[]).length).toBe(2);

    db.prepare("INSERT INTO profiles (id, label, provider, kind) VALUES ('cursor', 'Cursor', 'cursor', 'cursor-default')").run();
    db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('s2', 'p1', 'cursor', 'cursor', 'C', 'idle', 1, 1, 1)").run();
    expect(() => db.prepare("INSERT INTO profiles (id, label, provider) VALUES ('x', 'X', 'other')").run()).toThrow(/CHECK/);
  });
});
