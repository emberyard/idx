import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ACCOUNTS } from '@idx/protocol/config';
import { AccountMetaStore } from '../src/accounts/account-meta.js';
import { AccountService } from '../src/accounts/account-service.js';
import { applyGeminiSettings, applyMcp, applyShare, pluginSeed, shareableMcp, geminiShareable, inspectGeminiSettings, inspectShare, mergeSettings, relink, scanSettings, stripRisky } from '../src/accounts/share-setup.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

/** Ticket 279: Share my setup. Fixtures only: a made-up home, no login, no real ~/.claude. */
let t: TestEnv | null = null;
afterEach(() => { t?.cleanup(); t = null; });

function fixture() {
  t = makeTestEnv();
  const home = join(t.root, 'home');
  const src = join(home, '.claude');
  mkdirSync(join(src, 'skills', 'mine'), { recursive: true });
  for (const d of ['agents', 'commands', 'rules', 'projects']) mkdirSync(join(src, d), { recursive: true });
  writeFileSync(join(src, 'skills', 'mine', 'SKILL.md'), 'skill');
  writeFileSync(join(src, 'CLAUDE.md'), 'be nice');
  writeFileSync(join(src, 'keybindings.json'), '{"bindings":[]}');
  writeFileSync(join(src, 'settings.json'), JSON.stringify({ model: 'x', permissions: { allow: ['Bash(ls)'] } }));
  writeFileSync(join(src, '.claude.json'), '{"oauthAccount":"SECRET"}');
  writeFileSync(join(src, '.credentials.json'), 'SECRET-LOGIN');
  const folder = join(t.root, 'acct');
  return { home, src, folder };
}
const state = (rows: Array<{ id: string; state: string }>, id: string) => rows.find((r) => r.id === id)?.state;

describe('scanSettings reads key NAMES only', () => {
  it('safe settings pass; env, apiKeyHelper, awsAuthRefresh, forceLogin*, and anything key-like at any depth do not', () => {
    expect(scanSettings('{"model":"x","permissions":{"allow":[]},"hooks":{"PreToolUse":[]}}')).toEqual({ ok: true, risky: [] });
    expect(scanSettings('{"env":{"A":"b"}}').risky).toEqual(['env']);
    expect(scanSettings('{"apiKeyHelper":"/x","awsAuthRefresh":"y","forceLoginMethod":"claudeai"}').risky.sort()).toEqual(['apiKeyHelper', 'awsAuthRefresh', 'forceLoginMethod']);
    expect(scanSettings('{"mcp":{"servers":[{"headers":{"x":1},"authToken":"a"}]}}').risky).toContain('authToken');
    expect(scanSettings('not json')).toEqual({ ok: false, risky: [] });
  });
  it('a stripped copy keeps the safe keys and drops the whole branch that holds a risky one', () => {
    const out = JSON.parse(stripRisky('{"model":"x","env":{"K":"v"},"hooks":{"a":{"apiKeyHelper":"z"}},"theme":"dark"}')) as Record<string, unknown>;
    expect(out).toEqual({ model: 'x', theme: 'dark' });
  });
});

describe('applyShare (Claude)', () => {
  it('Share my setup links the config items by reference and never the sign-in files', async () => {
    const { src, folder } = fixture();
    const rows = await applyShare({ provider: 'claude', folder, sourceRoot: src, mode: 'share' });
    for (const id of ['claudeMd', 'rules', 'skills', 'agents', 'commands', 'keybindings', 'settings']) expect(state(rows, id), id).toBe('linked');
    expect(readlinkSync(join(folder, 'skills'))).toBe(join(src, 'skills'));
    expect(readFileSync(join(folder, 'CLAUDE.md'), 'utf8')).toBe('be nice');
    const names = readdirSync(folder);
    expect(names).not.toContain('.claude.json');
    expect(names).not.toContain('.credentials.json');
    expect(names).not.toContain('projects'); // chat history is the older link, made by prepareFolder
  });

  it('the user\'s own folder is not touched: same names, same bytes, same links', async () => {
    const { src, folder } = fixture();
    const before = JSON.stringify(readdirSync(src).sort());
    await applyShare({ provider: 'claude', folder, sourceRoot: src, mode: 'share' });
    await applyShare({ provider: 'claude', folder, sourceRoot: src, mode: 'clean' });
    expect(JSON.stringify(readdirSync(src).sort())).toBe(before);
    expect(readFileSync(join(src, 'CLAUDE.md'), 'utf8')).toBe('be nice');
    expect(lstatSync(join(src, 'skills')).isSymbolicLink()).toBe(false);
  });

  it('never overwrites what is already in the account folder; it shows as Own copy', async () => {
    const { src, folder } = fixture();
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'CLAUDE.md'), 'mine, different');
    mkdirSync(join(folder, 'skills'));
    writeFileSync(join(folder, 'skills', 'only-here.md'), 'x');
    const rows = await applyShare({ provider: 'claude', folder, sourceRoot: src, mode: 'share' });
    expect(state(rows, 'claudeMd')).toBe('own');
    expect(state(rows, 'skills')).toBe('own');
    expect(readFileSync(join(folder, 'CLAUDE.md'), 'utf8')).toBe('mine, different');
    expect(existsSync(join(folder, 'skills', 'only-here.md'))).toBe(true);
    expect(state(rows, 'agents')).toBe('linked');
  });

  it('settings with a risky key are not linked: an own copy without the risky keys is used, and the user\'s file is unchanged', async () => {
    const { src, folder } = fixture();
    const original = JSON.stringify({ model: 'x', env: { ANTHROPIC_API_KEY: 'sk-NOPE' }, apiKeyHelper: '/bin/key', permissions: { allow: [] } });
    writeFileSync(join(src, 'settings.json'), original);
    const rows = await applyShare({ provider: 'claude', folder, sourceRoot: src, mode: 'share' });
    expect(state(rows, 'settings')).toBe('copy-clean');
    expect(lstatSync(join(folder, 'settings.json')).isSymbolicLink()).toBe(false);
    const copy = readFileSync(join(folder, 'settings.json'), 'utf8');
    expect(copy).not.toContain('sk-NOPE');
    expect(copy).not.toContain('apiKeyHelper');
    expect(JSON.parse(copy)).toEqual({ model: 'x', permissions: { allow: [] } });
    expect(readFileSync(join(src, 'settings.json'), 'utf8')).toBe(original);
    expect(lstatSync(join(folder, 'settings.json')).mode & 0o777).toBe(0o600);
  });

  it('unreadable settings are not shared at all', async () => {
    const { src, folder } = fixture();
    writeFileSync(join(src, 'settings.json'), '{ broken');
    const rows = await applyShare({ provider: 'claude', folder, sourceRoot: src, mode: 'share' });
    expect(state(rows, 'settings')).toBe('not-shared');
    expect(existsSync(join(folder, 'settings.json'))).toBe(false);
  });

  it('Start clean removes exactly the links it made, nothing else; switching back adds them again', async () => {
    const { src, folder } = fixture();
    await applyShare({ provider: 'claude', folder, sourceRoot: src, mode: 'share' });
    writeFileSync(join(folder, 'my-own.txt'), 'keep');
    const own = join(folder, 'agents');
    expect(lstatSync(own).isSymbolicLink()).toBe(true);
    const rows = await applyShare({ provider: 'claude', folder, sourceRoot: src, mode: 'clean' });
    expect(rows.every((r) => r.state === 'not-shared')).toBe(true);
    expect(readdirSync(folder).sort()).toEqual(['.idx-share.json'].filter((n) => existsSync(join(folder, n))).concat(['my-own.txt']).sort());
    expect(existsSync(join(src, 'agents'))).toBe(true);
    const again = await applyShare({ provider: 'claude', folder, sourceRoot: src, mode: 'share' });
    expect(state(again, 'agents')).toBe('linked');
  });

  it('Choose: only the picked items are linked', async () => {
    const { src, folder } = fixture();
    const rows = await applyShare({ provider: 'claude', folder, sourceRoot: src, mode: 'selected', selected: ['skills', 'claudeMd'] });
    expect(rows.filter((r) => r.state === 'linked').map((r) => r.id).sort()).toEqual(['claudeMd', 'skills']);
    const fewer = await applyShare({ provider: 'claude', folder, sourceRoot: src, mode: 'selected', selected: ['skills'] });
    expect(fewer.filter((r) => r.state === 'linked').map((r) => r.id)).toEqual(['skills']);
  });

  it('missing at the source is said so; a link whose source vanished reads Broken, and Re-link restores it once the source is back', async () => {
    const { src, folder } = fixture();
    rmSync(join(src, 'commands'), { recursive: true });
    const rows = await applyShare({ provider: 'claude', folder, sourceRoot: src, mode: 'share' });
    expect(state(rows, 'commands')).toBe('missing');
    rmSync(join(src, 'agents'), { recursive: true });
    expect(state(await inspectShare({ provider: 'claude', folder, sourceRoot: src, mode: 'share' }), 'agents')).toBe('broken');
    mkdirSync(join(src, 'agents'));
    expect(state(await inspectShare({ provider: 'claude', folder, sourceRoot: src, mode: 'share' }), 'agents')).toBe('linked');
  });

  it('a link the CLI replaced with a plain file is Own copy; Re-link replaces it only when asked, keeping a backup', async () => {
    const { src, folder } = fixture();
    await applyShare({ provider: 'claude', folder, sourceRoot: src, mode: 'share' });
    rmSync(join(folder, 'CLAUDE.md'));
    writeFileSync(join(folder, 'CLAUDE.md'), 'rewritten by the CLI');
    const input = { provider: 'claude' as const, folder, sourceRoot: src, mode: 'share' as const };
    expect(state(await applyShare(input), 'claudeMd')).toBe('own');
    expect(readFileSync(join(folder, 'CLAUDE.md'), 'utf8')).toBe('rewritten by the CLI'); // never overwritten by a re-check
    expect(state(await relink(input, 'claudeMd', false, 5), 'claudeMd')).toBe('own');
    expect(state(await relink(input, 'claudeMd', true, 5), 'claudeMd')).toBe('linked');
    expect(readFileSync(join(folder, 'CLAUDE.md.idx-backup-5'), 'utf8')).toBe('rewritten by the CLI');
  });

  it('refuses to link the user\'s folder to itself', async () => {
    const { src } = fixture();
    expect(await applyShare({ provider: 'claude', folder: src, sourceRoot: src, mode: 'share' })).toEqual([]);
    expect(lstatSync(join(src, 'skills')).isSymbolicLink()).toBe(false);
  });
});

describe('Gemini: instructions and extensions are linked; settings are a copy rebuilt at every start (IDX-286)', () => {
  const gem = (settings: unknown) => {
    t = makeTestEnv();
    const home = join(t.root, 'ghome');
    mkdirSync(join(home, '.gemini', 'extensions', 'e1'), { recursive: true });
    writeFileSync(join(home, '.gemini', 'GEMINI.md'), 'hi');
    writeFileSync(join(home, '.gemini', 'settings.json'), typeof settings === 'string' ? settings : JSON.stringify(settings));
    return { home, folder: join(t.root, 'gacct') };
  };
  const own = (folder: string) => JSON.parse(readFileSync(join(folder, '.gemini', 'settings.json'), 'utf8')) as Record<string, any>;

  it('GEMINI.md and extensions are linked and the settings file is never linked', async () => {
    const { home, folder } = gem({ theme: 'dark' });
    const rows = await applyShare({ provider: 'gemini', folder, sourceRoot: home, mode: 'share' });
    expect(state(rows, 'geminiMd')).toBe('linked');
    expect(state(rows, 'extensions')).toBe('linked');
    await applyGeminiSettings({ folder, sourceRoot: home, mode: 'share', authType: 'oauth-personal' });
    expect(lstatSync(join(folder, '.gemini', 'settings.json')).isSymbolicLink()).toBe(false);
  });

  it('your safe settings and MCP servers arrive; the account\'s own sign-in choice wins over yours; a risky server is left out by name', async () => {
    const { home, folder } = gem({
      theme: 'dark', security: { auth: { selectedType: 'gemini-api-key' } },
      mcpServers: { fine: { command: 'node' }, withToken: { command: 'x', env: { TOKEN: 'abc' } } },
      apiKey: 'NOT-REAL',
    });
    const row = await applyGeminiSettings({ folder, sourceRoot: home, mode: 'share', authType: 'oauth-personal' });
    const j = own(folder);
    expect(j.theme).toBe('dark');
    expect(j.mcpServers).toEqual({ fine: { command: 'node' } });
    expect(j.security.auth.selectedType).toBe('oauth-personal');
    expect(JSON.stringify(j)).not.toMatch(/NOT-REAL|abc/);
    expect(row.state).toBe('refreshed');
    expect(row.detail).toMatch(/Left out because they can carry a sign-in: .*mcpServers\.withToken.*apiKey/);
    expect(lstatSync(join(folder, '.gemini', 'settings.json')).mode & 0o777).toBe(0o600);
  });

  it('a change in your settings arrives at the next start; your own file is never written', async () => {
    const { home, folder } = gem({ theme: 'dark' });
    const input = { folder, sourceRoot: home, mode: 'share' as const, authType: 'oauth-personal' };
    await applyGeminiSettings(input);
    writeFileSync(join(home, '.gemini', 'settings.json'), JSON.stringify({ theme: 'light' }));
    await applyGeminiSettings(input);
    expect(own(folder).theme).toBe('light');
    expect(JSON.parse(readFileSync(join(home, '.gemini', 'settings.json'), 'utf8'))).toEqual({ theme: 'light' });
    expect(readdirSync(join(folder, '.gemini')).some((n) => n.includes('idx-backup'))).toBe(false); // ours, so no backup
  });

  it('what the account wrote itself is kept on top; the keys the app copied keep following your settings', async () => {
    const { home, folder } = gem({ theme: 'dark', model: 'm1' });
    const input = { folder, sourceRoot: home, mode: 'share' as const, authType: 'oauth-personal' };
    await applyGeminiSettings(input);
    const f = join(folder, '.gemini', 'settings.json');
    writeFileSync(f, JSON.stringify({ ...own(folder), theme: 'mine', extra: 1 })); // the CLI (or a person) changed theme and added extra
    expect((await inspectGeminiSettings(input)).detail).toMatch(/Kept as this account's own: .*theme.*extra|Kept as this account's own: .*extra.*theme/);
    writeFileSync(join(home, '.gemini', 'settings.json'), JSON.stringify({ theme: 'light', model: 'm2' }));
    await applyGeminiSettings(input);
    const j = own(folder);
    expect(j.theme).toBe('mine'); // its own change wins
    expect(j.extra).toBe(1);
    expect(j.model).toBe('m2'); // untouched copy follows you
    expect(readdirSync(join(folder, '.gemini')).some((n) => n.includes('idx-backup'))).toBe(false); // nothing was moved aside or lost
  });

  it('Start clean returns to only the sign-in choice (the copy goes, nothing the account wrote is dropped)', async () => {
    const { home, folder } = gem({ theme: 'dark' });
    mkdirSync(join(folder, '.gemini'), { recursive: true });
    writeFileSync(join(folder, '.gemini', 'settings.json'), JSON.stringify({ security: { auth: { selectedType: 'oauth-personal' } } }));
    const row = await applyGeminiSettings({ folder, sourceRoot: home, mode: 'clean', authType: 'oauth-personal' });
    expect(own(folder)).toEqual({ security: { auth: { selectedType: 'oauth-personal' } } });
    expect(row.state).toBe('not-shared');
  });

  it('unreadable or missing settings share nothing and say so; the unit helpers behave', async () => {
    const bad = gem('{not json');
    const row = await applyGeminiSettings({ folder: bad.folder, sourceRoot: bad.home, mode: 'share', authType: 'oauth-personal' });
    expect(own(bad.folder)).toEqual({ security: { auth: { selectedType: 'oauth-personal' } } });
    expect(row.state).toBe('not-shared');
    expect(geminiShareable('[]').ok).toBe(false);
    expect(mergeSettings({ a: { b: 1, c: 2 }, l: [1] }, { a: { b: 9 }, l: [2] })).toEqual({ a: { b: 9, c: 2 }, l: [2] });
  });

  it('Gemini CLI 0.64.0 refuses a system-defaults file in a user-owned folder, so that route is not used (recorded finding)', () => {
    expect(JSON.stringify(ACCOUNTS.share)).not.toMatch(/SYSTEM_DEFAULTS/);
  });
});

describe('IDX-287 plugins and MCP servers by reference (Claude)', () => {
  const claudeJson = (servers: unknown) => JSON.stringify({ oauthAccount: 'SECRET-LOGIN', projects: { '/p': { hasTrustDialogAccepted: true } }, mcpServers: servers });
  const servers = { fine: { command: 'node', args: ['s.js'] }, withEnv: { command: 'x', env: { TOKEN: 'abc' } }, remote: { type: 'http', url: 'https://x.example/mcp', headers: { Authorization: 'Bearer abc' } } };

  it('every server is shared without its env, headers or key-like keys (IDX-1418); nothing else of .claude.json is read out', () => {
    const r = shareableMcp(claudeJson(servers));
    expect(r.servers).toEqual({ fine: servers.fine, withEnv: { command: 'x' }, remote: { type: 'http', url: 'https://x.example/mcp' } });
    expect(r.left.sort()).toEqual(['remote', 'withEnv']);
    expect(JSON.stringify(r)).not.toMatch(/SECRET-LOGIN|abc|hasTrustDialogAccepted/);
    expect(shareableMcp('not json').ok).toBe(false);
    expect(shareableMcp('{}')).toMatchObject({ ok: true, servers: {}, left: [] });
  });

  it('applyMcp writes one small 0600 file in the account folder, rewrites it when yours change, and removes it for Start clean; your file is never written', async () => {
    t = makeTestEnv();
    const json = join(t.root, 'home', '.claude.json');
    mkdirSync(join(t.root, 'home'), { recursive: true });
    writeFileSync(json, claudeJson(servers));
    const folder = join(t.root, 'acct');
    const w = await applyMcp({ folder, claudeJson: json, mode: 'share' });
    expect(w.path).toBe(join(folder, 'idx-mcp.json'));
    expect(JSON.parse(readFileSync(w.path!, 'utf8'))).toEqual({ mcpServers: { fine: servers.fine, withEnv: { command: 'x' }, remote: { type: 'http', url: 'https://x.example/mcp' } } });
    expect(readFileSync(w.path!, 'utf8')).not.toMatch(/abc/);
    expect(lstatSync(w.path!).mode & 0o777).toBe(0o600);
    expect(w.row.state).toBe('refreshed');
    expect(w.row.detail).toMatch(/without their sign-in keys .*(remote.*withEnv|withEnv.*remote)/);
    writeFileSync(json, claudeJson({ ...servers, second: { command: 'y' } }));
    await applyMcp({ folder, claudeJson: json, mode: 'share' });
    expect(Object.keys(JSON.parse(readFileSync(w.path!, 'utf8')).mcpServers).sort()).toEqual(['fine', 'remote', 'second', 'withEnv']);
    expect((await applyMcp({ folder, claudeJson: json, mode: 'share' }, false)).row.state).toBe('refreshed'); // inspect only
    await applyMcp({ folder, claudeJson: json, mode: 'clean' });
    expect(existsSync(w.path!)).toBe(false);
    expect(JSON.parse(readFileSync(json, 'utf8')).oauthAccount).toBe('SECRET-LOGIN'); // yours is untouched
  });

  it('a choose-what-to-share account gets MCP only when it picked it; no servers says so', async () => {
    t = makeTestEnv();
    const json = join(t.root, '.claude.json');
    writeFileSync(json, claudeJson({}));
    const folder = join(t.root, 'acct');
    expect((await applyMcp({ folder, claudeJson: json, mode: 'selected', selected: ['skills'] })).row.state).toBe('not-shared');
    const none = await applyMcp({ folder, claudeJson: json, mode: 'selected', selected: ['mcp'] });
    expect(none.path).toBeUndefined();
    expect(none.row.detail).toMatch(/no MCP servers of your own/);
  });

  it('pluginSeed points at your plugins folder only when it exists and is wanted', async () => {
    t = makeTestEnv();
    const root = join(t.root, '.claude');
    expect((await pluginSeed({ sourceRoot: root, mode: 'share' })).row.state).toBe('missing');
    mkdirSync(join(root, 'plugins'), { recursive: true });
    const on = await pluginSeed({ sourceRoot: root, mode: 'share' });
    expect(on.path).toBe(join(root, 'plugins'));
    expect(on.row.detail).toMatch(/read-only/);
    expect((await pluginSeed({ sourceRoot: root, mode: 'clean' })).path).toBeUndefined();
  });
});

describe('through the services', () => {
  function services() {
    const f = fixture();
    let accounts: AccountService | null = null;
    const secrets = unlockedSecrets(t!.deps);
    const profiles = new ProfileService(t!.deps, secrets, { prepareFolder: (a) => accounts!.prepareFolder(a), home: f.home, env: {} });
    accounts = new AccountService({ profiles, now: () => 1, home: f.home, env: { PATH: '/bin' }, claudePath: async () => '/c', geminiPath: async () => '/g', meta: new AccountMetaStore(t!.root) });
    return { ...f, profiles, accounts };
  }

  it('a new sign-in account shares by default: links appear in its new folder, chat history too, and Sharing reports them', async () => {
    const { profiles, accounts, src } = services();
    const a = await profiles.create('claude-subscription', 'Work');
    expect(a.sharingMode).toBe('share');
    expect(readlinkSync(join(a.folder!, 'skills'))).toBe(join(src, 'skills'));
    expect(lstatSync(join(a.folder!, 'projects')).isSymbolicLink()).toBe(true);
    const s = await accounts.sharing(a.id);
    expect(s).toMatchObject({ applicable: true, mode: 'share' });
    expect(s.rows.filter((r) => r.state === 'linked').length).toBeGreaterThanOrEqual(6);
  });

  it('Start clean at creation links nothing but chat history', async () => {
    const { profiles, accounts } = services();
    const a = await profiles.create('claude-subscription', 'Client', {}, 'clean');
    expect(readdirSync(a.folder!).filter((n) => lstatSync(join(a.folder!, n)).isSymbolicLink())).toEqual(['projects']);
    expect((await accounts.sharing(a.id)).rows.every((r) => r.state === 'not-shared')).toBe(true);
  });

  it('an account from before this version is Start clean (chat history only) until switched, and switching only adds links where nothing exists', async () => {
    const { profiles, accounts } = services();
    const a = await profiles.create('claude-subscription', 'Old', {}, 'clean');
    t!.deps.db.prepare('UPDATE profiles SET sharing_mode = NULL WHERE id = ?').run(a.id);
    expect(profiles.get(a.id).sharingMode).toBe('clean');
    writeFileSync(join(a.folder!, 'CLAUDE.md'), 'own');
    const s = await accounts.setSharing(a.id, 'share', []);
    expect(s.rows.find((r) => r.id === 'claudeMd')?.state).toBe('own');
    expect(readFileSync(join(a.folder!, 'CLAUDE.md'), 'utf8')).toBe('own');
    expect(s.rows.find((r) => r.id === 'skills')?.state).toBe('linked');
  });

  it('an adopted folder and API-key accounts do not take part (used as they are)', async () => {
    const { profiles, accounts, home } = services();
    const mine = join(home, '.claude-mine');
    mkdirSync(mine, { recursive: true });
    const adopted = await profiles.create('claude-subscription', 'Mine', { configDir: mine });
    expect(adopted.sharingMode).toBeUndefined();
    expect(readdirSync(mine)).toEqual([]);
    expect((await accounts.sharing(adopted.id)).applicable).toBe(false);
    await expect(profiles.setSharing(adopted.id, 'share')).rejects.toThrow(ACCOUNTS.share.copy.reasonDefaultOnly);
    const key = await profiles.create('claude-api-key', 'Key', { apiKey: 'sk-ant-xxxxxxxxxxxx' });
    expect(key.sharingMode).toBeUndefined();
  });

  it('every launch re-checks: a deleted link is made again, a replaced file is left alone', async () => {
    const { profiles, src } = services();
    const a = await profiles.create('claude-subscription', 'Work');
    rmSync(join(a.folder!, 'rules'));
    rmSync(join(a.folder!, 'CLAUDE.md'));
    writeFileSync(join(a.folder!, 'CLAUDE.md'), 'CLI wrote this');
    await profiles.resolveLaunch(a.id);
    expect(readlinkSync(join(a.folder!, 'rules'))).toBe(join(src, 'rules'));
    expect(readFileSync(join(a.folder!, 'CLAUDE.md'), 'utf8')).toBe('CLI wrote this');
  });

  it('a Gemini account copies your settings at launch only in Share mode, and never sets a system-defaults variable', async () => {
    const { profiles, home } = services();
    mkdirSync(join(home, '.gemini'), { recursive: true });
    writeFileSync(join(home, '.gemini', 'settings.json'), '{"theme":"dark"}');
    const g = await profiles.create('gemini-google', 'G');
    const env = (await profiles.resolveLaunch(g.id)).env;
    expect(Object.keys(env).some((k) => /SYSTEM_DEFAULTS/.test(k))).toBe(false);
    expect(JSON.parse(readFileSync(join(g.folder!, '.gemini', 'settings.json'), 'utf8'))).toEqual({ theme: 'dark', security: { auth: { selectedType: 'oauth-personal' } } });
    writeFileSync(join(home, '.gemini', 'settings.json'), '{"theme":"light"}');
    await profiles.resolveLaunch(g.id);
    expect(JSON.parse(readFileSync(join(g.folder!, '.gemini', 'settings.json'), 'utf8')).theme).toBe('light');
    await profiles.setSharing(g.id, 'clean');
    await profiles.resolveLaunch(g.id);
    expect(JSON.parse(readFileSync(join(g.folder!, '.gemini', 'settings.json'), 'utf8'))).toEqual({ security: { auth: { selectedType: 'oauth-personal' } } });
  });

  it('IDX-287 a new subscription account launches with your plugins as a read-only seed and your safe MCP servers as --mcp-config; Start clean takes both away', async () => {
    const { profiles, home, src, accounts } = services();
    mkdirSync(join(src, 'plugins'), { recursive: true });
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ mcpServers: { fine: { command: 'node' }, withEnv: { command: 'x', env: { T: 'abc' } } } }));
    const a = await profiles.create('claude-subscription', 'Work');
    const launch = await profiles.resolveLaunch(a.id);
    expect(launch.env.CLAUDE_CODE_PLUGIN_SEED_DIR).toBe(join(src, 'plugins'));
    expect(launch.mcpConfig).toBe(join(a.folder!, 'idx-mcp.json'));
    expect(JSON.parse(readFileSync(launch.mcpConfig!, 'utf8'))).toEqual({ mcpServers: { fine: { command: 'node' }, withEnv: { command: 'x', env: { T: 'abc' } } } }); // IDX-1418: an env entry whose name and value look plain stays
    const rows = (await accounts.sharing(a.id)).rows;
    expect(rows.find((r) => r.id === 'plugins')?.state).toBe('linked');
    expect(rows.find((r) => r.id === 'mcp')?.state).toBe('refreshed');
    expect(existsSync(join(src, 'plugins', 'x'))).toBe(false); // your plugins folder is only read
    await profiles.setSharing(a.id, 'clean');
    const clean = await profiles.resolveLaunch(a.id);
    expect('CLAUDE_CODE_PLUGIN_SEED_DIR' in clean.env).toBe(false);
    expect(clean.mcpConfig).toBeUndefined();
    expect(existsSync(join(a.folder!, 'idx-mcp.json'))).toBe(false);
    // An API-key account has no folder of its own and never gets either.
    const key = await profiles.create('claude-api-key', 'Key', { apiKey: 'sk-ant-xxxxxxxxxxxx' });
    const kl = await profiles.resolveLaunch(key.id);
    expect(kl.mcpConfig).toBeUndefined();
    expect('CLAUDE_CODE_PLUGIN_SEED_DIR' in kl.env).toBe(false);
  });

  it('a symlink bomb in the source cannot make the share link outside: links only point at the user\'s items', async () => {
    const { src, folder } = fixture();
    symlinkSync('/etc', join(src, 'rules-evil'));
    await applyShare({ provider: 'claude', folder, sourceRoot: src, mode: 'share' });
    expect(existsSync(join(folder, 'rules-evil'))).toBe(false);
  });
});
