import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AccountService } from '../src/accounts/account-service.js';
import { migrate, migrations } from '../src/db/database.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

/**
 * IDX-290 migration of existing accounts (design section 7). A real database from before the folder work (schema v17: no folder,
 * origin, sharing or note columns) is opened by this build. Nothing on disk is moved, written or linked by the migration itself.
 */
let t: TestEnv | undefined;
afterEach(() => { t?.cleanup(); t = undefined; });

const LEGACY_VERSION = 17; // the schema just before IDX-277 added the folder columns
function legacyDb(): InstanceType<typeof Database> {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = OFF');
  for (let v = 0; v < LEGACY_VERSION; v++) db.exec(migrations[v]!);
  db.pragma(`user_version = ${LEGACY_VERSION}`);
  db.pragma('foreign_keys = ON');
  return db;
}
/** Every file under a folder with a hash of its content, links as links (what a migration must leave exactly as it was). */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string): void => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n);
      const st = lstatSync(p);
      if (st.isSymbolicLink()) out[p] = 'link';
      else if (st.isDirectory()) { out[p] = 'dir'; walk(p); }
      else out[p] = createHash('sha256').update(readFileSync(p)).digest('hex');
    }
  };
  walk(dir);
  return out;
}

describe('IDX-290 an old database opens in this build', () => {
  it('records each account\'s folder and who made it, keeps their sign-in settings, links nothing, moves nothing; duplicates stay listed', async () => {
    t = makeTestEnv();
    const home = join(t.root, 'home');
    const userClaude = join(home, '.claude');
    mkdirSync(join(userClaude, 'skills', 'mine'), { recursive: true });
    writeFileSync(join(userClaude, 'skills', 'mine', 'SKILL.md'), 'skill');
    mkdirSync(join(userClaude, 'plugins'), { recursive: true });
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ mcpServers: { fine: { command: 'node' } } }));
    // Rahul-style: one account whose folder IDX made earlier (derived from the id), one he brought, with a Keychain slot setting.
    const made = join(t.root, 'accounts', 'old-made', 'claude');
    mkdirSync(join(made, 'projects'), { recursive: true });
    writeFileSync(join(made, '.credentials.json'), 'LOGIN-NEVER-TOUCHED');
    const brought = join(t.root, 'his-folder');
    mkdirSync(join(brought, 'projects'), { recursive: true });
    writeFileSync(join(brought, 'settings.json'), '{"model":"x"}');
    const db = legacyDb();
    const add = db.prepare('INSERT INTO profiles (id, label, provider, env, kind, config) VALUES (?, ?, ?, ?, ?, ?)');
    add.run('old-made', 'Work', 'claude', '{}', 'claude-subscription', '{}');
    add.run('old-brought', 'work', 'claude', '{}', 'claude-subscription', JSON.stringify({ configDir: brought, secureStorageDir: '/h/.claude-o4v' })); // a second "work" (case differs)
    add.run('old-key', 'Key', 'claude', '{}', 'claude-api-key', '{}');
    const before = { made: snapshot(made), brought: snapshot(brought), user: snapshot(userClaude) };

    migrate(db);
    expect(db.pragma('user_version', { simple: true })).toBe(migrations.length);
    const profiles = new ProfileService({ ...t.deps, db }, unlockedSecrets({ ...t.deps, db }), { home, env: {} });
    const list = profiles.list();
    const get = (id: string) => list.find((p) => p.id === id)!;

    expect(get('old-made')).toMatchObject({ folder: made, folderOrigin: 'idx-made' });
    expect(get('old-brought')).toMatchObject({ folder: brought, folderOrigin: 'adopted' });
    expect(get('old-key').folder).toBeUndefined(); // an API key account has no folder of its own
    expect(statSync(brought).isDirectory()).toBe(true);
    // The Keychain slot setting is kept, not removed.
    expect(get('old-brought').config?.secureStorageDir).toBe('/h/.claude-o4v');
    // Existing accounts are "Chat history only" until the person picks; nothing is linked, no sharing file written.
    expect(get('old-made').sharingMode).toBe('clean');
    expect(get('old-brought').sharingMode).toBeUndefined();
    // Both folders and the user's own setup are byte-for-byte what they were: the migration wrote nothing.
    expect({ made: snapshot(made), brought: snapshot(brought), user: snapshot(userClaude) }).toEqual(before);
    // The duplicate names are still there to be seen (the screen lists them with a Rename prompt); the guard only stops new ones.
    expect(list.filter((p) => p.label.toLowerCase() === 'work')).toHaveLength(2);
    await expect(profiles.create('claude-subscription', 'WORK')).rejects.toThrow(/already have an account called/);
  });

  it('launching an old account adds neither plugins nor MCP servers; one click on Share my setup only adds links where nothing exists', async () => {
    t = makeTestEnv();
    const home = join(t.root, 'home');
    const userClaude = join(home, '.claude');
    mkdirSync(join(userClaude, 'skills'), { recursive: true });
    mkdirSync(join(userClaude, 'agents'), { recursive: true });
    mkdirSync(join(userClaude, 'projects'), { recursive: true });
    mkdirSync(join(userClaude, 'plugins'), { recursive: true });
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ mcpServers: { fine: { command: 'node' } } }));
    const made = join(t.root, 'accounts', 'old-made', 'claude');
    mkdirSync(join(made, 'skills'), { recursive: true }); // the account already has its own skills folder
    writeFileSync(join(made, 'skills', 'own.md'), 'mine');
    const db = legacyDb();
    db.prepare('INSERT INTO profiles (id, label, provider, env, kind, config) VALUES (?, ?, ?, ?, ?, ?)').run('old-made', 'Work', 'claude', '{}', 'claude-subscription', '{}');
    migrate(db);
    const deps = { ...t.deps, db };
    let accounts: AccountService | null = null;
    const profiles = new ProfileService(deps, unlockedSecrets(deps), { prepareFolder: (a) => accounts!.prepareFolder(a), home, env: {} });
    accounts = new AccountService({ profiles, now: deps.now, claudePath: async () => '/c', geminiPath: async () => '/g', home, env: { PATH: '/bin' } });

    const launch = await profiles.resolveLaunch('old-made');
    expect('CLAUDE_CODE_PLUGIN_SEED_DIR' in launch.env).toBe(false);
    expect(launch.mcpConfig).toBeUndefined();
    expect(existsSync(join(made, 'idx-mcp.json'))).toBe(false);
    expect(lstatSync(join(made, 'projects')).isSymbolicLink()).toBe(true); // chat history stays shared, as before

    await profiles.setSharing('old-made', 'share');
    expect(lstatSync(join(made, 'skills')).isSymbolicLink()).toBe(false); // its own skills folder is never replaced
    expect(readFileSync(join(made, 'skills', 'own.md'), 'utf8')).toBe('mine');
    expect(lstatSync(join(made, 'agents')).isSymbolicLink()).toBe(true); // a missing item is linked
    const shared = await profiles.resolveLaunch('old-made');
    expect(shared.env.CLAUDE_CODE_PLUGIN_SEED_DIR).toBe(join(userClaude, 'plugins'));
    expect(shared.mcpConfig).toBe(join(made, 'idx-mcp.json'));
    expect((await accounts.sharing('old-made')).rows.find((r) => r.id === 'skills')?.state).toBe('own');
  });
});
