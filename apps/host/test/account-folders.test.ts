import { existsSync, lstatSync, mkdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ACCOUNTS } from '@idx/protocol/config';
import { AccountMetaStore } from '../src/accounts/account-meta.js';
import { relation } from '../src/accounts/account-folders.js';
import { AccountService, type EnvRun } from '../src/accounts/account-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

/** IDX-277: the folder tied to every added account, "already used" detection, Remove from IDX that never deletes. */
let t: TestEnv | null = null;
afterEach(() => { t?.cleanup(); t = null; });

const signedIn = (email: string, org?: string): string => JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email, subscriptionType: 'max', ...(org ? { orgName: org } : {}) });

function setup(run: EnvRun = async () => ({ code: 0, stdout: signedIn('me@example.com'), timedOut: false })) {
  t = makeTestEnv();
  const home = join(t.root, 'home');
  mkdirSync(join(home, '.claude', 'projects'), { recursive: true });
  const revealed: string[] = [];
  let accounts: AccountService | null = null;
  const secrets = unlockedSecrets(t.deps);
  const profiles = new ProfileService(t.deps, secrets, { prepareFolder: (a) => accounts!.prepareFolder(a), home, env: {} });
  let clock = 5000;
  accounts = new AccountService({
    profiles, now: () => clock++, run, home, env: { PATH: '/bin' }, claudePath: async () => '/fake/claude', geminiPath: async () => '/fake/gemini',
    meta: new AccountMetaStore(t.root), reveal: async (p) => { revealed.push(p); },
  });
  return { profiles, accounts, home, root: t.root, revealed, db: t.deps.db, secrets };
}

describe('IDX-277: the folder is recorded, not only derived', () => {
  it('a new sign-in account records its folder, that IDX made it, and when; the built-in accounts have none', async () => {
    const { profiles } = setup();
    const a = await profiles.create('claude-subscription', 'Work');
    expect(a).toMatchObject({ folder: expect.stringContaining('accounts'), folderOrigin: 'idx-made', folderCreatedAt: expect.any(Number) });
    expect(existsSync(a.folder!)).toBe(true);
    const row = t!.deps.db.prepare('SELECT folder, folder_origin FROM profiles WHERE id = ?').get(a.id) as { folder: string; folder_origin: string };
    expect(row).toEqual({ folder: a.folder, folder_origin: 'idx-made' });
    const personal = profiles.get('personal');
    expect(personal.folder).toBeUndefined();
    expect(personal.folderOrigin).toBeUndefined();
  });

  it('an existing folder the user named is recorded as adopted and is used as it is (nothing is written into it)', async () => {
    const { profiles, home } = setup();
    const mine = join(home, '.claude-work');
    mkdirSync(mine, { recursive: true });
    writeFileSync(join(mine, 'settings.json'), '{"a":1}');
    const a = await profiles.create('claude-subscription', 'Adopted', { configDir: mine });
    expect(a).toMatchObject({ folder: mine, folderOrigin: 'adopted' });
  });

  it('last used follows the newest chat; last checked follows Check', async () => {
    const { profiles, accounts, db } = setup();
    const a = await profiles.create('claude-subscription', 'Work');
    expect(profiles.get(a.id).lastUsedAt).toBeUndefined();
    expect(profiles.get(a.id).lastCheckedAt).toBeUndefined();
    db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1','p','/tmp/p','repo',1,1)").run();
    db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('s1','p1',?,'claude','t','idle',1,1,4242)").run(a.id);
    const st = await accounts.status(a.id);
    expect(profiles.get(a.id)).toMatchObject({ lastUsedAt: 4242, lastCheckedAt: st.checkedAt });
  });

  it('rows from before this version get their folder written down on startup, without moving anything', async () => {
    const { profiles, root, home, secrets } = setup();
    const a = await profiles.create('claude-subscription', 'Old');
    t!.deps.db.prepare('UPDATE profiles SET folder = NULL, folder_origin = NULL, folder_created_at = NULL WHERE id = ?').run(a.id);
    const again = new ProfileService(t!.deps, secrets, { home, env: {} });
    expect(again.get(a.id)).toMatchObject({ folder: a.folder, folderOrigin: 'idx-made' });
    expect(existsSync(a.folder!)).toBe(true);
    expect(root).toBeTruthy();
  });
});

describe('IDX-277: already-used detection', () => {
  it('relation tells same, inside, holds, apart', () => {
    expect(relation('/a/b', '/a/b')).toBe('same');
    expect(relation('/a/b/c', '/a/b')).toBe('inside');
    expect(relation('/a', '/a/b')).toBe('holds');
    expect(relation('/a/bc', '/a/b')).toBe('apart');
  });

  it('a folder inside, or holding, another account or the default setup is refused', async () => {
    const { profiles, home } = setup();
    const alt = join(home, 'alt');
    mkdirSync(alt, { recursive: true });
    await profiles.create('claude-subscription', 'Alt', { configDir: alt });
    mkdirSync(join(alt, 'deeper'));
    await expect(profiles.create('claude-subscription', 'Inside', { configDir: join(alt, 'deeper') })).rejects.toThrow(/inside, or holds, the folder of "Alt"/);
    await expect(profiles.create('claude-subscription', 'Holds', { configDir: home })).rejects.toThrow(/your default setup \(Personal\)|already used by "Gemini"/);
    await expect(profiles.create('claude-subscription', 'Inside default', { configDir: join(home, '.claude', 'projects') })).rejects.toThrow(/your default setup \(Personal\)/);
    // Next to them is fine.
    mkdirSync(join(home, 'alt2'));
    await expect(profiles.create('claude-subscription', 'Beside', { configDir: join(home, 'alt2') })).resolves.toMatchObject({ folderOrigin: 'adopted' });
  });

  it('a Gemini home may sit anywhere in your home but not be the default home', async () => {
    const { profiles, home } = setup();
    mkdirSync(join(home, 'gemini-work'));
    await expect(profiles.create('gemini-google', 'G1', { geminiHome: join(home, 'gemini-work') })).resolves.toMatchObject({ folderOrigin: 'adopted' });
    await expect(profiles.create('gemini-google', 'G2', { geminiHome: home })).rejects.toThrow(/already used by "Gemini"/);
  });

  it('the same sign-in in two accounts is a warning, not a block; the default already signed in as this is its own warning', async () => {
    const { profiles, accounts } = setup(async () => ({ code: 0, stdout: signedIn('Same@Example.com'), timedOut: false }));
    const a = await profiles.create('claude-subscription', 'Main');
    const b = await profiles.create('claude-subscription', 'Second');
    await accounts.status(a.id);
    await accounts.status(b.id);
    const st = await accounts.folderState(b.id);
    expect(st.warnings).toEqual([expect.objectContaining({ kind: 'same-identity', text: expect.stringContaining('same sign-in as Main') })]);
    await accounts.status('personal');
    const st2 = await accounts.folderState(b.id);
    expect(st2.warnings.map((w) => w.kind).sort()).toEqual(['same-as-default', 'same-identity']);
  });

  it('a different organization on the same email is not the same sign-in', async () => {
    let n = 0;
    const { profiles, accounts } = setup(async () => ({ code: 0, stdout: signedIn('me@example.com', `org-${n++}`), timedOut: false }));
    const a = await profiles.create('claude-subscription', 'Main');
    const b = await profiles.create('claude-subscription', 'Second');
    await accounts.status(a.id);
    await accounts.status(b.id);
    expect((await accounts.folderState(b.id)).warnings).toEqual([]);
  });

  it('a fresh Claude lock file means a session may be using the folder; an old one does not', async () => {
    const { profiles, accounts } = setup();
    const a = await profiles.create('claude-subscription', 'Work');
    expect(await accounts.folderState(a.id)).toMatchObject({ exists: true, inUse: false });
    writeFileSync(join(a.folder!, '.claude.json.lock'), '');
    expect(await accounts.folderState(a.id)).toMatchObject({ inUse: true, warnings: [expect.objectContaining({ kind: 'in-use' })] });
    const old = new Date(Date.now() - 3 * ACCOUNTS.folder.inUseMaxAgeMs);
    utimesSync(join(a.folder!, '.claude.json.lock'), old, old);
    expect(await accounts.folderState(a.id)).toMatchObject({ inUse: false });
  });

  it('Reveal in Finder opens the account folder; a missing folder says so in words', async () => {
    const { profiles, accounts, revealed } = setup();
    const a = await profiles.create('claude-subscription', 'Work');
    await accounts.revealFolder(a.id);
    expect(revealed).toEqual([a.folder]);
    const b = await profiles.create('claude-subscription', 'Gone');
    const { rmSync } = await import('node:fs');
    rmSync(b.folder!, { recursive: true });
    await expect(accounts.revealFolder(b.id)).rejects.toThrow(/not on disk/);
    expect(await accounts.folderState(b.id)).toMatchObject({ exists: false });
  });
});

describe('IDX-277: Remove from IDX never deletes; Also delete files is separate and careful', () => {
  it('Remove keeps the folder with everything in it and lists it as one the app no longer uses', async () => {
    const { profiles, db } = setup();
    const a = await profiles.create('claude-subscription', 'Work');
    writeFileSync(join(a.folder!, '.credentials.json'), 'SECRET-LOGIN');
    profiles.delete(a.id);
    expect(readFileSync(join(a.folder!, '.credentials.json'), 'utf8')).toBe('SECRET-LOGIN');
    expect(db.prepare('SELECT COUNT(*) AS n FROM profiles WHERE id = ?').get(a.id)).toEqual({ n: 0 });
    const left = await profiles.retired();
    // 12 bytes of login plus the chat-retention settings file the app writes into every Claude folder it makes (IDX-1508).
    const { statSync } = await import('node:fs');
    const retention = ['settings.json', '.idx-retention.json'].reduce((n, f) => n + statSync(join(a.folder!, f)).size, 0);
    expect(left).toEqual([expect.objectContaining({ path: a.folder, label: 'Work', origin: 'idx-made', exists: true, inUse: false, sizeBytes: 12 + retention, sizeComplete: true })]);
  });

  it('a create that fails leaves nothing behind and nothing on the list', async () => {
    const { profiles, secrets } = setup();
    const broken = new ProfileService(t!.deps, secrets, { prepareFolder: async () => { throw new Error('disk full'); }, home: join(t!.root, 'home'), env: {} });
    await expect(broken.create('claude-subscription', 'Nope')).rejects.toThrow(/disk full/);
    expect(await profiles.retired()).toEqual([]);
    expect(profiles.list().map((p) => p.label)).not.toContain('Nope');
  });

  it('delete files needs the name typed, then removes the folder but never what its links point at', async () => {
    const { profiles, home } = setup();
    const a = await profiles.create('claude-subscription', 'Work');
    // The shared chat history is a link to the user's own projects folder: it must survive.
    const history = join(home, '.claude', 'projects');
    writeFileSync(join(history, 'chat.jsonl'), 'MY CHATS');
    expect(lstatSync(join(a.folder!, 'projects')).isSymbolicLink()).toBe(true);
    profiles.delete(a.id);
    await expect(profiles.deleteRetired(a.folder!, 'work', false)).rejects.toThrow(/does not match/);
    await expect(profiles.deleteRetired(a.folder!, '', false)).rejects.toThrow(/does not match/);
    expect(existsSync(a.folder!)).toBe(true);
    await profiles.deleteRetired(a.folder!, 'Work', false);
    expect(existsSync(a.folder!)).toBe(false);
    expect(readFileSync(join(history, 'chat.jsonl'), 'utf8')).toBe('MY CHATS');
    expect(await profiles.retired()).toEqual([]);
  });

  it('delete files refuses a folder a CLI may be using, an adopted one without the tick, and anything not on the list', async () => {
    const { profiles, home } = setup();
    const mine = join(home, '.claude-mine');
    mkdirSync(mine, { recursive: true });
    const adopted = await profiles.create('claude-subscription', 'Mine', { configDir: mine });
    profiles.delete(adopted.id);
    await expect(profiles.deleteRetired(mine, 'Mine', false)).rejects.toThrow(/made it yourself/);
    writeFileSync(join(mine, '.claude.json.lock'), '');
    await expect(profiles.deleteRetired(mine, 'Mine', true)).rejects.toThrow(/may be using this folder/);
    await expect(profiles.deleteRetired(join(home, 'anything'), 'x', true)).rejects.toThrow(/not on the list/);
    await expect(profiles.deleteRetired(join(home, '.claude'), 'Personal', true)).rejects.toThrow(/not on the list/);
    expect(existsSync(mine)).toBe(true);
  });

  it('delete files never touches a place that is in use again: an account that took the folder back, or your home', async () => {
    const { profiles, home } = setup();
    const mine = join(home, '.claude-mine');
    mkdirSync(mine, { recursive: true });
    const a = await profiles.create('claude-subscription', 'Mine', { configDir: mine });
    profiles.delete(a.id);
    // Forged list entries pointing at protected places are still refused.
    const db = t!.deps.db;
    db.prepare("INSERT INTO retired_folders (path, label, provider, origin, removed_at) VALUES (?, 'Home', 'claude', 'idx-made', 1)").run(home);
    db.prepare("INSERT INTO retired_folders (path, label, provider, origin, removed_at) VALUES (?, 'Dflt', 'claude', 'idx-made', 1)").run(join(home, '.claude'));
    await expect(profiles.deleteRetired(home, 'Home', true)).rejects.toThrow(/cannot be deleted from here/);
    await expect(profiles.deleteRetired(join(home, '.claude'), 'Dflt', true)).rejects.toThrow(/cannot be deleted from here/);
    expect(existsSync(join(home, '.claude', 'projects'))).toBe(true);
    // Adopting the folder again takes it off the list.
    const again = await profiles.create('claude-subscription', 'Mine again', { configDir: mine });
    expect((await profiles.retired()).map((r) => r.path)).not.toContain(mine);
    expect(again.folder).toBe(mine);
  });

  it('forgetting an entry does not touch the folder', async () => {
    const { profiles } = setup();
    const a = await profiles.create('claude-subscription', 'Work');
    profiles.delete(a.id);
    profiles.dismissRetired(a.folder!);
    expect(await profiles.retired()).toEqual([]);
    expect(existsSync(a.folder!)).toBe(true);
  });

  it('a link inside a leftover folder that points outside it is unlinked, not followed (symlink bomb)', async () => {
    const { profiles, root } = setup();
    const a = await profiles.create('claude-subscription', 'Work');
    const outside = join(root, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'keep.txt'), 'keep');
    symlinkSync(outside, join(a.folder!, 'trap'));
    profiles.delete(a.id);
    await profiles.deleteRetired(a.folder!, 'Work', false);
    expect(readFileSync(join(outside, 'keep.txt'), 'utf8')).toBe('keep');
  });
});

describe('IDX-277 hardening (found by an independent refute pass)', () => {
  it('a folder typed with `..` is refused outright, so a link followed by `..` cannot name the default root', async () => {
    const { profiles, home, root } = setup();
    mkdirSync(join(home, '.claude', 'deep'), { recursive: true });
    mkdirSync(join(root, 'scratch'));
    symlinkSync(join(home, '.claude', 'deep'), join(root, 'scratch', 'link'));
    await expect(profiles.create('claude-subscription', 'Sneaky', { configDir: `${join(root, 'scratch', 'link')}/..` })).rejects.toThrow(/without '\.\.'/);
  });

  it('what is typed is stored in one plain form: ~ expanded, no trailing slash', async () => {
    const { profiles, home } = setup();
    mkdirSync(join(home, '.claude-w'));
    const a = await profiles.create('claude-subscription', 'W', { configDir: '~/.claude-w/' });
    expect(a.folder).toBe(join(home, '.claude-w'));
  });

  it('delete files never follows a link spelled with a trailing slash, and refuses anything not in plain form', async () => {
    const { profiles, root } = setup();
    const victim = join(root, 'victim');
    mkdirSync(victim);
    writeFileSync(join(victim, 'precious'), 'x');
    symlinkSync(victim, join(root, 'lnk'));
    const db = t!.deps.db;
    for (const p of [`${join(root, 'lnk')}/`, `${root}/x/../victim`, 'relative/dir']) {
      db.prepare("INSERT OR REPLACE INTO retired_folders (path, label, provider, origin, removed_at) VALUES (?, 'L', 'claude', 'idx-made', 1)").run(p);
      await expect(profiles.deleteRetired(p, 'L', true)).rejects.toThrow(/cannot be deleted from here/);
    }
    expect(readFileSync(join(victim, 'precious'), 'utf8')).toBe('x');
  });

  it('delete files never removes the app data folder or anything above it', async () => {
    const { profiles, root } = setup();
    const db = t!.deps.db;
    for (const p of [root, join(root, '..')]) {
      db.prepare("INSERT OR REPLACE INTO retired_folders (path, label, provider, origin, removed_at) VALUES (?, 'D', 'claude', 'idx-made', 1)").run(p === join(root, '..') ? join(root, '..') : p);
    }
    await expect(profiles.deleteRetired(root, 'D', true)).rejects.toThrow(/cannot be deleted from here/);
    await expect(profiles.deleteRetired(join(root, '..'), 'D', true)).rejects.toThrow(/cannot be deleted from here/);
    expect(existsSync(root)).toBe(true);
  });

  it('an account needs a name; an empty name can never be "typed to confirm"', async () => {
    const { profiles } = setup();
    await expect(profiles.create('claude-subscription', '   ')).rejects.toThrow(/Give the account a name/);
  });
});
