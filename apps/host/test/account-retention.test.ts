import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ACCOUNTS } from '@idx/protocol/config';
import { diagnoseFindings, type DiagnoseFacts } from '@idx/protocol/account-diagnose';
import { AccountMetaStore } from '../src/accounts/account-meta.js';
import { AccountService, type EnvRun } from '../src/accounts/account-service.js';
import { ensureRetention, inspectRetention, isShort, repairRetention } from '../src/accounts/retention.js';
import { applyShare } from '../src/accounts/share-setup.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

/**
 * IDX-1508: an IDX-made Claude account folder links `projects` to your own chat store, and Claude Code deletes transcripts older than
 * `cleanupPeriodDays` from the folder it runs in (30 days when unset). Fixture homes in temp dirs only; no real ~/.claude, no CLI.
 */
const R = ACCOUNTS.claudeRetention;
let t: TestEnv | null = null;
afterEach(() => { t?.cleanup(); t = null; });

function fixture(yours?: Record<string, unknown>) {
  t = makeTestEnv();
  const home = join(t.root, 'home');
  const src = join(home, '.claude');
  mkdirSync(join(src, 'projects'), { recursive: true });
  if (yours) writeFileSync(join(src, 'settings.json'), JSON.stringify(yours));
  const folder = join(t.root, 'acct');
  mkdirSync(folder, { recursive: true });
  return { home, src, folder };
}
const settingsOf = (folder: string): Record<string, unknown> => JSON.parse(readFileSync(join(folder, 'settings.json'), 'utf8')) as Record<string, unknown>;

const signedIn: EnvRun = async (_f, args) => ({ code: 0, timedOut: false, stdout: args[0] === '--version' ? '2.1.332' : JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'me@example.com' }) });
function services(yours?: Record<string, unknown>) {
  const f = fixture(yours);
  let accounts: AccountService | null = null;
  const profiles = new ProfileService(t!.deps, unlockedSecrets(t!.deps), { prepareFolder: (a) => accounts!.prepareFolder(a), home: f.home, env: {} });
  let clock = 1000;
  accounts = new AccountService({ profiles, now: () => clock++, run: signedIn, home: f.home, env: { PATH: '/bin' }, claudePath: async () => '/fake/claude', geminiPath: async () => '/fake/gemini', meta: new AccountMetaStore(t!.root) });
  return { ...f, profiles, accounts };
}

describe('IDX-1508 ensureRetention (the folder the app made)', () => {
  it('a folder with no settings file gets YOUR value in a new file; your own file is not written', async () => {
    const { src, folder } = fixture({ cleanupPeriodDays: 3650, model: 'x' });
    const before = readFileSync(join(src, 'settings.json'), 'utf8');
    const r = await ensureRetention({ folder, sourceRoot: src, now: 1 });
    expect(r.action).toBe('wrote');
    expect(settingsOf(folder)).toEqual({ cleanupPeriodDays: 3650 });
    expect(readFileSync(join(src, 'settings.json'), 'utf8')).toBe(before);
  });

  it('with no value of yours, the long safe value from the config table (never the CLI default of 30)', async () => {
    const { src, folder } = fixture();
    await ensureRetention({ folder, sourceRoot: src, now: 1 });
    expect(settingsOf(folder)[R.key]).toBe(R.safeDays);
    expect(R.safeDays).toBeGreaterThan(R.cliDefaultDays);
    expect(existsSync(join(src, 'settings.json'))).toBe(false); // your folder stays without a file
  });

  it('idempotent: a second run changes nothing', async () => {
    const { src, folder } = fixture({ cleanupPeriodDays: 400 });
    await ensureRetention({ folder, sourceRoot: src, now: 1 });
    const text = readFileSync(join(folder, 'settings.json'), 'utf8');
    expect((await ensureRetention({ folder, sourceRoot: src, now: 2 })).action).toBe('ok');
    expect(readFileSync(join(folder, 'settings.json'), 'utf8')).toBe(text);
  });

  it('a file the person wrote with a SHORTER value is never changed: reported as short', async () => {
    const { src, folder } = fixture({ cleanupPeriodDays: 3650 });
    writeFileSync(join(folder, 'settings.json'), JSON.stringify({ cleanupPeriodDays: 20, theme: 'dark' }));
    const r = await ensureRetention({ folder, sourceRoot: src, now: 1 });
    expect(r.action).toBe('short');
    expect(r.facts).toMatchObject({ days: 20, yours: 3650 });
    expect(settingsOf(folder)).toEqual({ cleanupPeriodDays: 20, theme: 'dark' });
  });

  it('an own file without the key counts as the CLI default (30) and is short against your 3650', async () => {
    const { src, folder } = fixture({ cleanupPeriodDays: 3650 });
    writeFileSync(join(folder, 'settings.json'), JSON.stringify({ theme: 'dark' }));
    const f = (await inspectRetention({ folder, sourceRoot: src }))!;
    expect(f).toMatchObject({ days: R.cliDefaultDays, yours: 3650, exists: true, idxOwned: false });
    expect(isShort(f)).toBe(true);
  });

  it('the app raises its own file when your value grows; a link to your settings is left alone', async () => {
    const { src, folder } = fixture({ cleanupPeriodDays: 100 });
    await ensureRetention({ folder, sourceRoot: src, now: 1 });
    writeFileSync(join(src, 'settings.json'), JSON.stringify({ cleanupPeriodDays: 900 }));
    expect((await ensureRetention({ folder, sourceRoot: src, now: 2 })).action).toBe('raised');
    expect(settingsOf(folder)[R.key]).toBe(900);
    const { src: s2, folder: f2 } = fixture({ cleanupPeriodDays: 900 });
    symlinkSync(join(s2, 'settings.json'), join(f2, 'settings.json'));
    expect((await ensureRetention({ folder: f2, sourceRoot: s2, now: 1 })).action).toBe('ok');
    expect(lstatSync(join(f2, 'settings.json')).isSymbolicLink()).toBe(true);
  });

  it('an unreadable own file is not touched and not reported (the CLI pauses its sweep for it)', async () => {
    const { src, folder } = fixture({ cleanupPeriodDays: 3650 });
    writeFileSync(join(folder, 'settings.json'), '{ not json');
    const r = await ensureRetention({ folder, sourceRoot: src, now: 1 });
    expect(r.action).toBe('ok');
    expect(readFileSync(join(folder, 'settings.json'), 'utf8')).toBe('{ not json');
  });

  it('Share my setup later replaces the retention-only file with a link to your settings', async () => {
    const { src, folder } = fixture();
    await ensureRetention({ folder, sourceRoot: src, now: 1 });
    writeFileSync(join(src, 'settings.json'), JSON.stringify({ cleanupPeriodDays: 3650, model: 'x' }));
    await applyShare({ provider: 'claude', folder, sourceRoot: src, mode: 'share' });
    expect(readlinkSync(join(folder, 'settings.json'))).toBe(join(src, 'settings.json'));
  });

  it('Repair on a file of the person: the old file is kept as a backup, only the key changes', async () => {
    const { src, folder } = fixture({ cleanupPeriodDays: 3650 });
    writeFileSync(join(folder, 'settings.json'), JSON.stringify({ cleanupPeriodDays: 20, theme: 'dark' }));
    const f = await repairRetention({ folder, sourceRoot: src, now: 77 });
    expect(settingsOf(folder)).toEqual({ cleanupPeriodDays: 3650, theme: 'dark' });
    expect(JSON.parse(readFileSync(join(folder, 'settings.json.idx-backup-77'), 'utf8'))).toEqual({ cleanupPeriodDays: 20, theme: 'dark' });
    expect(f && isShort(f)).toBe(false);
  });
});

describe('IDX-1508 through the services (create, launch, Diagnose, Repair)', () => {
  it('Start clean (chat history only) used to leave NO settings file beside the shared projects link; now it carries your value', async () => {
    const { profiles } = services({ cleanupPeriodDays: 3650 });
    const a = await profiles.create('claude-subscription', 'Client', {}, 'clean');
    expect(lstatSync(join(a.folder!, 'projects')).isSymbolicLink()).toBe(true);
    expect(settingsOf(a.folder!)).toEqual({ cleanupPeriodDays: 3650 });
  });

  it('an older account whose folder has no settings file gets it at the next launch (resolveLaunch)', async () => {
    const { profiles } = services({ cleanupPeriodDays: 3650 });
    const a = await profiles.create('claude-subscription', 'Old', {}, 'clean');
    const file = join(a.folder!, 'settings.json');
    // As the stable app left it: no file at all.
    rmSync(file);
    expect(existsSync(file)).toBe(false);
    await profiles.resolveLaunch(a.id);
    expect(settingsOf(a.folder!)[R.key]).toBe(3650);
  });

  it('Diagnose reports a shorter own value with a Repair that says what it does; Diagnose writes nothing; Repair fixes it', async () => {
    const { profiles, accounts } = services({ cleanupPeriodDays: 3650 });
    const a = await profiles.create('claude-subscription', 'Short', {}, 'clean');
    const file = join(a.folder!, 'settings.json');
    writeFileSync(file, JSON.stringify({ cleanupPeriodDays: 20 }));
    const before = readdirSync(a.folder!).sort();
    const d = await accounts.diagnose(a.id);
    const f = (d.findings ?? []).find((x) => x.id === 'retention-short');
    expect(f?.title).toBe('Chats older than 20 days are deleted for this account');
    expect(f?.next).toContain('3650 days');
    expect(f?.repair).toMatchObject({ id: 'retention' });
    expect(f?.repair?.willDo).toContain(file);
    expect(readFileSync(file, 'utf8')).toBe(JSON.stringify({ cleanupPeriodDays: 20 }));
    expect(readdirSync(a.folder!).filter((n) => n !== '.claude.json').sort()).toEqual(before.filter((n) => n !== '.claude.json'));
    const after = await accounts.repair(a.id, 'retention');
    expect((after.findings ?? []).map((x) => x.id)).not.toContain('retention-short');
    expect(settingsOf(a.folder!)[R.key]).toBe(3650);
  });

  it('a healthy account has no retention finding', async () => {
    const { profiles, accounts } = services({ cleanupPeriodDays: 3650 });
    const a = await profiles.create('claude-subscription', 'Fine', {}, 'share');
    expect((await accounts.diagnose(a.id)).findings ?? []).toEqual([]);
  });
});

describe('IDX-1508 diagnose rule', () => {
  const base: DiagnoseFacts = { cls: 'subscription', cliName: 'Claude', folder: '/a', folderState: 'ok', links: [], cli: { found: true, signedIn: true }, outranking: [] };
  it('only when the account keeps chats shorter than you do, and never with a missing folder', () => {
    const r = { days: 30, yours: 3650, target: 3650, file: '/a/settings.json', exists: false };
    expect(diagnoseFindings({ ...base, retention: r }).map((x) => x.id)).toEqual(['retention-short']);
    expect(diagnoseFindings({ ...base, retention: { ...r, days: 3650 } })).toEqual([]);
    expect(diagnoseFindings({ ...base, folderState: 'missing', retention: r }).map((x) => x.id)).toEqual(['folder-missing']);
  });
});
