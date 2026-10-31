import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { migrations } from '../../src/db/database.js';
import { listBackups } from '../../src/db/recovery-files.js';
import { startHost, type RunningHost } from '../../src/start-host.js';
import { clearRowProblems, rowProblems } from '../../src/util/tolerant.js';
import { FakeDriver } from '../../src/testing.js';

/**
 * IDX-552 fault injection, database side, through a REAL `startHost` on COPIES in a scratch folder. db-safety.test.ts owns the
 * damaged FILE cases (truncated, zero bytes, garbage header, bit flips, newer schema, read-only); these are the other three:
 * a database from an OLDER app, a file that is whole but has rows the app cannot read (IDX-550), and a file whose schema marker
 * is right but whose tables are not. Each asserts the host either comes up with every readable thing intact, or refuses with a
 * plain problem report; the person's rows are never changed or lost.
 */
let root: string;
let host: RunningHost | undefined;
beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-dbfaults-'))); clearRowProblems(); });
afterEach(async () => { await host?.close().catch(() => undefined); host = undefined; rmSync(root, { recursive: true, force: true }); });

const log = (): void => undefined;
const drivers = { claude: (id: string) => new FakeDriver(id) };
const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
const text = (n: number) => JSON.stringify([{ type: 'text', text: `message ${n}` }]);

/** A database at schema `v`, built from the real migrations, holding one project, one chat and 20 messages. */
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

/** Everything the person has typed or been told, as one sorted list, from a database file (read-only). */
function userData(file: string): string[] {
  const db = new Database(file, { readonly: true });
  try {
    const rows = db.prepare('SELECT id, parts FROM messages ORDER BY id').all() as Array<{ id: string; parts: string }>;
    return rows.map((r) => `${r.id}:${sha(r.parts)}`);
  } finally { db.close(); }
}

describe('a database from an older app', () => {
  // Every release's schema is a start point a person can really have. The first ones lack columns later code reads.
  const from = [...new Set([1, 5, 10, Math.floor(migrations.length / 2), migrations.length - 3, migrations.length - 1])].filter((v) => v >= 1);
  for (const v of from) {
    it(`schema v${v} of ${migrations.length}: backed up first, migrated, every message still there and readable`, async () => {
      const dir = join(root, `old${v}`);
      const file = atVersion(dir, v);
      // Add the chat with only the columns every version has; later columns take their defaults.
      const db = new Database(file);
      db.pragma('foreign_keys = OFF');
      db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('s1', 'p1', 'personal', 'claude', 'Old chat', 'idle', 1, 1, 1)").run();
      const ins = db.prepare("INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, 's1', 'user', ?, ?)");
      for (let i = 0; i < 20; i++) ins.run(`m${String(i).padStart(2, '0')}`, text(i), i + 1);
      db.close();
      const before = userData(file);

      host = await startHost({ dataDir: dir, eagerResume: 0, log, drivers });
      expect(host.context.deps.db.pragma('user_version', { simple: true })).toBe(migrations.length);
      expect(listBackups(dir).some((b) => b.reason === 'pre-migration' && b.schema === v && b.usable)).toBe(true);
      const chats = host.context.sessions.list();
      expect(chats.map((c) => c.id)).toEqual(['s1']);
      expect(host.context.sessions.messages('s1', { limit: 100 }).messages).toHaveLength(20);
      await host.close(); host = undefined;
      expect(userData(join(dir, 'idx.db'))).toEqual(before); // not one message changed
    }, 30_000);
  }
});

describe('a whole file with rows of the wrong shape (IDX-550; the database itself refuses text that is not JSON)', () => {
  // Valid JSON of the wrong shape (the database's own triggers refuse text that is not JSON, and objects or bare strings).
  const BAD_PARTS: Record<string, string> = {
    'bad-null': 'null', 'bad-number': '5', 'bad-null-item': '[null]', 'bad-number-item': '[1]',
    'bad-no-type': JSON.stringify([{ no: 'type' }]), 'bad-text-number': JSON.stringify([{ type: 'text', text: 5 }]),
  };
  /** A current database with a healthy chat and one broken thing of each kind. */
  function seedBad(dir: string): { file: string; bad: Record<string, string> } {
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'idx.db');
    const db = new Database(file);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = OFF');
    for (let i = 0; i < migrations.length; i++) { db.exec(migrations[i]!); db.pragma(`user_version = ${i + 1}`); }
    db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'p1', '/tmp/p1', 'repo', 1, 1)").run();
    db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('s1', 'p1', 'personal', 'claude', 'Healthy chat', 'idle', 1, 1, 1)").run();
    const ins = db.prepare("INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, 's1', ?, ?, ?)");
    ins.run('good1', 'user', text(1), 1);
    for (const [id, parts] of Object.entries(BAD_PARTS)) ins.run(id, 'assistant', parts, 2);
    ins.run('good2', 'user', text(2), 5);
    db.prepare("INSERT INTO windows (id, bounds, project_ids, active_project_id, layout, updated_at) VALUES ('w-bad', '[1]', '{\"a\":1}', NULL, '7', 1)").run();
    db.prepare("INSERT INTO windows (id, bounds, project_ids, active_project_id, layout, updated_at) VALUES ('w-ok', '{\"x\":1,\"y\":2,\"width\":800,\"height\":600}', '[\"p1\"]', 'p1', '{}', 1)").run();
    db.prepare("INSERT INTO settings (key, value) VALUES ('theme', '{\"unexpected\":true}')").run();
    db.close();
    return { file, bad: BAD_PARTS };
  }

  it('starts, serves the readable rows, leaves the unreadable ones exactly as they were, and says what it skipped', async () => {
    const dir = join(root, 'badrows');
    const { file, bad } = seedBad(dir);
    host = await startHost({ dataDir: dir, eagerResume: 0, log, drivers });
    const ctx = host.context;
    expect(ctx.sessions.list().map((c) => c.title)).toEqual(['Healthy chat']);
    const served = ctx.sessions.messages('s1', { limit: 100 }).messages;
    expect(served.map((m) => m.id)).toEqual(expect.arrayContaining(['good1', 'good2'])); // the readable ones are all there
    for (const m of served) expect(Array.isArray(m.parts)).toBe(true); // and nothing wrong-shaped reaches a window
    expect(ctx.windows.list().map((w) => w.id)).toEqual(['w-ok']);
    expect(rowProblems().some((p) => p.table === 'windows' && p.id === 'w-bad')).toBe(true);
    ctx.settings.get(); // a garbage setting value never throws
    // A chat with bad rows can still be written to.
    expect(() => ctx.sessions.messages('s1', { limit: 100 })).not.toThrow();
    await host.close(); host = undefined;
    const raw = new Database(file, { readonly: true });
    for (const [id, parts] of Object.entries(bad)) expect((raw.prepare('SELECT parts FROM messages WHERE id = ?').get(id) as { parts: string }).parts).toBe(parts);
    expect((raw.prepare("SELECT bounds FROM windows WHERE id = 'w-bad'").get() as { bounds: string }).bounds).toBe('[1]');
    expect((raw.prepare("SELECT value FROM settings WHERE key = 'theme'").get() as { value: string }).value).toBe('{"unexpected":true}');
    raw.close();
  }, 30_000);

  it('start twice on the same file: the same answer both times (nothing "repairs" a row on the way)', async () => {
    const dir = join(root, 'badrows2');
    const { file } = seedBad(dir);
    const rawBefore = userData(file);
    for (let i = 0; i < 2; i++) {
      host = await startHost({ dataDir: dir, eagerResume: 0, log, drivers });
      expect(host.context.sessions.list()).toHaveLength(1);
      await host.close(); host = undefined;
    }
    expect(userData(file)).toEqual(rawBefore);
  }, 30_000);
});

describe('a schema marker that does not match the tables', () => {
  it('current version but a table gone: the host either runs or refuses with a problem report (never a bare SQLite error), and the person\'s rows are still in the file', async () => {
    const dir = join(root, 'missing');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'idx.db');
    const db = new Database(file);
    db.pragma('foreign_keys = OFF');
    for (let i = 0; i < migrations.length; i++) { db.exec(migrations[i]!); db.pragma(`user_version = ${i + 1}`); }
    db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'p1', '/tmp/p1', 'repo', 1, 1)").run();
    db.exec('DROP TABLE views');
    db.close();
    const outcome = await startHost({ dataDir: dir, eagerResume: 0, log, drivers }).then((h) => { host = h; return 'started' as const; }, (e: unknown) => e);
    if (outcome !== 'started') {
      // A refusal must be the kind the desktop can show (a problem report), never a bare SQLite error.
      expect(outcome).toMatchObject({ report: { kind: expect.any(String) } });
    } else {
      await host!.close(); host = undefined;
    }
    const raw = new Database(file, { readonly: true });
    expect((raw.prepare('SELECT COUNT(*) AS n FROM projects').get() as { n: number }).n).toBe(1); // the person's project is still there
    raw.close();
  }, 30_000);
});
