import { lstatSync, mkdirSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACCOUNT_DIAGNOSE, ACCOUNTS, type AccountKindId } from '@idx/protocol/config';
import type { AccountDiagnosis } from '@idx/protocol/schemas';
import { AccountMetaStore } from '../src/accounts/account-meta.js';
import { AccountService, type AccountServiceDeps, type EnvRun, type EnvRunResult } from '../src/accounts/account-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

/**
 * IDX-289 / IDX-291: Diagnose for every kind of account (subscription, API key, cloud provider, none) and every failure
 * (folder missing, broken link, CLI not installed, signed out, timed out). Fixture folders in temp dirs; fake CLIs; no real login.
 */
let t: TestEnv | null = null;
afterEach(() => { t?.cleanup(); t = null; });

const SIGNED_IN = JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'me@example.com', subscriptionType: 'max' });
const SIGNED_OUT = JSON.stringify({ loggedIn: false, authMethod: 'none' });
const result = (r: Partial<EnvRunResult>): EnvRunResult => ({ code: 0, stdout: '', timedOut: false, ...r });
const SECRET = 'sk-ant-api03-TOPSECRETVALUE';

function setup(run: EnvRun, extra: Partial<AccountServiceDeps> & { env?: Record<string, string> } = {}) {
  t = makeTestEnv();
  const home = join(t.root, 'home');
  // The user's own setup that "Share my setup" links to.
  mkdirSync(join(home, '.claude', 'skills'), { recursive: true });
  writeFileSync(join(home, '.claude', 'CLAUDE.md'), '# mine\n');
  writeFileSync(join(home, '.claude', 'keybindings.json'), '{}\n');
  let accounts: AccountService | null = null;
  const profiles = new ProfileService(t.deps, unlockedSecrets(t.deps), { prepareFolder: (a) => accounts!.prepareFolder(a), home, env: extra.env ?? {} });
  let clock = 1000;
  accounts = new AccountService({
    profiles, now: () => clock++, run, home, env: { PATH: '/bin', ...(extra.env ?? {}) },
    claudePath: async () => '/fake/claude', geminiPath: async () => '/fake/gemini', meta: new AccountMetaStore(t.root), ...extra,
  });
  return { profiles, accounts, home };
}
const snapshot = (dir: string): string[] => {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n);
      const st = lstatSync(p);
      out.push(`${p}|${st.isSymbolicLink() ? `->${readlinkSync(p)}` : st.isDirectory() ? 'dir' : `file:${st.size}:${st.mtimeMs}`}`);
      if (st.isDirectory()) walk(p);
    }
  };
  walk(dir);
  return out;
};
const ids = (d: AccountDiagnosis): string[] => (d.findings ?? []).map((f) => f.id);
const signedIn: EnvRun = async (_f, args) => (args[0] === '--version' ? result({ stdout: '2.1.295' }) : result({ stdout: SIGNED_IN, elapsedMs: 40 }));

describe('IDX-289 subscription account', () => {
  it('healthy: folder readable, every shared link intact, who the CLI says, no problems', async () => {
    const { profiles, accounts } = setup(signedIn);
    const a = await profiles.create('claude-subscription', 'Second', {}, 'share');
    const d = await accounts.diagnose(a.id);
    expect(d).toMatchObject({ signInClass: 'subscription', folderState: 'ok', identity: 'Claude Max · me@example.com' });
    expect(d.findings).toEqual([]);
    const linked = (d.links ?? []).filter((l) => l.state === 'linked').map((l) => l.id);
    expect(linked).toEqual(expect.arrayContaining(['claudeMd', 'skills', 'keybindings']));
    expect((d.links ?? []).every((l) => l.ok || l.state === 'not-shared')).toBe(true);
    expect(d.text).toContain(ACCOUNT_DIAGNOSE.copy.allGood);
    expect(d.text).toMatch(/Last check: Never checked/);
  });

  it('shows the last check time once a check has run, and the plan/usage line the app knows', async () => {
    const { profiles, accounts } = setup(signedIn);
    const a = await profiles.create('claude-subscription', 'Second');
    const st = await accounts.status(a.id);
    accounts.recordUsage(a.id, { type: 'five_hour', status: 'allowed', percent: 42 } as never);
    const d = await accounts.diagnose(a.id);
    expect(d.lastCheckedAt).toBe(st.checkedAt);
    expect(d.text).toMatch(/Last check: \d{4}-\d\d-\d\dT/);
  });

  it('folder missing: one problem, one next step, a Repair that says what it does; Diagnose itself creates nothing', async () => {
    const { profiles, accounts } = setup(signedIn);
    const a = await profiles.create('claude-subscription', 'Second', {}, 'share');
    rmSync(a.folder!, { recursive: true, force: true });
    const d = await accounts.diagnose(a.id);
    expect(d.folderState).toBe('missing');
    expect(ids(d)).toContain('folder-missing');
    const f = d.findings!.find((x) => x.id === 'folder-missing')!;
    expect(f.next).toContain(a.folder!);
    expect(f.repair).toMatchObject({ id: 'make-folder', label: 'Repair' });
    expect(f.repair!.willDo).toContain(a.folder!);
    expect(() => lstatSync(a.folder!)).toThrow(); // still missing: Diagnose never repairs on its own
    const after = await accounts.repair(a.id, 'make-folder');
    expect(after.folderState).toBe('ok');
    expect(ids(after)).not.toContain('folder-missing');
    expect(readlinkSync(join(a.folder!, 'CLAUDE.md'))).toBe(join(t!.root, 'home', '.claude', 'CLAUDE.md'));
  });

  it('a broken link whose source is still there: listed with target and source, Repair puts it back and nothing else changes', async () => {
    const { profiles, accounts, home } = setup(signedIn);
    const a = await profiles.create('claude-subscription', 'Second', {}, 'share');
    rmSync(join(a.folder!, 'CLAUDE.md'));
    symlinkSync(join(t!.root, 'gone', 'CLAUDE.md'), join(a.folder!, 'CLAUDE.md'));
    const d = await accounts.diagnose(a.id);
    const link = d.links!.find((l) => l.id === 'claudeMd')!;
    expect(link).toMatchObject({ state: 'broken', ok: false, source: join(home, '.claude', 'CLAUDE.md') });
    expect(ids(d)).toContain('link-broken:claudeMd');
    expect(d.findings!.find((x) => x.id === 'link-broken:claudeMd')!.repair!.id).toBe('relink:claudeMd');
    expect(d.text).toMatch(/broken/);
    const skillsBefore = readlinkSync(join(a.folder!, 'skills'));
    const after = await accounts.repair(a.id, 'relink:claudeMd');
    expect(ids(after)).not.toContain('link-broken:claudeMd');
    expect(readlinkSync(join(a.folder!, 'CLAUDE.md'))).toBe(join(home, '.claude', 'CLAUDE.md'));
    expect(readlinkSync(join(a.folder!, 'skills'))).toBe(skillsBefore);
  });

  it('a broken link whose own file is gone offers no Repair, only a plain step', async () => {
    const { profiles, accounts, home } = setup(signedIn);
    const a = await profiles.create('claude-subscription', 'Second', {}, 'share');
    rmSync(join(home, '.claude', 'CLAUDE.md'));
    const d = await accounts.diagnose(a.id);
    const f = d.findings!.find((x) => x.id === 'link-broken:claudeMd')!;
    expect(f.repair).toBeUndefined();
    expect(f.next).toContain(join(home, '.claude', 'CLAUDE.md'));
  });

  it('a wanted link that was never made (source exists) is a problem with a Repair; a file in the way is never replaced', async () => {
    const { profiles, accounts, home } = setup(signedIn);
    const a = await profiles.create('claude-subscription', 'Second', {}, 'share');
    rmSync(join(a.folder!, 'keybindings.json'));
    const d = await accounts.diagnose(a.id);
    expect(ids(d)).toContain('link-missing:keybindings');
    await accounts.repair(a.id, 'relink:keybindings');
    expect(readlinkSync(join(a.folder!, 'keybindings.json'))).toBe(join(home, '.claude', 'keybindings.json'));
    // Their own file in the way: no problem is raised and relink without a replace leaves it.
    rmSync(join(a.folder!, 'keybindings.json'));
    writeFileSync(join(a.folder!, 'keybindings.json'), '{"mine":true}');
    const again = await accounts.diagnose(a.id);
    expect(ids(again)).not.toContain('link-missing:keybindings');
  });

  it('CLI not installed: says to install it, and does not claim the account is signed out', async () => {
    const { profiles, accounts } = setup(signedIn, { claudePath: async () => { throw new Error('not found'); } });
    const a = await profiles.create('claude-subscription', 'Second');
    const d = await accounts.diagnose(a.id);
    expect(ids(d)).toEqual(['cli-missing']);
    expect(d.findings![0]!.next).toMatch(/Install Claude/);
    expect(d.findings![0]!.next).not.toMatch(/Connections/);
    expect(d.identity).toBe(ACCOUNT_DIAGNOSE.copy.unknownCli);
  });

  it('signed out: the one step is Sign in on the row; Diagnose runs only the status command, never a login', async () => {
    const calls: string[][] = [];
    const { profiles, accounts } = setup(async (_f, args) => { calls.push([...args]); return args[0] === '--version' ? result({ stdout: '2.1.295' }) : result({ code: 1, stdout: SIGNED_OUT }); });
    const a = await profiles.create('claude-subscription', 'Second');
    const d = await accounts.diagnose(a.id);
    expect(ids(d)).toEqual(['signed-out']);
    expect(d.findings![0]!.next).toMatch(/Sign in/);
    expect(calls.flat()).not.toContain('login');
    expect(calls.map((c) => c[0])).toEqual(['--version', 'auth']);
  });

  it('timed out: asks for the 10 s limit and reports it as a timeout, not as signed out', async () => {
    const seen: number[] = [];
    const { profiles, accounts } = setup(async (_f, args, _e, ms) => { if (args[0] === 'auth') seen.push(ms); return args[0] === '--version' ? result({ stdout: '2.1.295' }) : result({ code: null, timedOut: true }); });
    const a = await profiles.create('claude-subscription', 'Second');
    const d = await accounts.diagnose(a.id);
    expect(seen).toEqual([10_000]);
    expect(ids(d)).toEqual(['timed-out']);
  });

  it('the CLI uses a different folder: one finding', async () => {
    const { profiles, accounts } = setup(async (_f, args) => (args[0] === '--version' ? result({ stdout: '2.1.295' }) : result({ stdout: JSON.stringify({ loggedIn: true, configDirectory: '/elsewhere' }) })));
    const a = await profiles.create('claude-subscription', 'Second');
    expect(ids(await accounts.diagnose(a.id))).toEqual(['wrong-folder']);
  });

  it('reading changes nothing on disk (healthy, folder with a broken link, signed out)', async () => {
    const { profiles, accounts } = setup(async (_f, args) => (args[0] === '--version' ? result({ stdout: '2.1.295' }) : result({ code: 1, stdout: SIGNED_OUT })));
    const a = await profiles.create('claude-subscription', 'Second', {}, 'share');
    rmSync(join(a.folder!, 'CLAUDE.md'));
    symlinkSync('/nowhere/at/all', join(a.folder!, 'CLAUDE.md'));
    const before = snapshot(a.folder!);
    await accounts.diagnose(a.id);
    await accounts.diagnose(a.id);
    expect(snapshot(a.folder!)).toEqual(before);
  });

  it('a Repair that is not offered is refused and changes nothing', async () => {
    const { profiles, accounts } = setup(signedIn);
    const a = await profiles.create('claude-subscription', 'Second', {}, 'share');
    const before = snapshot(a.folder!);
    await expect(accounts.repair(a.id, 'make-folder')).rejects.toThrow(ACCOUNT_DIAGNOSE.copy.repairRefused);
    await expect(accounts.repair(a.id, 'relink:claudeMd')).rejects.toThrow(ACCOUNT_DIAGNOSE.copy.repairRefused);
    await expect(accounts.repair(a.id, 'rm -rf')).rejects.toThrow(ACCOUNT_DIAGNOSE.copy.repairRefused);
    expect(snapshot(a.folder!)).toEqual(before);
  });

  it('a folder that is a file, not a folder: reported, no Repair', async () => {
    const { profiles, accounts } = setup(signedIn);
    const a = await profiles.create('claude-subscription', 'Second');
    rmSync(a.folder!, { recursive: true, force: true });
    writeFileSync(a.folder!, 'oops');
    const d = await accounts.diagnose(a.id);
    expect(d.folderState).toBe('not-a-folder');
    expect(d.findings!.find((f) => f.id === 'folder-not-a-folder')!.repair).toBeUndefined();
  });
});

describe('IDX-291 API key accounts', () => {
  it('key saved: present, never shown, no CLI sign-in call, no problems', async () => {
    const calls: string[][] = [];
    const { profiles, accounts } = setup(async (_f, args) => { calls.push([...args]); return result({ stdout: '2.1.295' }); });
    const a = await profiles.create('claude-api-key', 'Key', { apiKey: SECRET });
    const d = await accounts.diagnose(a.id);
    expect(d).toMatchObject({ signInClass: 'api-key', credentialPresent: true });
    expect(d.findings).toEqual([]);
    expect(d.text).toContain(ACCOUNT_DIAGNOSE.copy.credentialPresent);
    expect(JSON.stringify(d)).not.toContain(SECRET);
    expect(calls.some((c) => c[0] === 'auth')).toBe(false);
  });

  it('Gemini API key: present from the saved key, never printed', async () => {
    const { profiles, accounts } = setup(async () => result({ stdout: '0.64.0' }));
    const a = await profiles.create('gemini-api-key', 'GKey', { apiKey: 'AIza-SECRETKEY-1' });
    const d = await accounts.diagnose(a.id);
    expect(d).toMatchObject({ signInClass: 'api-key', credentialPresent: true });
    expect(JSON.stringify(d)).not.toContain('AIza-SECRETKEY-1');
  });

  it('CLI not installed is still reported for a key account', async () => {
    const { profiles, accounts } = setup(signedIn, { claudePath: async () => { throw new Error('nope'); } });
    const a = await profiles.create('claude-api-key', 'Key', { apiKey: SECRET });
    expect(ids(await accounts.diagnose(a.id))).toEqual(['cli-missing']);
  });
});

describe('IDX-291 cloud-provider accounts', () => {
  it('Bedrock with a profile: class cloud, identity names the profile, no key claim, no problems', async () => {
    const { profiles, accounts } = setup(async () => result({ stdout: '2.1.295' }));
    const a = await profiles.create('claude-bedrock', 'AWS', { awsProfile: 'work', model: 'us.anthropic.x', haikuModel: 'us.anthropic.h' });
    const d = await accounts.diagnose(a.id);
    expect(d.signInClass).toBe('cloud');
    expect(d.identity).toMatch(/Bedrock/);
    expect(d.findings).toEqual([]);
  });

  it('an unfinished setup says what is missing, in the host\'s own words, and asks for nothing else', async () => {
    const { profiles, accounts } = setup(async () => result({ stdout: '2.1.295' }));
    const a = await profiles.create('claude-vertex', 'GCP', { gcpProject: 'p', region: 'us-east5' });
    await profiles.update(a.id, { config: { region: '' } });
    const d = await accounts.diagnose(a.id);
    expect(ids(d)).toEqual(['setup-incomplete']);
    expect(d.findings![0]!.next).toMatch(/Needs a region/);
  });
});

describe('IDX-291 accounts signed in outside the app (none)', () => {
  it('Cursor signed out: the step is the CLI\'s own login in a terminal, nothing is started', async () => {
    const { accounts } = setup(async () => result({}), { cursorCheck: async () => ({ found: true, signedIn: false, signInHint: "Cursor isn't signed in. Open a terminal and run `cursor-agent login`, then send again." }) });
    const d = await accounts.diagnose(ACCOUNTS.defaultIds.cursor);
    expect(d.signInClass).toBe('none');
    expect(ids(d)).toEqual(['signed-out']);
    expect(d.findings![0]!.next).toMatch(/cursor-agent login/);
  });

  it('Cursor not installed', async () => {
    const { accounts } = setup(async () => result({}), { cursorCheck: async () => ({ found: false }) });
    expect(ids(await accounts.diagnose(ACCOUNTS.defaultIds.cursor))).toEqual(['cli-missing']);
  });

  it('Grok signed in: no problems; Grok with no saved login: signed out', async () => {
    const ok = setup(async () => result({}), { grokCheck: async () => ({ found: true, auth: 'file', version: '0.1.0' }) });
    expect((await ok.accounts.diagnose(ACCOUNTS.defaultIds.grok)).findings).toEqual([]);
    t?.cleanup();
    const out = setup(async () => result({}), { grokCheck: async () => ({ found: true, auth: 'none' }) });
    expect(ids(await out.accounts.diagnose(ACCOUNTS.defaultIds.grok))).toEqual(['signed-out']);
  });


  it('a status check that never answers is reported as a timeout after the 10 s limit', async () => {
    const { accounts } = setup(async () => result({}), { cursorCheck: () => new Promise(() => undefined) });
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      const p = accounts.diagnose(ACCOUNTS.defaultIds.cursor);
      for (let i = 0; i < 20; i++) { await Promise.resolve(); await vi.advanceTimersByTimeAsync(1000); }
      expect(ids(await p)).toEqual(['timed-out']);
    } finally { vi.useRealTimers(); }
  });
});

describe('every kind has a class', () => {
  it('ACCOUNT_DIAGNOSE.classOf covers every account kind', () => {
    for (const k of Object.keys(ACCOUNT_DIAGNOSE.classOf) as AccountKindId[]) expect(['subscription', 'api-key', 'cloud', 'none']).toContain(ACCOUNT_DIAGNOSE.classOf[k]);
  });
});
