import { chmodSync, copyFileSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { EAGER_RESUME_COUNT } from '@idx/protocol/config';
import { migrate, migrations, openDatabase } from '../src/db/database.js';

const mode = (f: string): number => statSync(f).mode & 0o777;

/** IDX-653 / IDX-702 / IDX-739: v28 adds sessions.last_activity_at, v31 sessions.labels and v34 messages.delivered; tests of older steps compare every row they had, without the column added later. */
const withoutLater = <T,>(rows: T): T => JSON.parse(JSON.stringify(rows, (k, v) => (k === 'last_activity_at' || k === 'labels' || k === 'delivered' || k === 'smart' ? undefined : v))) as T;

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

  it('v25 (IDX-496) adds the usage ledger, backfills past turns, and every older row survives', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    for (let v = 0; v < 24; v++) { db.exec(migrations[v]!); db.pragma(`user_version = ${v + 1}`); }
    db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p', 'p', '/p', 'repo', 1, 1)").run();
    const chat = (id: string, kind: string): void => { db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES (?, 'p', 'personal', ?, 'T', 'idle', 1, 1, 1)").run(id, kind); };
    chat('c', 'claude'); chat('sh', 'shell');
    const ts = new Date(2026, 9, 20, 15).getTime();
    const msg = (id: string, session: string, parts: unknown): void => { db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(id, session, 'system', typeof parts === 'string' ? parts : JSON.stringify(parts), ts); };
    msg('m1', 'c', [{ type: 'worked', durationMs: 1, toolCount: 1 }, { type: 'usage', inputTokens: 1000, outputTokens: 50, durationMs: 900, costUsd: 0.02, totalCostUsd: 0.02, totalTokens: 1050, model: 'opus', requestedModel: 'default', profileId: 'personal', fastMode: true, effort: 'high', calls: 3 }]);
    msg('m2', 'c', [{ type: 'usage', inputTokens: 10, outputTokens: 2, durationMs: 5, costUsd: 0, totalCostUsd: 0, totalTokens: 12 }]); // unreported cost
    msg('m3', 'c', [{ type: 'text', text: 'no usage here' }]);
    msg('m4', 'c', 'this is not json'); // a damaged row must not break the migration
    msg('m5', 'sh', [{ type: 'usage', inputTokens: 1, outputTokens: 1, durationMs: 1, costUsd: 0, totalCostUsd: 0, totalTokens: 2 }]); // a terminal shell is not a CLI
    const before = { sessions: db.prepare('SELECT * FROM sessions ORDER BY id').all(), messages: db.prepare('SELECT * FROM messages ORDER BY id').all(), profiles: db.prepare('SELECT * FROM profiles ORDER BY id').all() };
    expect(migrate(db)).toBe(migrations.length);
    expect(db.pragma('user_version', { simple: true })).toBe(migrations.length);
    // v27 (IDX-655) adds one nullable column to sessions; every older value is unchanged. v28 (IDX-653) adds last_activity_at (stripped).
    expect(withoutLater({ sessions: db.prepare('SELECT * FROM sessions ORDER BY id').all(), messages: db.prepare('SELECT * FROM messages ORDER BY id').all(), profiles: db.prepare('SELECT * FROM profiles ORDER BY id').all() }))
      .toEqual({ ...before, sessions: (before.sessions as object[]).map((r) => ({ ...r, origin_project_name: null })) });
    const rows = db.prepare('SELECT * FROM usage_events ORDER BY id').all() as Array<Record<string, unknown>>;
    expect(rows.map((r) => r['id'])).toEqual(['turn:m1', 'turn:m2']);
    expect(rows[0]).toMatchObject({ kind: 'turn', cli: 'claude', origin: 'chat', model: 'opus', requested_model: 'default', account_id: 'personal', in_total: 1000, out: 50, calls: 3, cost_usd: 0.02, cost_source: 'cli', fast: 1, effort: 'high', duration_ms: 900, session_id: 'c', project_id: 'p', day: '2026-10-20', cache_read: null, pool: null });
    expect(rows[1]).toMatchObject({ cost_usd: null, cost_source: 'none', fast: null });
    expect(db.prepare('SELECT turns, in_total, unpriced_turns FROM usage_daily ORDER BY in_total DESC').all()).toEqual([{ turns: 1, in_total: 1000, unpriced_turns: 0 }, { turns: 1, in_total: 10, unpriced_turns: 1 }]);
    // No foreign key: deleting the chat keeps its usage.
    db.pragma('foreign_keys = ON');
    db.prepare("DELETE FROM sessions WHERE id = 'c'").run();
    expect(db.prepare('SELECT count(*) AS n FROM usage_events').get()).toEqual({ n: 2 });
    expect(db.pragma('foreign_key_check')).toEqual([]);
    db.close();
  });

  it('v26 (IDX-412) adds safety_prefs on a COPY of a v25 database: every table keeps its rows, the original is untouched', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-db-v26-'));
    try {
      const original = join(dir, 'idx.db');
      const seed = new Database(original);
      seed.pragma('journal_mode = DELETE');
      for (let v = 0; v < 25; v++) { seed.exec(migrations[v]!); seed.pragma(`user_version = ${v + 1}`); }
      seed.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p', 'p', '/p', 'repo', 1, 1)").run();
      seed.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('c', 'p', 'personal', 'claude', 'T', 'idle', 1, 1, 1)").run();
      seed.prepare("INSERT INTO settings (key, value) VALUES ('usageTracking', 'true')").run();
      seed.close();
      const copy = join(dir, 'copy.db');
      copyFileSync(original, copy);
      const tables = (d: Database.Database): string[] => (d.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>).map((r) => r.name);
      const rowsOf = (d: Database.Database, names: string[]): Record<string, unknown[]> => Object.fromEntries(names.map((n) => [n, d.prepare(`SELECT * FROM "${n}"`).all()]));
      const db = new Database(copy);
      const oldTables = tables(db);
      const before = rowsOf(db, oldTables);
      expect(db.pragma('user_version', { simple: true })).toBe(25);
      expect(migrate(db)).toBe(migrations.length);
      expect(db.pragma('user_version', { simple: true })).toBe(migrations.length);
      // v29 (IDX-698) adds chat_snoozes and v30 (IDX-700) the search tables (chat_fts and its shadow tables, chat_fts_map, search_state; tested in chat-search-index.test.ts).
      expect(tables(db).filter((t) => !/^chat_fts|^search_state$/.test(t))).toEqual([...oldTables, 'safety_prefs', 'chat_snoozes', 'project_cards', 'time_spans', 'time_state', 'job_history', 'release_events', 'found_folders', 'found_ignores', 'context_entries', 'chat_forks', 'usage_samples', 'compare_runs', 'compare_lanes', 'lessons', 'orch_children', 'frecency', 'page_annotations', 'background_jobs', 'context_snapshots', 'chat_copies', 'project_setup', 'worktree_setup_ran', 'review_marks', 'review_comments', 'review_notes', 'ship_state', 'mcp_audit', 'memory_items', 'limit_resumes', 'agent_updates', 'chat_outputs', 'work_schedules', 'work_schedule_runs', 'acp_agents', 'mac_files', 'mac_days', 'work_items', 'work_item_chats', 'work_updates', 'master_chats', 'cost_repair', 'cost_repair_events', 'orch_child_items', 'usage_messages', 'usage_file_cursor', 'usage_archive', 'usage_resets', 'asks', 'decision_notes', 'master_fresh', 'usage_rollup_chat', 'usage_rollup_day', 'usage_rollup_state', 'incidents', 'sent_ids'].sort()); // v73 sent ids (ticket 1874); v72 incident record (IDX-1846); v69 lasting usage record (IDX-1595); v66 orch_child_items (IDX-1587); v65 master chat link (IDX-1587); v64 work list (IDX-1587); v63 whole-Mac activity; v46 context_snapshots; v48 chat copies; v54 review, v55 ship state, v57 agent audit + memory, v58 limit resumes, v59 agent updates, v60 chat outputs, v61 schedules, v62 added agents
      // v27 (IDX-655) adds nullable deleted_at / origin_project_name; every older value is unchanged. v28 (IDX-653) adds last_activity_at (stripped).
      expect(withoutLater(rowsOf(db, oldTables))).toEqual({ ...before,
        projects: (before['projects'] as object[]).map((r) => ({ ...r, deleted_at: null })),
        sessions: (before['sessions'] as object[]).map((r) => ({ ...r, origin_project_name: null })) });
      expect(db.prepare('SELECT count(*) AS n FROM safety_prefs').get()).toEqual({ n: 0 });
      expect(db.pragma('foreign_key_list(safety_prefs)')).toEqual([]);
      expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
      // the table refuses a kind it does not know and a second row for the same fact
      expect(() => db.prepare("INSERT INTO safety_prefs (kind, subject, value, updated_at) VALUES ('nope', '', 'x', 1)").run()).toThrow();
      db.prepare("INSERT INTO safety_prefs (kind, subject, value, updated_at) VALUES ('trust', 'p', 'careful', 1)").run();
      expect(() => db.prepare("INSERT INTO safety_prefs (kind, subject, value, updated_at) VALUES ('trust', 'p', 'full', 2)").run()).toThrow();
      db.close();
      const untouched = new Database(original, { readonly: true });
      expect(untouched.pragma('user_version', { simple: true })).toBe(25);
      expect(tables(untouched)).toEqual(oldTables);
      untouched.close();
    } finally { rmSync(dir, { recursive: true, force: true }); }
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

  it('closes the handle when opening a file whose schema is newer than this build', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-db-newer-'));
    const file = join(dir, 'idx.db');
    try {
      const seeded = openDatabase(file);
      seeded.pragma(`user_version = ${migrations.length + 1}`);
      seeded.close();
      const probe = new Database(':memory:');
      const proto = Object.getPrototypeOf(probe) as { close: (this: Database.Database) => void };
      probe.close();
      const closed: Database.Database[] = [];
      const orig = proto.close;
      proto.close = function (this: Database.Database) { closed.push(this); return orig.call(this); };
      try {
        expect(() => openDatabase(file)).toThrow(/newer than this build/);
        expect(closed.length).toBeGreaterThan(0);
      } finally { proto.close = orig; }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('v28 (IDX-653) adds last_activity_at, backfilled from the newest user / assistant message with text, else the creation time', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    for (let i = 0; i < 27; i++) db.exec(migrations[i]!);
    db.pragma('user_version = 27');
    db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p', 'p', '/p', 'repo', 1, 1)").run();
    const chat = db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES (?, 'p', 'personal', 'claude', 'T', 'idle', ?, 9000, 9000)");
    chat.run('said', 100); chat.run('tools', 200); chat.run('empty', 300);
    const msg = db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)');
    msg.run('m1', 'said', 'user', JSON.stringify([{ type: 'text', text: 'hi' }]), 500);
    msg.run('m2', 'said', 'assistant', JSON.stringify([{ type: 'text', text: 'hello' }]), 700);
    msg.run('m3', 'said', 'system', JSON.stringify([{ type: 'text', text: 'note' }]), 900);
    msg.run('m4', 'tools', 'assistant', JSON.stringify([{ type: 'tool_use', id: 't', name: 'Bash', input: {} }]), 800);
    expect(migrate(db)).toBe(migrations.length);
    const at = Object.fromEntries((db.prepare('SELECT id, last_activity_at FROM sessions').all() as Array<{ id: string; last_activity_at: number }>).map((r) => [r.id, r.last_activity_at]));
    expect(at).toEqual({ said: 700, tools: 200, empty: 300 });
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
      // IDX-1030: a column is real at the version that adds it. Checking only the final schema hides a migration that forgets it when a later one adds the same name.
      const cols = (t: string): string[] => (db.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string }>).map((c) => c.name);
      for (const match of migrations[v]!.matchAll(/ALTER\s+TABLE\s+(\w+)\s+ADD\s+COLUMN\s+(\w+)/gi)) {
        expect(cols(match[1]!), `v${v + 1} ${match[1]}.${match[2]}`).toContain(match[2]);
      }
    }
    expect(migrate(db)).toBe(migrations.length);
    const cols = (t: string): string[] => (db.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string }>).map((c) => c.name);
    // IDX-62 (v7), IDX-63 (v8), IDX-68 accounts (v9), IDX-65 browser views (v10), IDX-76 preview (v11), IDX-77 handoff (v12)
    // IDX-110 quick (v13), IDX-174 archive reason (v14) and IDX-180 title source (v15) land, in that order.
    expect(migrations.length).toBe(75); // v75 index on a chat's messages by role (IDX-1900); v73 one record per message (ticket 1874); v72 incident record (IDX-1846); v71 usage rollup (IDX-1622); v70 coordinator memory (IDX-1591, IDX-1608); v69 lasting usage record (IDX-1595); v68 coordinator name (IDX-1587 rename); v67 cost repair (IDX-1519); v66 work item thread name, worker item link, review update kind (IDX-1587); v65 master chat link (IDX-1587); v64 work list (IDX-1587); v63 whole-Mac activity; v62 added agents; v61 schedules; v60 chat outputs; v59 agent updates; v58 limit resumes; v57 agent audit + memory items; v56 codex kind; v55 ship state; v54 review marks, comments and notes; v53 smart titles; v52 dsh kind; v51 OpenCode kind; v50 Kimi kind; v49 job process group; v48 chat copies
    expect(cols('time_spans')).toEqual(expect.arrayContaining(['kind', 'start_ts', 'end_ts', 'hb_ts', 'basis', 'cause', 'end_cause', 'closed_by_restart'])); // IDX-732 (v33)
    expect(cols('job_history')).toEqual(expect.arrayContaining(['kind', 'start_ts', 'end_ts', 'outcome', 'stuck', 'closed_by_restart'])); // IDX-732 P5 (v34)
    expect(cols('messages')).toContain('delivered'); // IDX-739 (v35)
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
