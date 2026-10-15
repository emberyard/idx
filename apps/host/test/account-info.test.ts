import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AccountMetaStore } from '../src/accounts/account-meta.js';
import { AccountService, type EnvRun } from '../src/accounts/account-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

/** Ticket 282: the host's part of the account information panel. Every value is local or absent. */
let t: TestEnv | null = null;
afterEach(() => { t?.cleanup(); t = null; });

function setup(run?: EnvRun) {
  t = makeTestEnv();
  const home = join(t.root, 'home');
  mkdirSync(join(home, '.claude'), { recursive: true });
  let accounts: AccountService | null = null;
  const profiles = new ProfileService(t.deps, unlockedSecrets(t.deps), { prepareFolder: (a) => accounts!.prepareFolder(a), home, env: {} });
  let clock = 1000;
  const calls: string[][] = [];
  accounts = new AccountService({
    profiles, now: () => clock, home, env: { PATH: '/bin' }, claudePath: async () => '/fake/claude', geminiPath: async () => '/fake/gemini',
    meta: new AccountMetaStore(t.root),
    run: run ?? (async (_f, args) => { calls.push([...args]); return { code: 0, stdout: 'Claude Code 2.1.295\n', timedOut: false }; }),
  });
  return { profiles, accounts, calls, tick: (ms: number) => { clock += ms; }, db: t.deps.db };
}

describe('account.info', () => {
  it('reports the CLI version the CLI itself prints, once per agent within the cache time', async () => {
    const { profiles, accounts, calls, tick } = setup();
    const a = await profiles.create('claude-subscription', 'Work');
    const b = await profiles.create('claude-subscription', 'Other');
    expect(await accounts.info(a.id)).toMatchObject({ agent: 'claude', version: '2.1.295' });
    await accounts.info(b.id);
    expect(calls).toHaveLength(1);
    tick(11 * 60 * 1000);
    await accounts.info(b.id);
    expect(calls).toHaveLength(2);
  });

  it('a CLI that cannot be run leaves the version out (Not reported), never a guess', async () => {
    const { profiles, accounts } = setup(async () => ({ code: null, stdout: '', timedOut: false, spawnError: 'ENOENT' }));
    const a = await profiles.create('claude-subscription', 'Work');
    expect((await accounts.info(a.id)).version).toBeUndefined();
  });

  it('used by counts projects and chats from the app\'s own records, with the newest activity', async () => {
    const { profiles, accounts, db } = setup();
    const a = await profiles.create('claude-subscription', 'Work');
    expect((await accounts.info(a.id)).usedBy).toEqual({ projects: 0, chats: 0 });
    for (const p of ['p1', 'p2']) db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES (?,?,?,'repo',1,1)").run(p, p, `/tmp/${p}`);
    const ins = db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES (?,?,?,'claude','t','idle',1,1,?)");
    ins.run('s1', 'p1', a.id, 50); ins.run('s2', 'p1', a.id, 90); ins.run('s3', 'p2', a.id, 70);
    expect((await accounts.info(a.id)).usedBy).toEqual({ projects: 2, chats: 3, lastUsedAt: 90 });
  });

  it('the note is the user\'s: saved, trimmed, cut at the limit, cleared when empty', async () => {
    const { profiles, accounts } = setup();
    const a = await profiles.create('claude-subscription', 'Work');
    profiles.setNote(a.id, '  work, 20x  ');
    expect((await accounts.info(a.id)).note).toBe('work, 20x');
    profiles.setNote(a.id, 'x'.repeat(500));
    expect((await accounts.info(a.id)).note?.length).toBe(200);
    profiles.setNote(a.id, '   ');
    expect((await accounts.info(a.id)).note).toBeUndefined();
  });
});
