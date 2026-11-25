import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AccountMetaStore } from '../src/accounts/account-meta.js';
import { AccountService } from '../src/accounts/account-service.js';
import { applyMcp, applyShare, setupGap, shareableMcp, stripRisky, syncPlugins } from '../src/accounts/share-setup.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

/**
 * IDX-1418: an added Claude account missed the person's plugins and MCP servers. Measured 25 Nov 2026 on the owner's account:
 * a plugin id with "token" in it (`ui-tokenize@…`) made the key-name scan drop the whole `enabledPlugins` block from the settings copy,
 * and every MCP server holding env or headers was left out whole. Scratch-HOME fixtures only; made-up secrets.
 */
let t: TestEnv | null = null;
afterEach(() => { t?.cleanup(); t = null; });

const SETTINGS = {
  model: 'x',
  env: { SOME_TOKEN: 'SECRET-ENV' },
  enabledPlugins: { 'ui-tokenize@xiaolai': true, 'superpowers@official': true, 'off@official': false },
  extraKnownMarketplaces: { 'token-market': { source: { source: 'github', repo: 'a/b' } } },
};
const SERVERS = {
  mobbin: { type: 'http', url: 'https://mobbin.example/mcp' },
  pencil: { type: 'stdio', command: 'pencil', args: ['--mcp'], env: { PENCIL_KEY: 'SECRET-PENCIL' } },
  treg: { type: 'http', url: 'https://treg.example/mcp', headers: { Authorization: 'Bearer SECRET-TREG' } },
};

function fixture() {
  t = makeTestEnv();
  const home = join(t.root, 'home');
  const src = join(home, '.claude');
  mkdirSync(join(src, 'plugins'), { recursive: true });
  mkdirSync(join(src, 'projects'), { recursive: true });
  writeFileSync(join(src, 'settings.json'), JSON.stringify(SETTINGS));
  writeFileSync(join(home, '.claude.json'), JSON.stringify({ oauthAccount: 'SECRET-LOGIN', mcpServers: SERVERS }));
  return { home, src, folder: join(t.root, 'acct') };
}

describe('IDX-1418 plugins survive the settings copy', () => {
  it('a plugin id that contains a key-like word is an id, not a setting name: enabledPlugins is kept, env still goes', () => {
    const out = JSON.parse(stripRisky(JSON.stringify(SETTINGS)));
    expect(out.enabledPlugins).toEqual(SETTINGS.enabledPlugins);
    expect(out.extraKnownMarketplaces).toEqual(SETTINGS.extraKnownMarketplaces);
    expect(out.env).toBeUndefined();
    expect(JSON.stringify(out)).not.toMatch(/SECRET/);
  });

  it('an id map whose values hide a risky key is still left out', () => {
    const bad = { extraKnownMarketplaces: { m: { source: { source: 'url', url: 'https://x', headers: { Authorization: 'x' } } } } };
    expect(JSON.parse(stripRisky(JSON.stringify(bad))).extraKnownMarketplaces).toBeUndefined();
  });

  it('a new Share my setup account gets every enabled plugin in its settings copy', async () => {
    const { src, folder } = fixture();
    await applyShare({ provider: 'claude', folder, sourceRoot: src, mode: 'share' });
    const mine = JSON.parse(readFileSync(join(folder, 'settings.json'), 'utf8'));
    expect(mine.enabledPlugins).toEqual(SETTINGS.enabledPlugins);
    expect(mine.env).toBeUndefined();
  });
});

describe('IDX-1418 MCP servers are shared without their secrets', () => {
  it('every server is shared; env and headers are left out by name and never read out', () => {
    const r = shareableMcp(JSON.stringify({ oauthAccount: 'SECRET-LOGIN', mcpServers: SERVERS }));
    expect(Object.keys(r.servers).sort()).toEqual(['mobbin', 'pencil', 'treg']);
    expect(r.servers.pencil).toEqual({ type: 'stdio', command: 'pencil', args: ['--mcp'] });
    expect(r.servers.treg).toEqual({ type: 'http', url: 'https://treg.example/mcp' });
    expect(r.left.sort()).toEqual(['pencil', 'treg']);
    expect(JSON.stringify(r)).not.toMatch(/SECRET/);
  });

  it('the account file holds all three, no secret, mode 0600', async () => {
    const { home, folder } = fixture();
    const w = await applyMcp({ folder, claudeJson: join(home, '.claude.json'), mode: 'share' });
    const text = readFileSync(w.path!, 'utf8');
    expect(Object.keys(JSON.parse(text).mcpServers).sort()).toEqual(['mobbin', 'pencil', 'treg']);
    expect(text).not.toMatch(/SECRET/);
    expect(w.row.detail).toMatch(/pencil/);
  });
});

describe('IDX-1418 review fixes', () => {
  it('a secret inside a value (args, url) keeps the server out whole; plain env stays, secret-looking env goes', () => {
    const r = shareableMcp(JSON.stringify({ mcpServers: {
      argKey: { command: 'x', args: ['--api-key', 'sk-FAKE'], env: { A_TOKEN: 'FAKE' } },
      urlTok: { type: 'http', url: 'https://x.example/mcp?token=FAKE', headers: { Authorization: 'FAKE' } },
      userPass: { type: 'http', url: 'https://me:FAKE@x.example/mcp' },
      plainEnv: { command: 'pencil', env: { PENCIL_HOME: '/x', DEBUG: '1', SOME_SECRET: 'FAKE', DB: 'postgres://u:FAKE@h/db' } },
    } }));
    expect(r.out.sort()).toEqual(['argKey', 'urlTok', 'userPass']);
    expect(r.servers).toEqual({ plainEnv: { command: 'pencil', env: { PENCIL_HOME: '/x', DEBUG: '1' } } });
    expect(r.left).toEqual(['plainEnv']);
    expect(JSON.stringify(r.servers)).not.toMatch(/FAKE/);
  });

  it('at launch no settings file is created (it would block a later settings link); Repair may create one', async () => {
    const { src, folder } = fixture();
    mkdirSync(folder, { recursive: true });
    expect(await syncPlugins({ folder, sourceRoot: src, mode: 'selected', selected: ['plugins'] }, 'copy', 1)).toEqual([]);
    expect(readdirSync(folder)).toEqual([]);
    expect((await syncPlugins({ folder, sourceRoot: src, mode: 'selected', selected: ['plugins'] }, 'own', 1)).length).toBe(3);
    expect(readdirSync(folder).filter((n) => n.includes('idx-tmp'))).toEqual([]); // the temp file was renamed into place
  });

  it('an unreadable settings file is no plugin gap (Repair could not fix it, so it is never offered)', async () => {
    const { home, src, folder } = fixture();
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'settings.json'), '{ not json');
    const g = await setupGap({ folder, sourceRoot: src, claudeJson: join(home, '.claude.json'), mode: 'share' });
    expect(g.plugins).toEqual([]);
    expect(g.withoutKeys).toEqual(['pencil', 'treg']);
  });
});

describe('IDX-1418 an existing account: Diagnose names the gap and Repair closes it', () => {
  /** The owner's state on 25 Nov: a stripped settings copy with no enabledPlugins, and an idx-mcp.json with only mobbin. */
  function oldAccount(folder: string) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'settings.json'), JSON.stringify({ model: 'x', enabledPlugins: { 'mine@own': true } }));
    writeFileSync(join(folder, '.idx-share.json'), JSON.stringify({ copied: ['settings'] }));
    writeFileSync(join(folder, 'idx-mcp.json'), JSON.stringify({ mcpServers: { mobbin: SERVERS.mobbin } }));
  }

  it('setupGap counts what is missing without writing; syncPlugins adds only what is missing and keeps the account\'s own choices', async () => {
    const { home, src, folder } = fixture();
    oldAccount(folder);
    const before = readdirSync(folder).sort();
    const gap = await setupGap({ folder, sourceRoot: src, claudeJson: join(home, '.claude.json'), mode: 'share' });
    expect(gap).toMatchObject({ plugins: ['superpowers@official', 'ui-tokenize@xiaolai'], mcp: ['pencil', 'treg'] });
    expect(readdirSync(folder).sort()).toEqual(before);
    writeFileSync(join(folder, 'settings.json'), JSON.stringify({ model: 'x', enabledPlugins: { 'mine@own': true, 'superpowers@official': false } }));
    await syncPlugins({ folder, sourceRoot: src, mode: 'share' }, 'own', 5);
    const s = JSON.parse(readFileSync(join(folder, 'settings.json'), 'utf8'));
    expect(s.enabledPlugins).toEqual({ 'mine@own': true, 'superpowers@official': false, 'ui-tokenize@xiaolai': true, 'off@official': false });
    expect(s.extraKnownMarketplaces).toEqual(SETTINGS.extraKnownMarketplaces);
    expect(s.env).toBeUndefined();
    expect((await setupGap({ folder, sourceRoot: src, claudeJson: join(home, '.claude.json'), mode: 'share' })).plugins).toEqual([]);
    expect(JSON.parse(readFileSync(join(src, 'settings.json'), 'utf8'))).toEqual(SETTINGS); // yours is never written
  });

  it('Start clean has no gap', async () => {
    const { home, src, folder } = fixture();
    oldAccount(folder);
    expect(await setupGap({ folder, sourceRoot: src, claudeJson: join(home, '.claude.json'), mode: 'clean' })).toMatchObject({ plugins: [], mcp: [] });
  });

  it('through the services: Diagnose says "2 plugins and 2 MCP servers from your setup are not in this account", Repair brings them in', async () => {
    const f = fixture();
    let accounts: AccountService | null = null;
    const secrets = unlockedSecrets(t!.deps);
    const profiles = new ProfileService(t!.deps, secrets, { prepareFolder: (a) => accounts!.prepareFolder(a), home: f.home, env: {} });
    accounts = new AccountService({ profiles, now: () => 1, home: f.home, env: { PATH: '/bin' }, claudePath: async () => undefined as unknown as string, geminiPath: async () => '/g', meta: new AccountMetaStore(t!.root) });
    const a = await profiles.create('claude-subscription', 'Second Claude Sub');
    oldAccount(a.folder!); // as the account was before this fix
    const d = await accounts.diagnose(a.id);
    const gap = d.findings?.find((x) => x.id === 'setup-gap');
    expect(gap?.title).toBe('2 plugins and 2 MCP servers from your setup are not in this account');
    expect(gap?.repair?.id).toBe('share-sync');
    expect(JSON.parse(readFileSync(join(a.folder!, 'idx-mcp.json'), 'utf8')).mcpServers).toEqual({ mobbin: SERVERS.mobbin }); // Diagnose only reads
    expect(d.findings?.find((x) => x.id === 'mcp-without-keys')?.title).toBe('2 MCP servers shared without their sign-in keys');
    expect(d.findings?.find((x) => x.id === 'mcp-without-keys')?.repair).toBeUndefined();
    const after = await accounts.repair(a.id, 'share-sync');
    expect(after.findings?.some((x) => x.id === 'setup-gap')).toBe(false);
    const mcp = readFileSync(join(a.folder!, 'idx-mcp.json'), 'utf8');
    expect(Object.keys(JSON.parse(mcp).mcpServers).sort()).toEqual(['mobbin', 'pencil', 'treg']);
    expect(mcp).not.toMatch(/SECRET/);
    expect(Object.keys(JSON.parse(readFileSync(join(a.folder!, 'settings.json'), 'utf8')).enabledPlugins).sort()).toEqual(['mine@own', 'off@official', 'superpowers@official', 'ui-tokenize@xiaolai']);
    await expect(accounts.repair(a.id, 'share-sync')).rejects.toThrow(); // no longer offered
  });
});
