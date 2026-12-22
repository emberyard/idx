import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { migrate, migrations } from '../src/db/database.js';

/** ticket 1874: the `outbox` rebuild (its CHECK gains `accepted` and `handed`) on a populated database from before it. */
const BEFORE = migrations.findIndex((m) => m.includes('CREATE TABLE outbox_new'));

describe('ticket 1874 migration', () => {
  it('keeps every queued and returned row, in order, and accepts the new states only', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = OFF');
    for (let v = 0; v < BEFORE; v++) db.exec(migrations[v]!);
    db.pragma(`user_version = ${BEFORE}`);
    db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p', 'p', '/tmp/p', 'repo', 1, 1)").run();
    db.prepare("INSERT INTO profiles (id, label, provider, kind) VALUES ('a', 'a', 'claude', 'claude-default') ON CONFLICT DO NOTHING").run();
    db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('s', 'p', 'a', 'claude', 't', 'idle', 1, 1, 1)").run();
    const add = db.prepare("INSERT INTO outbox (id, session_id, text, images, delivery, held_by, state, reason, created_at) VALUES (?, 's', ?, '[\"/a.png\"]', 'queue', 'host', ?, ?, 5)");
    for (let i = 0; i < 500; i++) add.run(`o${i}`, `message ${i}`, i % 2 ? 'queued' : 'returned', i % 2 ? null : 'gone');
    const before = db.prepare('SELECT rowid, * FROM outbox ORDER BY rowid').all() as object[];

    db.pragma('foreign_keys = ON');
    expect(migrate(db)).toBe(migrations.length);

    expect(db.prepare('SELECT rowid, * FROM outbox ORDER BY rowid').all()).toEqual(before.map((r) => ({ ...r, client_id: null })));
    expect(db.pragma('foreign_key_check')).toEqual([]);
    const state = db.prepare("INSERT INTO outbox (id, session_id, text, delivery, held_by, state, created_at) VALUES (?, 's', 'x', 'queue', 'host', ?, 1)");
    state.run('n1', 'accepted');
    state.run('n2', 'handed');
    expect(() => state.run('n3', 'lost')).toThrow(/CHECK/);
    db.prepare("DELETE FROM sessions WHERE id = 's'").run();
    expect(db.prepare('SELECT COUNT(*) AS n FROM outbox').get()).toEqual({ n: 0 });
  });
});
