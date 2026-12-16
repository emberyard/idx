import { mkdtempSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { repairRecency } from '../src/sessions/recency-repair.js';

// Ticket 1762: runs on a scratch copy built from the real migrations, never on real data.
let root: string;
beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-recency-'))); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

it('puts a bumped chat back to its newest message, once, and touches nothing else', () => {
  const db = openDatabase(join(root, 'idx.db'));
  db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'p1', '/tmp/p1', 'repo', 1, 1)").run();
  const ses = db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES (?, 'p1', 'personal', 'claude', ?, ?, 1, 9000, ?)");
  ses.run('bumped', 'Renamed', 'idle', 9000);
  ses.run('fine', 'Fine', 'idle', 400);
  ses.run('working', 'Working', 'working', 9000);
  ses.run('empty', 'Empty', 'idle', 9000);
  const msg = db.prepare("INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, 'user', '[]', ?)");
  for (const id of ['bumped', 'fine', 'working']) { msg.run(`${id}-a`, id, 100); msg.run(`${id}-b`, id, 400); }
  const before = db.prepare('SELECT id, title, status, updated_at, created_at FROM sessions ORDER BY id').all();
  const lastOf = (id: string) => (db.prepare('SELECT last_event_at AS t FROM sessions WHERE id = ?').get(id) as { t: number }).t;

  expect(repairRecency(db)).toBe(1);
  expect(lastOf('bumped')).toBe(400);
  expect(lastOf('fine')).toBe(400);
  expect(lastOf('working')).toBe(9000);
  expect(lastOf('empty')).toBe(9000);
  expect(db.prepare('SELECT id, title, status, updated_at, created_at FROM sessions ORDER BY id').all()).toEqual(before);
  expect((db.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n).toBe(6);

  db.prepare("UPDATE sessions SET last_event_at = 9999 WHERE id = 'bumped'").run();
  expect(repairRecency(db)).toBe(0); // the marker: it never runs twice
  expect(lastOf('bumped')).toBe(9999);
  db.close();
});
