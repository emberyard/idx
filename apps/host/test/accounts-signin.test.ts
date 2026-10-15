import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ACCOUNTS, CLAUDE_CLI } from '@idx/protocol/config';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { AccountMetaStore } from '../src/accounts/account-meta.js';
import { AccountService, redactTail, type EnvRun, type EnvRunResult } from '../src/accounts/account-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

/** Ticket 274: the sign-in / check / diagnose paths of an added Claude account, against a fake `claude`. */
let t: TestEnv | null = null;
afterEach(() => { t?.cleanup(); t = null; });

const SIGNED_OUT = JSON.stringify({ loggedIn: false, authMethod: 'none', apiProvider: 'firstParty', configDirectory: '/x' });
const SIGNED_IN = JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'me@example.com', subscriptionType: 'max' });

function setup(run: EnvRun, extra: { env?: Record<string, string>; readText?: (p: string) => Promise<string> } = {}) {
  t = makeTestEnv();
  const home = join(t.root, 'home');
  mkdirSync(join(home, '.claude'), { recursive: true });
  let accounts: AccountService | null = null;
  const secrets = unlockedSecrets(t.deps);
  const profiles = new ProfileService(t.deps, secrets, { prepareFolder: (a) => accounts!.prepareFolder(a), home, env: extra.env ?? {} });
  let clock = 1000;
  accounts = new AccountService({
    profiles, now: () => clock++, run, home, env: { PATH: '/bin', ...(extra.env ?? {}) }, claudePath: async () => '/fake/claude', geminiPath: async () => '/fake/gemini',
    meta: new AccountMetaStore(t.root), ...(extra.readText ? { readText: extra.readText } : {}),
  });
  return { profiles, accounts, home, root: t.root, secrets };
}
const result = (r: Partial<EnvRunResult>): EnvRunResult => ({ code: 0, stdout: '', timedOut: false, ...r });

describe('ticket 274: Check says what happened, every time', () => {
  it('signed out (the CLI exits 1 and prints JSON): Not signed in, with how long it took, and the answer is remembered', async () => {
    const { profiles, accounts } = setup(async () => result({ code: 1, stdout: SIGNED_OUT, elapsedMs: 120 }));
    const a = await profiles.create('claude-subscription', 'Claude account 2');
    const st = await accounts.status(a.id);
    expect(st).toMatchObject({ id: a.id, state: 'not-signed-in', elapsedMs: 120 });
    expect(accounts.lastStatus()).toEqual([expect.objectContaining({ id: a.id, state: 'not-signed-in', checkedAt: st.checkedAt })]);
  });

  it('signed in: plan and email, no problem flag', async () => {
    const { profiles, accounts } = setup(async () => result({ stdout: SIGNED_IN, elapsedMs: 300 }));
    const a = await profiles.create('claude-subscription', 'Claude account 2');
    const st = await accounts.status(a.id);
    expect(st).toMatchObject({ state: 'signed-in', detail: 'Claude Max · me@example.com', elapsedMs: 300 });
    expect(st.problem).toBeUndefined();
  });

  it('a banner printed before the JSON does not hide the answer', async () => {
    const { profiles, accounts } = setup(async () => result({ stdout: `Welcome back\n${SIGNED_IN}\n` }));
    const a = await profiles.create('claude-subscription', 'Claude account 2');
    expect((await accounts.status(a.id)).state).toBe('signed-in');
  });

  it('timeout: says it timed out and what is usually slow; Retry waits longer and says to Diagnose if it still fails', async () => {
    const seen: number[] = [];
    const { profiles, accounts } = setup(async (_f, _a, _e, ms) => { seen.push(ms); return result({ code: null, timedOut: true, elapsedMs: ms }); });
    const a = await profiles.create('claude-subscription', 'Claude account 2');
    const first = await accounts.status(a.id);
    expect(first).toMatchObject({ state: 'unknown', problem: 'timed-out' });
    expect(first.detail).toMatch(/did not answer in 8 s/);
    expect(first.detail).toMatch(/shell startup files, a hook or the network/);
    const retry = await accounts.status(a.id, true);
    expect(seen).toEqual([CLAUDE_CLI.authTimeoutMs, CLAUDE_CLI.authRetryTimeoutMs]);
    expect(retry.detail).toMatch(/30 s even with the longer wait/);
    expect(retry.detail).toMatch(/Diagnose/);
  });

  it('not JSON + stderr: the error text (secret-looking strings replaced); no output at all: no-answer', async () => {
    let n = 0;
    const { profiles, accounts } = setup(async () => (n++ === 0
      ? result({ code: 2, stdout: 'oops', stderr: 'bad config at /x\nkey sk-ant-api03-ABCDEFGHIJKLMNOP leaked' })
      : result({ code: 0, stdout: '', stderr: '' })));
    const a = await profiles.create('claude-subscription', 'Claude account 2');
    const err = await accounts.status(a.id);
    expect(err).toMatchObject({ state: 'unknown', problem: 'error' });
    expect(err.detail).toMatch(/exit 2/);
    expect(err.detail).not.toContain('sk-ant-api03');
    expect(err.detail).toContain('[redacted]');
    expect(await accounts.status(a.id)).toMatchObject({ problem: 'no-answer' });
  });

  it('the CLI is missing: cli-missing with the install hint, for both a failed lookup and ENOENT', async () => {
    const s1 = setup(async () => result({ code: null, spawnError: 'ENOENT' }));
    const a = await s1.profiles.create('claude-subscription', 'Claude account 2');
    expect(await s1.accounts.status(a.id)).toMatchObject({ state: 'unknown', problem: 'cli-missing', detail: CLAUDE_CLI.notFoundMessage });
    t?.cleanup();
    const s2 = setup(async () => result({}));
    const b = await s2.profiles.create('claude-subscription', 'Claude account 2');
    const missing = new AccountService({ profiles: s2.profiles, now: () => 1, run: async () => result({}), claudePath: async () => { throw new Error('nope'); }, geminiPath: async () => '/x' });
    expect(await missing.status(b.id)).toMatchObject({ problem: 'cli-missing' });
  });

  it('redactTail keeps the last lines and replaces long token-like runs and sk- keys', () => {
    expect(redactTail('a'.repeat(40))).toBe('[redacted]');
    expect(redactTail('word '.repeat(200) + 'end', 50)).toMatch(/^….*end$/);
    expect(redactTail('plain words stay')).toBe('plain words stay');
  });
});

describe('ticket 274: one name, one folder', () => {
  it('a second account cannot take a name already used (case does not matter); renaming to its own name is fine', async () => {
    const { profiles } = setup(async () => result({}));
    const a = await profiles.create('claude-subscription', 'Claude account 2');
    await expect(profiles.create('claude-subscription', 'claude account 2')).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    await expect(profiles.create('claude-subscription', ' Personal ')).rejects.toThrow(/already have an account called "Personal"/);
    await expect(profiles.update(a.id, { label: 'personal' })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    await expect(profiles.update(a.id, { label: 'Claude account 2' })).resolves.toMatchObject({ label: 'Claude account 2' });
    await expect(profiles.update(a.id, { label: 'Work' })).resolves.toMatchObject({ label: 'Work' });
  });

  it('the same folder cannot be added twice, or be the folder your own `claude` uses (however it is spelled)', async () => {
    const { profiles, home } = setup(async () => result({}));
    const alt = join(home, '.claude-alt');
    mkdirSync(alt, { recursive: true }); // ticket 281: an existing folder has to exist
    const a = await profiles.create('claude-subscription', 'Alt', { configDir: alt });
    await expect(profiles.create('claude-subscription', 'Alt again', { configDir: `${alt}/` })).rejects.toThrow(/already used by "Alt"/);
    await expect(profiles.create('claude-subscription', 'Mine', { configDir: join(home, '.claude') })).rejects.toThrow(/already used by "Personal"/);
    await expect(profiles.create('claude-subscription', 'Mine', { configDir: '~/.claude' })).rejects.toThrow(/already used by "Personal"/);
    const b = await profiles.create('claude-subscription', 'Other');
    await expect(profiles.update(b.id, { config: { configDir: alt } })).rejects.toThrow(/already used by "Alt"/);
    // An account may keep its own folder.
    await expect(profiles.update(a.id, { label: 'Alt', config: { configDir: alt } })).resolves.toBeDefined();
  });
});

describe('ticket 274: Diagnose reports facts, no secrets', () => {
  it('folder, CLI version, exit code and stderr tail, the CLI-reported config folder, outranking variables', async () => {
    const calls: string[][] = [];
    let folder = '';
    const run: EnvRun = async (_f, args) => {
      calls.push([...args]);
      if (args[0] === '--version') return result({ stdout: '2.1.295 (Claude Code)\n' });
      return result({ code: 1, stdout: JSON.stringify({ loggedIn: false, authMethod: 'none', configDirectory: folder }), stderr: 'note: token sk-ant-oat01-SECRETSECRETSECRET', elapsedMs: 90 });
    };
    const { profiles, accounts } = setup(run, { env: { ANTHROPIC_API_KEY: 'sk-ant-shell', CLAUDE_CODE_OAUTH_TOKEN: 'tok' } });
    const a = await profiles.create('claude-subscription', 'Claude account 2');
    folder = a.folder!;
    writeFileSync(join(folder, '.claude.json'), '{}');
    const d = await accounts.diagnose(a.id);
    expect(d).toMatchObject({ folder: a.folder, folderExists: true, cliVersion: '2.1.295', statusExitCode: 1, statusElapsedMs: 90, loggedIn: false, reportedConfigDirectory: folder, folderMatches: true });
    expect(d.folderHas).toContain('.claude.json');
    // The sign-in account strips those from its CLI's env, so they do not outrank its login.
    expect(d.outranking).toEqual([]);
    expect(d.statusStderrTail).toContain('[redacted]');
    for (const secret of ['sk-ant-oat01', 'SECRETSECRET', 'sk-ant-shell']) expect(d.text).not.toContain(secret);
    expect(d.text).toMatch(/Status check: exit 1 in 90 ms/);
    expect(d.text).toMatch(/Keychain/);
  });

  it('says so when the CLI works in a different folder than the one IDX gave it', async () => {
    const run: EnvRun = async (_f, args) => (args[0] === '--version' ? result({ stdout: '2.1.295' }) : result({ code: 1, stdout: JSON.stringify({ loggedIn: false, configDirectory: '/somewhere/else' }) }));
    const { profiles, accounts } = setup(run);
    const a = await profiles.create('claude-subscription', 'Claude account 2');
    const d = await accounts.diagnose(a.id);
    expect(d.folderMatches).toBe(false);
    expect(d.text).toMatch(/NOT the folder IDX gave it/);
  });

  it('the built-in account reports the variables in the environment that outrank its login (names only)', async () => {
    const run: EnvRun = async (_f, args) => (args[0] === '--version' ? result({ stdout: '2.1.295' }) : result({ stdout: SIGNED_IN }));
    const { accounts } = setup(run, { env: { ANTHROPIC_API_KEY: 'sk-ant-shell' } });
    const d = await accounts.diagnose(ACCOUNTS.defaultIds.claude);
    expect(d.outranking).toEqual(['ANTHROPIC_API_KEY']);
    expect(d.text).not.toContain('sk-ant-shell');
  });
});

describe('ticket 274: the Gemini key says where it comes from', () => {
  const googleEnabled = async (readText: (p: string) => Promise<string>, env: Record<string, string> = {}) => {
    const s = setup(async () => result({}), { readText, env });
    return s;
  };
  const settings = JSON.stringify({ security: { auth: { selectedType: 'gemini-api-key' } } });

  it('in the environment IDX runs in; in a .env file (existence only); named in a shell startup file; or nowhere', async () => {
    const reads: string[] = [];
    const files: Record<string, string> = {};
    const read = async (p: string) => { reads.push(p); if (p in files) return files[p]!; throw new Error('absent'); };
    const s = await googleEnabled(read);
    const home = s.home;
    files[join(home, '.gemini', 'settings.json')] = settings;
    const st = (env: Record<string, string>) => new AccountService({ profiles: s.profiles, now: () => 1, run: async () => result({}), claudePath: async () => '/x', geminiPath: async () => '/x', home, env, readText: read, exists: async (p) => p === join(home, '.gemini', '.env') && 'env' in files }).status('gemini');
    // nowhere
    expect((await st({})).detail).toMatch(/no GEMINI_API_KEY found in IDX's environment or in ~\/\.gemini\/\.env/);
    // shell startup file mentions the NAME, value is never shown
    files[join(home, '.zshrc')] = 'export GEMINI_API_KEY="AIzaSECRETVALUE123"\n';
    const shell = await st({});
    expect(shell.detail).toMatch(/GEMINI_API_KEY is set in ~\/\.zshrc, but IDX was not given it/);
    expect(JSON.stringify(shell)).not.toContain('AIzaSECRETVALUE123');
    // a .env file exists
    files.env = '1';
    expect((await st({})).detail).toMatch(/a ~\/\.gemini\/\.env file exists \(its content is not read\)/);
    // in this app's environment
    expect((await st({ GEMINI_API_KEY: 'AIza-env' })).detail).toBe('GEMINI_API_KEY found in the environment IDX runs in (value not shown)');
  });

  it('an added Google account is signed in when the CLI cached an email in its own folder, and not before', async () => {
    const files: Record<string, string> = {};
    const s = setup(async () => result({}), { readText: async (p) => { if (p in files) return files[p]!; throw new Error('absent'); } });
    const g = await s.profiles.create('gemini-google', 'Gemini account 2');
    expect(await s.accounts.status(g.id)).toMatchObject({ state: 'not-signed-in' });
    files[join(g.folder!, '.gemini', 'google_accounts.json')] = JSON.stringify({ active: 'me@example.com', old: [] });
    const st = await s.accounts.status(g.id);
    expect(st).toMatchObject({ state: 'signed-in', detail: 'Google sign-in · me@example.com' });
  });
});

describe('ticket 274: an account in the list is always one the terminal launch can find', () => {
  it('a new account is still there for a fresh service on the same database (a restart), and every listed account resolves for sign-in', async () => {
    const { profiles, accounts, secrets } = setup(async () => result({}));
    const a = await profiles.create('claude-subscription', 'Claude account 2');
    const g = await profiles.create('gemini-google', 'Gemini account 2');
    const again = new ProfileService(t!.deps, secrets);
    expect(again.list().map((p) => p.id)).toEqual(expect.arrayContaining([a.id, g.id]));
    for (const p of again.list().filter((x) => x.kind !== 'claude-api-key')) {
      if (p.kind === 'claude-default' || p.kind === 'claude-subscription' || p.kind === 'gemini-default' || p.kind === 'gemini-google') {
        await expect(accounts.login(p.id)).resolves.toMatchObject({ file: expect.any(String) });
      }
    }
  });

  it('if the folder cannot be made, no row is left behind (row first, folder second, both rolled back)', async () => {
    t = makeTestEnv();
    const profiles = new ProfileService(t.deps, unlockedSecrets(t.deps), { prepareFolder: async () => { throw new Error('disk full'); } });
    const before = profiles.list().length;
    await expect(profiles.create('claude-subscription', 'Claude account 2')).rejects.toThrow('disk full');
    expect(profiles.list()).toHaveLength(before);
  });

  it('a removed account answers sign-in and Check in words, never "Unknown profile: <id>"', async () => {
    const { profiles, accounts } = setup(async () => result({ stdout: SIGNED_OUT, code: 1 }));
    const a = await profiles.create('claude-subscription', 'Claude account 2');
    profiles.delete(a.id);
    await expect(accounts.login(a.id)).rejects.toThrow(ACCOUNTS.copy.accountRemoved);
    await expect(accounts.status(a.id)).rejects.toThrow(/This account was removed/);
  });
});
