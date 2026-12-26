import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LIMIT_CONTINUE } from '@idx/protocol/config-limit-continue';
import { CODEX_CLI, SMART_TITLES } from '@idx/protocol/config';
import { migrate, migrations } from '../src/db/database.js';
import { SettingsService } from '../src/settings/settings-service.js';
import { LabsService } from '../src/labs/labs-service.js';
import { PhoneStore } from '../src/phone/phone-store.js';
import { autoContinueOn } from '../src/sessions/restart-resume.js';
import { smartTitleDefault } from '../src/sessions/session-service.js';

/**
 * Ticket 1385 (release blocker B5): an install of the current stable Mac release, 0.1.86, upgrades to this build. The file is built the
 * way 0.1.86 built it: its own 56 migrations (pinned by hash in fixtures/schema-0.1.86.json, so an edit to a shipped entry fails here),
 * 0.1.86-shaped rows in every table the later migrations rebuild or point at, and settings rows exactly as 0.1.86's services wrote them
 * (host settings, a Labs switch, the phone store). Then this build's migrate and services read it. No real data folder is read.
 */
const SHIPPED = JSON.parse(readFileSync(new URL('./fixtures/schema-0.1.86.json', import.meta.url), 'utf8')) as { version: string; schema: number; sha256: string[] };
const sha = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');
type Db = Database.Database;

/** 0.1.86's own migrate: one transaction per version, foreign keys off, then on (database.ts at that tag). */
function shippedFile(): Db {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = OFF');
  for (let v = 0; v < SHIPPED.schema; v++) db.transaction(() => { db.exec(migrations[v]!); db.pragma(`user_version = ${v + 1}`); })();
  db.pragma('foreign_keys = ON');
  return db;
}

const T0 = 1_763_600_000_000; // 20 Nov 2026, when 0.1.86 shipped
const KINDS = ['claude', 'codex', 'gemini', 'grok', 'cursor', 'kimi', 'opencode', 'dsh'] as const;
const TOKEN = 'ab'.repeat(32); // a phone's device token; only its SHA-256 is stored

/** Rows a person has after a few weeks on 0.1.86: accounts of every agent, chats of every kind with their columns filled, and their children. */
function seed(db: Db): void {
  const run = (sql: string, ...a: unknown[]) => db.prepare(sql).run(...a);
  run("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at, pinned, archived, auto_named, quick) VALUES ('p1', 'harbor', '/w/harbor', 'repo', ?, ?, 1, 0, 0, 0)", T0, T0);
  run("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at, archived, archived_at, archived_reason) VALUES ('p2', 'old', '/w/old', 'sandbox', ?, ?, 1, ?, 'you')", T0, T0, T0 + 5);
  const acct = (id: string, provider: string, kind: string, extra: Record<string, unknown> = {}) => {
    const cols = ['id', 'label', 'provider', 'kind', 'env', 'model', 'config', ...Object.keys(extra)];
    run(`INSERT OR REPLACE INTO profiles (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, id, `${provider} ${id}`, provider, kind, '{"A":"1"}', 'opus', '{"secureStorageDir":"/h/.claude-work"}', ...Object.values(extra));
  };
  acct('personal', 'claude', 'claude-default');
  acct('work', 'claude', 'claude-keychain', { folder: '/h/.claude-work', folder_origin: 'found', folder_created_at: T0, last_checked_at: T0 + 1, sharing_mode: 'mine', sharing_items: '["skills"]', note: 'Work sign-in' });
  acct('codex', 'codex', 'codex-default');
  acct('gemini', 'gemini', 'gemini-default');
  acct('agy', 'gemini', 'antigravity-default');
  acct('grok', 'grok', 'grok-default');
  acct('cursor', 'cursor', 'cursor-default');
  acct('kimi', 'kimi', 'kimi-default');
  acct('opencode', 'opencode', 'opencode-default');
  acct('dsh', 'dsh', 'dsh-default');
  const chat = (id: string, kind: string, profile: string) => run(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, model, permission_mode, last_error, created_at, updated_at,
    last_event_at, pinned, archived, phone_access, transcript_mark, preview, handoff, archived_at, archived_reason, title_source, title_full, chat_options, restart_interrupt, origin_project_name, last_activity_at, labels, smart)
    VALUES (?, 'p1', ?, ?, ?, 'idle', ?, 'opus', 'ask', 'last error', ?, ?, ?, 1, 0, 1, 'm1', 'hello', '{"from":"x"}', NULL, NULL, 'smart', 'A longer title', '{"effort":"high"}', '{"at":1}', 'harbor', ?, '["docs"]', '{"t":1}')`,
  id, profile, kind, `Chat ${id}`, `prov-${id}`, T0, T0 + 1, T0 + 2, T0 + 3);
  for (const k of KINDS) chat(`s-${k}`, k, k === 'claude' ? 'personal' : k);
  chat('s-work', 'claude', 'work');
  chat('s-shell', 'shell', 'personal');
  run("UPDATE sessions SET archived = 1, archived_at = ?, archived_reason = 'tidy' WHERE id = 's-shell'", T0 + 9);
  run("INSERT INTO messages (id, session_id, role, parts, ts, checkpoint_id, parent_tool_use_id, delivered) VALUES ('m1', 's-claude', 'user', '[{\"type\":\"text\",\"text\":\"Plan the harbor docs\"}]', ?, 'c1', NULL, 1)", T0);
  run("INSERT INTO messages (id, session_id, role, parts, ts) VALUES ('m2', 's-claude', 'assistant', '[{\"type\":\"text\",\"text\":\"Here is the plan\"}]', ?)", T0 + 1);
  run("INSERT INTO messages (id, session_id, role, parts, ts) VALUES ('m3', 's-work', 'user', '[]', ?)", T0 + 2);
  run("INSERT INTO attention (session_id, project_id, kind, since) VALUES ('s-claude', 'p1', 'permission', ?)", T0);
  run("INSERT INTO outbox (id, session_id, text, images, delivery, held_by, state, reason, created_at) VALUES ('o1', 's-claude', 'next', '[]', 'queue', 'host', 'queued', NULL, ?)", T0);
  run("INSERT INTO permissions (id, session_id, tool, input, suggestions, resolved_as, ts, meta) VALUES ('perm1', 's-claude', 'Bash', '{\"command\":\"ls\"}', NULL, 'allow', ?, NULL)", T0);
  run("INSERT INTO review_comments (id, session_id, path, side, line, end_line, line_text, text, state, message_id, at) VALUES ('rc1', 's-claude', 'a.ts', 'new', 3, 3, 'x', 'fix this', 'draft', NULL, ?)", T0);
  run("INSERT INTO review_marks (session_id, path, hunk_hash, at) VALUES ('s-claude', 'a.ts', 'h1', ?)", T0);
  run("INSERT INTO review_notes (session_id, text, files_json, at) VALUES ('s-claude', 'note', '[]', ?)", T0);
  run("INSERT INTO ship_state (session_id, branch, last_sha, pr_number) VALUES ('s-claude', 'feat/x', 'abc', 7)");
  run("INSERT INTO account_consents (profile_id, project_id, created_at) VALUES ('work', 'p1', ?)", T0);
  run("INSERT INTO usage_events (id, kind, ts, day, cli, account_id, session_id, project_id, in_total, out) VALUES ('u1', 'turn', ?, '2026-11-20', 'claude', 'work', 's-work', 'p1', 10, 20)", T0);
  run("INSERT INTO chat_forks (child_id, parent_id, created_at) VALUES ('s-work', 's-claude', ?)", T0);
  run("INSERT INTO windows (id, bounds, project_ids, active_project_id, layout, updated_at) VALUES ('w1', '{}', '[\"p1\"]', 'p1', '{}', ?)", T0);
}

/** Settings rows exactly as 0.1.86 wrote them: SettingsService.set (JSON per key), LabsService.set (`lab:<id>` {state, projects, cap}), PhoneStore. */
function seedSettings(db: Db, explicitOff: boolean): void {
  const put = (key: string, value: unknown) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(key, JSON.stringify(value));
  put('sandboxCleanupDays', 14);
  put('once:safety-import', true);
  put('phone:devices', [{ id: 'd1', name: 'iPhone', tokenHash: sha(TOKEN), pairedAt: T0, lastSeenAt: T0 + 1, lastVia: 'lan', alerts: { enabled: true, kinds: { approval: true, finished: false }, subscriptions: { webpush: { endpoint: 'https://push.example/x' } }, lastSentAt: T0 }, app: { version: '0.1.89', protocol: { current: 1, min: 1 } } }]);
  put('phone:vapid', { publicKey: 'pub', privateKey: 'priv' });
  if (!explicitOff) { put('phone:config', { enabled: true, lan: true, port: 47624 }); return; }
  put('phone:config', { enabled: false, lan: true, port: 47624 });
  put(`lab:${CODEX_CLI.labId}`, { state: 'off', projects: [], cap: null });
  put('smartTitles', 'off');
  put('autoContinueInterrupted', false);
  put('tidyEmptyChats', false);
}

const tables = (db: Db): string[] => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>).map((t) => t.name);
const columns = (db: Db, t: string) => db.prepare(`PRAGMA table_info(${t})`).all();
const rows = (db: Db, t: string) => db.prepare(`SELECT * FROM "${t}" ORDER BY 1`).all();
const keys = (db: Db, t: string) => db.prepare(`PRAGMA foreign_key_list(${t})`).all();
const snapshot = (db: Db) => Object.fromEntries(tables(db).map((t) => [t, { columns: columns(db, t), keys: keys(db, t), rows: rows(db, t) }]));
const quiet = { log: () => undefined };

describe('upgrade from the stable 0.1.86 file (schema 56) to this build', () => {
  it('the first 56 migrations are exactly the ones 0.1.86 shipped', () => {
    expect(SHIPPED.version).toBe('0.1.86');
    expect(SHIPPED.sha256).toHaveLength(56);
    expect(migrations.slice(0, SHIPPED.schema).map(sha)).toEqual(SHIPPED.sha256);
    expect(migrations.length).toBeGreaterThanOrEqual(63);
  });

  it('keeps every table, column and row of the 0.1.86 file, foreign keys hold, and the rebuilt tables still enforce them', () => {
    const db = shippedFile();
    seed(db);
    seedSettings(db, true);
    expect(db.pragma('user_version', { simple: true })).toBe(56);
    const before = snapshot(db);
    expect(Object.keys(before)).not.toContain('acp_agents');

    expect(migrate(db)).toBe(migrations.length);
    expect(db.pragma('user_version', { simple: true })).toBe(migrations.length);
    expect(db.pragma('foreign_key_check')).toEqual([]);
    const after = snapshot(db);
    for (const [t, b] of Object.entries(before)) {
      expect(after[t], `table ${t} is still there`).toBeDefined();
      // Ticket 1874 adds one column to `outbox` (the sender's id, empty on old rows); everything else there is as it was.
      const added = t === 'outbox' ? ['client_id'] : [];
      expect((after[t]!.columns as Array<{ name: string }>).filter((c) => !added.includes(c.name)), `columns of ${t}`).toEqual(b.columns);
      expect(after[t]!.keys, `foreign keys of ${t}`).toEqual(b.keys);
      expect(after[t]!.rows, `rows of ${t}`).toEqual(added.length > 0 ? (b.rows as object[]).map((r) => ({ ...r, client_id: null })) : b.rows);
    }
    expect((after.sessions!.rows as unknown[]).length).toBe(KINDS.length + 2);
    expect((db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('sessions_project', 'sessions_recent')").all() as unknown[]).length).toBe(2);
    // The rebuilt sessions table still points at projects and profiles.
    db.pragma('foreign_keys = ON');
    expect(() => db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('bad', 'p1', 'nobody', 'claude', 't', 'idle', 1, 1, 1)").run()).toThrow(/FOREIGN KEY/);
    // v62: an added agent (kind acp) is accepted now; anything else still is not.
    db.prepare("INSERT INTO profiles (id, label, provider, kind) VALUES ('acp1', 'Agent', 'acp', 'acp')").run();
    db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('s-acp', 'p1', 'acp1', 'acp', 'A', 'idle', 1, 1, 1)").run();
    expect(() => db.prepare("INSERT INTO profiles (id, label, provider) VALUES ('x', 'X', 'other')").run()).toThrow(/CHECK/);
  });

  it('every table and column added by v57–v63 exists, starts empty, and fills its defaults', () => {
    const db = shippedFile();
    seed(db);
    migrate(db);
    const added = ['acp_agents', 'agent_updates', 'chat_outputs', 'limit_resumes', 'mcp_audit', 'memory_items', 'work_schedule_runs', 'work_schedules'];
    for (const t of added) expect(rows(db, t), t).toEqual([]);
    const run = (sql: string) => db.prepare(sql).run();
    run("INSERT INTO mcp_audit (at, tool, grp, outcome) VALUES (1, 'read', 'files', 'ok')");
    expect(db.prepare('SELECT verified, ms, count, caller, target FROM mcp_audit').get()).toEqual({ verified: 0, ms: 0, count: 1, caller: null, target: null });
    run("INSERT INTO memory_items (id, scope, text, state, created_at) VALUES ('mi', 'user', 't', 'pending', 1)");
    expect(db.prepare('SELECT project_id, decided_at, expires_at FROM memory_items').get()).toEqual({ project_id: null, decided_at: null, expires_at: null });
    run("INSERT INTO limit_resumes (session_id, project_id, profile_id, kind, reset_at, text, state, source, since) VALUES ('s-claude', 'p1', 'personal', 'claude', 2, 'go on', 'waiting', 'auto', 1)");
    expect(db.prepare('SELECT tries, reason, sent_at FROM limit_resumes').get()).toEqual({ tries: 0, reason: null, sent_at: null });
    run("INSERT INTO agent_updates (ts, agent, kind) VALUES (1, 'claude', 'updated')");
    expect(db.prepare('SELECT from_version, to_version, detail FROM agent_updates').get()).toEqual({ from_version: null, to_version: null, detail: null });
    run("INSERT INTO chat_outputs (id, session_id, project_id, source_path, name, kind, bytes, copy_path, created_at) VALUES ('co', 's-claude', 'p1', '/a.md', 'a.md', 'doc', 3, '/c/a.md', 1)");
    expect(db.prepare('SELECT chat_title, excerpt, source_mtime FROM chat_outputs').get()).toEqual({ chat_title: '', excerpt: null, source_mtime: null });
    run("INSERT INTO work_schedules (id, project_id, prompt, kind, permission_mode, cadence_json, where_chat, shape, created_at, updated_at) VALUES ('ws', 'p1', 'p', 'claude', 'ask', '{}', 'new', 'one', 1, 1)");
    expect(db.prepare('SELECT allow_without_asking, skip_if_running, pause_near_limit, catch_up, paused, paused_by, next_at FROM work_schedules').get())
      .toEqual({ allow_without_asking: 0, skip_if_running: 1, pause_near_limit: 1, catch_up: 1, paused: 0, paused_by: null, next_at: null });
    run("INSERT INTO work_schedule_runs (id, schedule_id, started_at, state) VALUES ('wr', 'ws', 1, 'running')");
    expect(db.prepare('SELECT session_ids, finished_at FROM work_schedule_runs').get()).toEqual({ session_ids: '[]', finished_at: null });
    run("INSERT INTO acp_agents (id, name, command, mark, created_at) VALUES ('a1', 'Agent', 'agent', 'AG', 1)");
    expect(db.prepare('SELECT args_json, env_json, alt_command, version FROM acp_agents').get()).toEqual({ args_json: '[]', env_json: '{}', alt_command: null, version: null });
    // The rebuilt tables keep their defaults for a row written by this build.
    run("INSERT INTO profiles (id, label, provider) VALUES ('fresh', 'Fresh', 'claude')");
    expect(db.prepare("SELECT env, kind, config FROM profiles WHERE id = 'fresh'").get()).toEqual({ env: '{}', kind: 'claude-default', config: '{}' });
    run("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('s-new', 'p1', 'fresh', 'claude', 'N', 'idle', 1, 1, 1)");
    expect(db.prepare("SELECT pinned, archived, labels, smart FROM sessions WHERE id = 's-new'").get()).toEqual({ pinned: 0, archived: 0, labels: null, smart: null });
  });

  it('a 0.1.86 Mac that never touched them gets the features that are now on: Codex, smart titles, carry on after a limit and after a restart, tidy', () => {
    const db = shippedFile();
    seed(db);
    seedSettings(db, false);
    migrate(db);
    const settings = new SettingsService({ db, ...quiet }).get();
    expect(new LabsService({ db, ...quiet }).state(CODEX_CLI.labId)).toBe('on');
    expect(settings.smartTitles ?? smartTitleDefault({})).toBe(SMART_TITLES.defaultEngine);
    expect(SMART_TITLES.defaultEngine).not.toBe('off');
    expect(settings.limitContinueMode).toBeUndefined(); // 0.1.86 had no such setting: the host follows the default
    expect(LIMIT_CONTINUE.defaultMode).toBe('auto');
    expect(autoContinueOn(settings, 'p1')).toBe(true);
    expect(settings.tidyEmptyChats).toBe(true);
    expect(settings.sandboxCleanupDays).toBe(14);
    const phone = new PhoneStore(db, 47624, null, true);
    expect(phone.config()).toMatchObject({ enabled: true, lan: true, port: 47624 });
    expect(phone.config().plainHome).toBe(true); // an owner who already had home Wi-Fi on keeps plain access (IDX-1675)
    expect(phone.damaged()).toBe(false);
  });

  it('an explicit Off stored by 0.1.86 stays off: Codex, smart titles, carry on after a restart, tidy, phone access', () => {
    const db = shippedFile();
    seed(db);
    seedSettings(db, true);
    migrate(db);
    const settings = new SettingsService({ db, ...quiet }).get();
    expect(new LabsService({ db, ...quiet }).state(CODEX_CLI.labId)).toBe('off');
    expect(settings.smartTitles).toBe('off');
    expect(autoContinueOn(settings, 'p1')).toBe(false);
    expect(settings.tidyEmptyChats).toBe(false);
    const phone = new PhoneStore(db, 47624, null, true);
    expect(phone.config().enabled).toBe(false);
    expect(phone.enabledChosen()).toBe(true);
    expect(phone.damaged()).toBe(false);
  });

  it('the phone store of 0.1.86 reads as it was: the paired iPhone, its alerts and app version, its token still signs in', () => {
    const db = shippedFile();
    seed(db);
    seedSettings(db, false);
    migrate(db);
    const phone = new PhoneStore(db, 47624, null, true);
    const [d] = phone.devices();
    expect(phone.devices()).toHaveLength(1);
    expect(d).toMatchObject({ id: 'd1', name: 'iPhone', pairedAt: T0, lastSeenAt: T0 + 1, lastVia: 'lan', alerts: { enabled: true, kinds: { approval: true, finished: false } }, app: { version: '0.1.89' } });
    expect(phone.find(TOKEN)?.id).toBe('d1');
    expect(phone.credential(TOKEN)?.sealedOnly).toBe(false);
    expect(phone.find('cd'.repeat(32))).toBeNull();
    expect(db.prepare("SELECT value FROM settings WHERE key = 'phone:vapid'").get()).toEqual({ value: '{"publicKey":"pub","privateKey":"priv"}' });
  });
});
