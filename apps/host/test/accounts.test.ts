import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { ACCOUNTS, ACCOUNT_KINDS, ACCOUNT_KIND_INFO, CLAUDE_CLI, type AccountKindId } from '@idx/protocol/config';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { buildAccountEnv } from '../src/accounts/account-env.js';
import { AccountService, childEnv, type EnvRun } from '../src/accounts/account-service.js';
import { accountLoginLine, withAccountEnv } from '../src/terminal/launch-plan.js';
import { migrations } from '../src/db/migrations.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

const ROOT = '/data/IDX';
const env = (kind: AccountKindId, config = {}, extraEnv = {}) => buildAccountEnv({ id: 'a1', kind, config, dataRoot: ROOT, extraEnv });
const CLAUDE_CREDS = ['CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'];

describe('buildAccountEnv: the exact env change per account type', () => {
  it('the defaults change nothing (zero setup: plain `claude` / `gemini` with the host env)', () => {
    expect(env('claude-default')).toEqual({ env: {}, unset: [] });
    expect(env('gemini-default')).toEqual({ env: {}, unset: [] });
    // The user's extra variables still apply, as before IDX-68.
    expect(env('claude-default', {}, { API_KEY_21ST: 'x' })).toEqual({ env: { API_KEY_21ST: 'x' }, unset: [] });
  });

  it('Claude subscription: its own CLAUDE_CONFIG_DIR under IDX data; strips every credential that outranks /login', () => {
    const r = env('claude-subscription');
    expect(r.env).toEqual({ CLAUDE_CONFIG_DIR: `${ROOT}/accounts/a1/claude` });
    for (const k of [...CLAUDE_CREDS, 'CLAUDE_SECURESTORAGE_CONFIG_DIR', 'ANTHROPIC_PROFILE', 'AWS_PROFILE', 'CLOUD_ML_REGION']) expect(r.unset).toContain(k);
    expect(r.unset).not.toContain('CLAUDE_CONFIG_DIR'); // set, not removed
  });

  it('Claude subscription (advanced): an existing config dir and/or a secure-storage (Keychain) slot', () => {
    expect(env('claude-subscription', { configDir: '/Users/me/.claude-work' }).env).toEqual({ CLAUDE_CONFIG_DIR: '/Users/me/.claude-work' });
    const slot = env('claude-subscription', { configDir: '/Users/me/.claude', secureStorageDir: '/Users/me/.claude-o4v' });
    expect(slot.env).toEqual({ CLAUDE_CONFIG_DIR: '/Users/me/.claude', CLAUDE_SECURESTORAGE_CONFIG_DIR: '/Users/me/.claude-o4v' });
    expect(slot.unset).not.toContain('CLAUDE_SECURESTORAGE_CONFIG_DIR');
  });

  it('Claude API key: ANTHROPIC_API_KEY only; a bearer token / cloud flag / OAuth token that would outrank or shadow it goes', () => {
    const r = env('claude-api-key', { apiKey: 'sk-ant-1' });
    expect(r.env).toEqual({ ANTHROPIC_API_KEY: 'sk-ant-1' });
    expect(r.unset).toEqual(expect.arrayContaining(['CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN']));
    expect(r.unset).not.toContain('ANTHROPIC_API_KEY');
  });

  it('Claude via Bedrock: CLAUDE_CODE_USE_BEDROCK=1 + one AWS credential source + region + model pins', () => {
    const p = env('claude-bedrock', { awsProfile: 'work', region: 'us-east-1', model: 'm-main', haikuModel: 'm-small' });
    expect(p.env).toEqual({ CLAUDE_CODE_USE_BEDROCK: '1', AWS_PROFILE: 'work', AWS_REGION: 'us-east-1', ANTHROPIC_MODEL: 'm-main', ANTHROPIC_DEFAULT_HAIKU_MODEL: 'm-small' });
    // Env access keys outrank a profile in the AWS chain, and an API key outranks Bedrock: both go.
    expect(p.unset).toEqual(expect.arrayContaining(['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_BEARER_TOKEN_BEDROCK', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_USE_VERTEX']));
    expect(env('claude-bedrock', { awsAccessKeyId: 'AKIA1', awsSecretAccessKey: 's', awsSessionToken: 't' }).env)
      .toEqual({ CLAUDE_CODE_USE_BEDROCK: '1', AWS_ACCESS_KEY_ID: 'AKIA1', AWS_SECRET_ACCESS_KEY: 's', AWS_SESSION_TOKEN: 't' });
    const bearer = env('claude-bedrock', { awsBearerToken: 'bt', awsProfile: 'ignored' });
    expect(bearer.env).toEqual({ CLAUDE_CODE_USE_BEDROCK: '1', AWS_BEARER_TOKEN_BEDROCK: 'bt' });
    expect(bearer.unset).toContain('AWS_PROFILE');
  });

  it('Claude via Vertex: CLAUDE_CODE_USE_VERTEX=1, CLOUD_ML_REGION, ANTHROPIC_VERTEX_PROJECT_ID (gcloud ADC)', () => {
    const r = env('claude-vertex', { gcpProject: 'proj-1', region: 'global', gcpCredentialsFile: '/k.json' });
    expect(r.env).toEqual({ CLAUDE_CODE_USE_VERTEX: '1', CLOUD_ML_REGION: 'global', ANTHROPIC_VERTEX_PROJECT_ID: 'proj-1', GOOGLE_APPLICATION_CREDENTIALS: '/k.json' });
    expect(r.unset).toEqual(expect.arrayContaining(['CLAUDE_CODE_USE_BEDROCK', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']));
  });

  it('Gemini API key / Google sign-in / Vertex', () => {
    const key = env('gemini-api-key', { apiKey: 'AIza1' });
    // Its own Gemini home: ACP reads the auth type from that home's settings file, not from env (CLI 0.63.0 source).
    expect(key.env).toEqual({ GEMINI_CLI_HOME: `${ROOT}/accounts/a1/gemini-home`, GEMINI_API_KEY: 'AIza1', GEMINI_DEFAULT_AUTH_TYPE: 'gemini-api-key' });
    expect(key.unset).toEqual(expect.arrayContaining(['GOOGLE_GENAI_USE_VERTEXAI', 'GOOGLE_API_KEY', 'GOOGLE_GEMINI_BASE_URL', 'GOOGLE_GENAI_USE_GCA']));
    const google = env('gemini-google', { gcpProject: 'ca-proj' });
    expect(google.env).toEqual({
      GEMINI_CLI_HOME: `${ROOT}/accounts/a1/gemini-home`, GEMINI_FORCE_FILE_STORAGE: 'true', GEMINI_DEFAULT_AUTH_TYPE: 'oauth-personal', GOOGLE_CLOUD_PROJECT: 'ca-proj',
    });
    expect(google.unset).toEqual(expect.arrayContaining(['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GENAI_USE_VERTEXAI']));
    expect(env('gemini-vertex', { gcpProject: 'p', region: 'us-central1' }).env)
      .toEqual({ GEMINI_CLI_HOME: `${ROOT}/accounts/a1/gemini-home`, GOOGLE_GENAI_USE_VERTEXAI: 'true', GEMINI_DEFAULT_AUTH_TYPE: 'vertex-ai', GOOGLE_CLOUD_PROJECT: 'p', GOOGLE_CLOUD_LOCATION: 'us-central1' });
  });

  it('childEnv: host env minus the unset list, plus the account vars (precedence end to end)', () => {
    const host = { PATH: '/bin', ANTHROPIC_API_KEY: 'shell-key', CLAUDE_CODE_USE_BEDROCK: '1', HOME: '/h' };
    expect(childEnv(host, env('claude-subscription'))).toEqual({ PATH: '/bin', HOME: '/h', CLAUDE_CONFIG_DIR: `${ROOT}/accounts/a1/claude` });
    expect(childEnv(host, env('claude-default'))).toEqual(host); // zero setup: untouched
  });

  it('metered = API key, Bedrock, Vertex (both CLIs) and a custom endpoint by default; the defaults and sign-ins are not', () => {
    expect(ACCOUNT_KINDS.filter((k) => ACCOUNT_KIND_INFO[k].metered).sort())
      .toEqual(['claude-api-key', 'claude-bedrock', 'claude-custom', 'claude-vertex', 'gemini-api-key', 'gemini-vertex']);
  });

  it('the sign-in line runs the CLI itself under env(1): unset first, only non-secret assignments', () => {
    expect(accountLoginLine({ file: '/bin/claude', args: CLAUDE_CLI.loginArgs, assign: { CLAUDE_CONFIG_DIR: '/d' }, unset: ['ANTHROPIC_API_KEY'] }))
      .toBe("exec command '/usr/bin/env' '-u' 'ANTHROPIC_API_KEY' 'CLAUDE_CONFIG_DIR=/d' '/bin/claude' 'auth' 'login'");
  });
});

let t: TestEnv;
afterEach(() => { try { t?.cleanup(); } catch { /* closed */ } });

describe('ProfileService accounts', () => {
  it('create seals secret fields (masked on the wire), resolveLaunch decrypts them, update/clear, delete moves chats to the default', async () => {
    t = makeTestEnv();
    const profiles = new ProfileService(t.deps, unlockedSecrets(t.deps));
    const a = await profiles.create('claude-api-key', 'Work key', { apiKey: 'sk-ant-secret-0099' });
    expect(a).toMatchObject({ kind: 'claude-api-key', provider: 'claude', metered: true, config: { apiKey: '••••99' } });
    expect(JSON.stringify(profiles.list())).not.toContain('sk-ant-secret');
    const raw = (t.deps.db.prepare('SELECT config FROM profiles WHERE id = ?').get(a.id) as { config: string }).config;
    expect(raw).not.toContain('sk-ant-secret');
    expect(await profiles.resolveLaunch(a.id)).toMatchObject({ env: { ANTHROPIC_API_KEY: 'sk-ant-secret-0099' } });
    await profiles.update(a.id, { label: 'Renamed', config: { apiKey: null } });
    await expect(profiles.resolveLaunch(a.id)).rejects.toMatchObject({ code: RpcErrorCode.Conflict, message: expect.stringContaining('Needs an API key') });
    expect(t.deps.db.prepare('SELECT COUNT(*) AS n FROM secrets').get()).toEqual({ n: 0 }); // the old sealed value went
    await expect(profiles.create('claude-default', 'x')).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    expect(() => profiles.delete('personal')).toThrow(expect.objectContaining({ code: RpcErrorCode.Conflict }));
    profiles.delete(a.id);
    expect(profiles.list().map((p) => p.id).sort()).toEqual(['antigravity', 'codex', 'cursor', 'dsh', 'gemini', 'grok', 'kimi', 'opencode', 'personal']);
  });

  it('an IDX-made folder is 0700 and shares the user\'s Claude chat history; an existing folder is left alone', async () => {
    t = makeTestEnv();
    const home = join(t.root, 'home');
    mkdirSync(join(home, '.claude', 'projects'), { recursive: true });
    mkdirSync(join(home, '.gemini', 'tmp'), { recursive: true });
    let accounts: AccountService | null = null;
    const profiles = new ProfileService(t.deps, unlockedSecrets(t.deps), { prepareFolder: (a) => accounts!.prepareFolder(a) });
    accounts = new AccountService({ profiles, now: t.deps.now, claudePath: async () => '/x', geminiPath: async () => '/x', home, env: {} });
    const sub = await profiles.create('claude-subscription', 'Work');
    expect(sub.folder).toBe(join(t.root, 'accounts', sub.id, 'claude'));
    expect(statSync(sub.folder!).mode & 0o777).toBe(0o700);
    expect(readlinkSync(join(sub.folder!, 'projects'))).toBe(join(home, '.claude', 'projects'));
    const g = await profiles.create('gemini-google', 'School');
    expect(readlinkSync(join(g.folder!, '.gemini', 'tmp'))).toBe(join(home, '.gemini', 'tmp'));
    mkdirSync(join(home, '.claude-alt'), { recursive: true }); // ticket 281: an existing folder has to exist
    const existing = await profiles.create('claude-subscription', 'Mine', { configDir: join(home, '.claude-alt') });
    expect(existing.folder).toBe(join(home, '.claude-alt'));
    expect(readdirSync(join(home, '.claude-alt'))).toEqual([]); // nothing created or linked in it by IDX
  });

  it('v9 migration: a Gemini profile\'s saved key becomes a metered account; chats keep it and their projects keep a confirm', () => {
    const db = new Database(':memory:');
    for (let v = 0; v < 8; v++) db.exec(migrations[v]!);
    db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'p', '/p', 'repo', 1, 1)").run();
    db.prepare("UPDATE profiles SET env = ? WHERE id = 'gemini'").run(JSON.stringify({ GEMINI_API_KEY: { kind: 'secret', ref: 'r1' }, OTHER: 'x' }));
    db.prepare("INSERT INTO profiles (id, label, provider, env) VALUES ('g2', 'G2', 'gemini', ?)").run(JSON.stringify({ GEMINI_API_KEY: 'plain' }));
    db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at)
      VALUES ('s1', 'p1', 'gemini', 'gemini', 't', 'idle', 1, 1, 1)`).run();
    db.exec(migrations[8]!);
    const rows = db.prepare('SELECT id, kind, env, config FROM profiles ORDER BY id').all();
    expect(rows).toEqual([
      { id: 'g2', kind: 'gemini-api-key', env: '{}', config: '{"apiKey":"plain"}' },
      { id: 'gemini', kind: 'gemini-default', env: '{"OTHER":"x"}', config: '{}' },
      { id: 'gemini-key', kind: 'gemini-api-key', env: '{}', config: '{"apiKey":{"kind":"secret","ref":"r1"}}' },
      { id: 'personal', kind: 'claude-default', env: '{}', config: '{}' },
    ]);
    expect(db.prepare('SELECT profile_id FROM sessions').get()).toEqual({ profile_id: 'gemini-key' });
    expect(db.prepare('SELECT profile_id, project_id FROM account_consents').all()).toEqual([{ profile_id: 'gemini-key', project_id: 'p1' }]);
    db.close();
  });

  it('pre-IDX-34 plaintext in a secret config field is sealed on unlock (and reset clears sealed fields)', async () => {
    t = makeTestEnv();
    const secrets = unlockedSecrets(t.deps);
    const profiles = new ProfileService(t.deps, secrets);
    t.deps.db.prepare("INSERT INTO profiles (id, label, provider, env, kind, config) VALUES ('k', 'K', 'gemini', '{}', 'gemini-api-key', ?)").run(JSON.stringify({ apiKey: 'AIza-plain-1234' }));
    expect(profiles.hasPlaintext()).toBe(true);
    expect(profiles.encryptPlaintext()).toBe(1);
    expect((t.deps.db.prepare("SELECT config FROM profiles WHERE id = 'k'").get() as { config: string }).config).not.toContain('AIza');
    expect((await profiles.resolveLaunch('k')).env.GEMINI_API_KEY).toBe('AIza-plain-1234');
    secrets.reset();
    expect(profiles.get('k').config).toEqual({});
  });
});

let s: SessionEnv;
describe('metered accounts are never used without consent', () => {
  afterEach(async () => { await s.sessions.stopAll(); s.cleanup(); });

  it('the month-limit gate (IDX-747) refuses a NEW chat on a metered account only, with its reason; a plan account is never gated', async () => {
    let reason: string | null = 'New API-key chats are paused.';
    s = makeSessionEnv({ spendGate: () => reason });
    const bedrock = await s.profiles.create('claude-bedrock', 'AWS', { awsProfile: 'work', region: 'us-east-1' });
    await expect(s.sessions.create({ projectId: s.projectId, kind: 'claude', profileId: bedrock.id, meteredConsent: true })).rejects.toMatchObject({ code: RpcErrorCode.Conflict, message: 'New API-key chats are paused.' });
    expect(s.sessions.list()).toEqual([]);
    expect(s.made).toEqual([]);
    await expect(s.sessions.create({ projectId: s.projectId, kind: 'claude' })).resolves.toBeTruthy(); // the default plan account
    reason = null;
    await expect(s.sessions.create({ projectId: s.projectId, kind: 'claude', profileId: bedrock.id, meteredConsent: true })).resolves.toBeTruthy();
  });

  it('create refuses a metered account until the project confirms it; the confirm is per project and remembered', async () => {
    s = makeSessionEnv();
    const bedrock = await s.profiles.create('claude-bedrock', 'AWS', { awsProfile: 'work', region: 'us-east-1' });
    await expect(s.sessions.create({ projectId: s.projectId, kind: 'claude', profileId: bedrock.id })).rejects.toMatchObject({ code: RpcErrorCode.Conflict, message: ACCOUNTS.copy.meteredRequired });
    expect(s.sessions.list()).toEqual([]);
    expect(s.made).toEqual([]); // nothing spawned
    const chat = await s.sessions.create({ projectId: s.projectId, kind: 'claude', profileId: bedrock.id, meteredConsent: true });
    expect(s.lastDriver().started).toMatchObject({ profileEnv: { CLAUDE_CODE_USE_BEDROCK: '1', AWS_PROFILE: 'work', AWS_REGION: 'us-east-1' } });
    expect(s.lastDriver().started?.envUnset).toEqual(expect.arrayContaining(['ANTHROPIC_API_KEY', 'AWS_ACCESS_KEY_ID']));
    expect(chat.profileId).toBe(bedrock.id);
    await s.sessions.create({ projectId: s.projectId, kind: 'claude', profileId: bedrock.id }); // remembered for this project
    const other = s.projects.create({ path: mkdtempSync(join(tmpdir(), 'idx-other-')) });
    await expect(s.sessions.create({ projectId: other.id, kind: 'claude', profileId: bedrock.id })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    await expect(s.sessions.quickStart({ profileId: bedrock.id })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    rmSync(other.path, { recursive: true, force: true });
  });

  it('the default is never metered; a chat with no account runs on the zero-setup default with an untouched env', async () => {
    s = makeSessionEnv();
    await s.profiles.create('claude-api-key', 'Key', { apiKey: 'sk-1' });
    const chat = await s.sessions.create({ projectId: s.projectId, kind: 'claude' });
    expect(chat.profileId).toBe('personal');
    expect(s.lastDriver().started).toMatchObject({ profileEnv: {}, envUnset: [] });
  });

  it('every launch re-checks: a revoked confirm stops a resume; eager resume never wakes a metered chat', async () => {
    s = makeSessionEnv();
    const key = await s.profiles.create('claude-api-key', 'Key', { apiKey: 'sk-1' });
    const chat = await s.sessions.create({ projectId: s.projectId, kind: 'claude', profileId: key.id, meteredConsent: true });
    s.deps.db.prepare("UPDATE sessions SET provider_session_id = 'prov-1' WHERE id = ?").run(chat.id);
    expect(s.sessions.resumeOrder(8).map((x) => x.id)).not.toContain(chat.id);
    await s.sessions.stopAll();
    s.deps.db.prepare('DELETE FROM account_consents').run();
    const after = await s.sessions.resume(chat.id);
    expect(after.status).toBe('error');
    expect(after.lastError).toContain('billed per token');
  });

  it('"Continue with another account…" switches only on request, same CLI only, metered needs its confirm', async () => {
    s = makeSessionEnv();
    const sub = await s.profiles.create('claude-subscription', 'Work');
    const key = await s.profiles.create('claude-api-key', 'Key', { apiKey: 'sk-1' });
    const gem = await s.profiles.create('gemini-api-key', 'G', { apiKey: 'AIza' });
    const chat = await s.sessions.create({ projectId: s.projectId, kind: 'claude' });
    await expect(s.sessions.setAccount(chat.id, gem.id, true)).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    await expect(s.sessions.setAccount(chat.id, key.id)).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    const moved = await s.sessions.setAccount(chat.id, sub.id);
    expect(moved.profileId).toBe(sub.id);
    expect(s.lastDriver().started?.profileEnv).toEqual({ CLAUDE_CONFIG_DIR: join(s.root, 'accounts', sub.id, 'claude') });
    expect((await s.sessions.setAccount(chat.id, key.id, true)).profileId).toBe(key.id);
  });
});

describe('IDX never reads a Claude/Gemini login token', () => {
  afterEach(() => { try { t?.cleanup(); } catch { /* closed */ } });

  it('status checks run only `claude auth status --json` (with the account env) and read only Gemini settings files', async () => {
    t = makeTestEnv();
    const home = join(t.root, 'home');
    mkdirSync(join(home, '.claude'), { recursive: true });
    writeFileSync(join(home, '.claude', '.credentials.json'), '{"secret":"TOKEN"}');
    const runs: Array<{ file: string; args: readonly string[]; env: Record<string, string> }> = [];
    const run: EnvRun = async (file, args, e) => {
      runs.push({ file, args, env: e });
      return { code: 0, stdout: JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'w@example.com', subscriptionType: 'max', configDirectory: e.CLAUDE_CONFIG_DIR }), timedOut: false };
    };
    const reads: string[] = [];
    let accounts: AccountService | null = null;
    const profiles = new ProfileService(t.deps, unlockedSecrets(t.deps), { prepareFolder: (a) => accounts!.prepareFolder(a), home, env: {} });
    accounts = new AccountService({
      profiles, now: () => 5, run, home, env: { PATH: '/bin', ANTHROPIC_API_KEY: 'shell' }, claudePath: async () => '/fake/claude', geminiPath: async () => '/fake/gemini',
      readText: async (p) => { reads.push(p); throw new Error('absent'); },
    });
    const sub = await profiles.create('claude-subscription', 'Work');
    const g = await profiles.create('gemini-google', 'School');
    const bed = await profiles.create('claude-bedrock', 'AWS', { awsProfile: 'x' });
    expect(await accounts.status(sub.id)).toEqual({
      id: sub.id, checkedAt: 5, state: 'signed-in', detail: 'Claude Max · w@example.com',
      details: { plan: 'Max', email: 'w@example.com', authMethod: 'Claude subscription' },
    });
    expect(runs).toEqual([{ file: '/fake/claude', args: CLAUDE_CLI.authStatusArgs, env: { PATH: '/bin', CLAUDE_CONFIG_DIR: join(t.root, 'accounts', sub.id, 'claude'), NO_COLOR: '1' } }]);
    expect((await accounts.status(g.id)).state).toBe('not-signed-in');
    // ticket 274: plus the account email the Gemini CLI caches beside its login (never a token file).
    expect(reads).toEqual([join(t.root, 'accounts', g.id, 'gemini-home', '.gemini', 'settings.json'), join(t.root, 'accounts', g.id, 'gemini-home', '.gemini', 'google_accounts.json')]);
    expect(await accounts.status(bed.id)).toMatchObject({ state: 'configured', detail: 'Bedrock · profile x' });
    expect(runs).toHaveLength(1); // metered: config only, never a cloud call
    expect(await accounts.login(sub.id)).toEqual({ file: '/fake/claude', args: CLAUDE_CLI.loginArgs, assign: { CLAUDE_CONFIG_DIR: join(t.root, 'accounts', sub.id, 'claude') }, unset: expect.arrayContaining(['ANTHROPIC_API_KEY']), cwd: join(t.root, 'accounts', sub.id, 'claude') });
    await expect(accounts.login(bed.id)).rejects.toThrow(/no sign-in/);
  });

  it('no IDX source file names a CLI token store or reads the Keychain (guard)', () => {
    const roots = ['apps/host/src', 'apps/desktop/src', 'apps/renderer/src', 'packages/adapter-claude/src', 'packages/adapter-gemini/src', 'packages/protocol/src', 'packages/salvage'];
    const repo = join(__dirname, '..', '..', '..');
    const banned = [/\.credentials\.json/, /oauth_creds\.json/, /gemini-credentials/, /find-generic-password/, /keytar/, /CLAUDE_CODE_OAUTH_TOKEN\s*[:=]\s*['"`]/];
    const hits: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name === 'dist') continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) { walk(p); continue; }
        if (!/\.(ts|tsx)$/.test(name) || /\.test\.tsx?$/.test(name)) continue;
        // Ticket 795: Cursor's saved sign-in may be read from the Keychain only when the person presses Re-check.
        if (p.endsWith('usage-readers/cursor.ts')) continue;
        const text = readFileSync(p, 'utf8');
        for (const b of banned) if (b.test(text)) hits.push(`${p.slice(repo.length + 1)} ~ ${b}`);
      }
    };
    for (const r of roots) walk(join(repo, r));
    expect(hits).toEqual([]);
  });
});

describe('verifier round (ticket 68)', () => {
  afterEach(() => { try { t?.cleanup(); } catch { /* closed */ } });

  it('API key / cloud accounts keep the user\'s own CLAUDE_CONFIG_DIR / Keychain slot; endpoint overrides and foreign model pins go', () => {
    for (const kind of ['claude-api-key', 'claude-bedrock', 'claude-vertex'] as const) {
      const r = env(kind, { apiKey: 'k', awsProfile: 'p', gcpProject: 'g', region: 'r' });
      expect(r.unset).not.toContain('CLAUDE_CONFIG_DIR');
      expect(r.unset).not.toContain('CLAUDE_SECURESTORAGE_CONFIG_DIR');
      expect(r.unset).toEqual(expect.arrayContaining(['ANTHROPIC_BASE_URL', 'ANTHROPIC_CUSTOM_HEADERS']));
    }
    expect(env('claude-bedrock', { awsProfile: 'p' }).unset).toEqual(expect.arrayContaining(['ANTHROPIC_MODEL', 'AWS_ROLE_ARN', 'AWS_WEB_IDENTITY_TOKEN_FILE']));
    expect(env('claude-subscription').unset).toEqual(expect.arrayContaining(['CLAUDE_SECURESTORAGE_CONFIG_DIR', 'ANTHROPIC_BASE_URL']));
  });

  it('a metered credential in extra variables makes any account metered (consent needed); migration keeps old chats working', async () => {
    t = makeTestEnv();
    const profiles = new ProfileService(t.deps, unlockedSecrets(t.deps));
    expect(profiles.isMetered('personal')).toBe(false);
    await profiles.setEnv('personal', 'ANTHROPIC_API_KEY', 'sk-ant-x');
    expect(profiles.isMetered('personal')).toBe(true);
    expect(profiles.get('personal').metered).toBe(true);
    expect(() => profiles.requireConsent('personal', 'p1', false)).toThrow(expect.objectContaining({ code: RpcErrorCode.Conflict }));
    await profiles.setEnv('personal', 'API_KEY_21ST', 'x'); // an MCP key is not a model credential
    await profiles.setEnv('personal', 'ANTHROPIC_API_KEY', null);
    expect(profiles.isMetered('personal')).toBe(false);
    const db = new Database(':memory:');
    for (let v = 0; v < 8; v++) db.exec(migrations[v]!);
    db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'p', '/p', 'repo', 1, 1)").run();
    db.prepare("UPDATE profiles SET env = ? WHERE id = 'personal'").run(JSON.stringify({ CLAUDE_CODE_USE_BEDROCK: '1' }));
    db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at)
      VALUES ('s1', 'p1', 'personal', 'claude', 't', 'idle', 1, 1, 1)`).run();
    db.exec(migrations[8]!);
    expect(db.prepare("SELECT project_id FROM account_consents WHERE profile_id = 'personal'").all()).toEqual([{ project_id: 'p1' }]);
    db.close();
  });

  it('managed Gemini accounts get their own home whose settings file names the auth type (only that key; idempotent)', async () => {
    t = makeTestEnv();
    const home = join(t.root, 'home');
    mkdirSync(join(home, '.gemini', 'tmp'), { recursive: true });
    let accounts: AccountService | null = null;
    const profiles = new ProfileService(t.deps, unlockedSecrets(t.deps), { prepareFolder: (a) => accounts!.prepareFolder(a) });
    accounts = new AccountService({ profiles, now: t.deps.now, claudePath: async () => '/x', geminiPath: async () => '/x', home, env: {} });
    const settingsOf = (id: string) => JSON.parse(readFileSync(join(t.root, 'accounts', id, 'gemini-home', '.gemini', 'settings.json'), 'utf8'));
    const key = await profiles.create('gemini-api-key', 'K', { apiKey: 'AIza' });
    const vtx = await profiles.create('gemini-vertex', 'V', { gcpProject: 'p', region: 'r' });
    const ggl = await profiles.create('gemini-google', 'G');
    expect(settingsOf(key.id)).toEqual({ security: { auth: { selectedType: 'gemini-api-key' } } });
    expect(settingsOf(vtx.id)).toEqual({ security: { auth: { selectedType: 'vertex-ai' } } });
    expect(settingsOf(ggl.id)).toEqual({ security: { auth: { selectedType: 'oauth-personal' } } });
    expect(statSync(join(t.root, 'accounts', key.id, 'gemini-home', '.gemini', 'settings.json')).mode & 0o777).toBe(0o600);
    writeFileSync(join(t.root, 'accounts', ggl.id, 'gemini-home', '.gemini', 'settings.json'), JSON.stringify({ ui: { theme: 'x' }, security: { auth: { selectedType: 'oauth-personal' } } }));
    await profiles.resolveLaunch(ggl.id); // lazy prepare at launch: keeps the CLI's own keys
    expect(settingsOf(ggl.id)).toEqual({ ui: { theme: 'x' }, security: { auth: { selectedType: 'oauth-personal' } } });
    expect(readlinkSync(join(t.root, 'accounts', key.id, 'gemini-home', '.gemini', 'tmp'))).toBe(join(home, '.gemini', 'tmp'));
    // A migrated key account (no folder yet) gets one at its first launch.
    t.deps.db.prepare("INSERT INTO profiles (id, label, provider, env, kind, config) VALUES ('gemini-key', 'Gemini API key', 'gemini', '{}', 'gemini-api-key', ?)").run(JSON.stringify({ apiKey: 'AIza-m' }));
    expect((await profiles.resolveLaunch('gemini-key')).env.GEMINI_CLI_HOME).toBe(join(t.root, 'accounts', 'gemini-key', 'gemini-home'));
    expect(settingsOf('gemini-key')).toEqual({ security: { auth: { selectedType: 'gemini-api-key' } } });
  });

  it('terminal launches of an account run the CLI under env(1): rc files cannot re-add removed vars; no secret on the line', () => {
    const line = withAccountEnv("exec command '/bin/claude' '--resume' 'x'", ['ANTHROPIC_API_KEY'], { CLAUDE_CONFIG_DIR: '/d' });
    expect(line).toBe("exec command '/usr/bin/env' '-u' 'ANTHROPIC_API_KEY' 'CLAUDE_CONFIG_DIR=/d' '/bin/claude' '--resume' 'x'");
    expect(withAccountEnv("exec command '/bin/claude'", [], {})).toBe("exec command '/bin/claude'"); // default: untouched
    // IDX-1667: a Claude line (plain `command claude`) carries the account's own vars in front, so a shell rc file cannot swap the sign-in.
    expect(withAccountEnv('command claude --resume x', ['ANTHROPIC_API_KEY'], { CLAUDE_CONFIG_DIR: '/d' })).toBe("unset ANTHROPIC_API_KEY; CLAUDE_CONFIG_DIR='/d' command claude --resume x");
    expect(withAccountEnv("X_Y='1' command claude", [], { CLAUDE_CONFIG_DIR: '/d' })).toBe("CLAUDE_CONFIG_DIR='/d' X_Y='1' command claude");
    expect(withAccountEnv('command claude', [], {})).toBe('command claude'); // default account: untouched
    const login = "exec command '/usr/bin/env' '-u' 'A' '/bin/claude' 'auth' 'login'";
    expect(withAccountEnv(login, ['B'], {})).toBe(login); // already wrapped
  });
});

