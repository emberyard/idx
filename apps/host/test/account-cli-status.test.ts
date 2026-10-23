import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ACCOUNTS, CURSOR_CLI, GROK_CLI } from '@idx/protocol/config';
import { AccountMetaStore } from '../src/accounts/account-meta.js';
import { AccountService } from '../src/accounts/account-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

/** IDX-475: Settings > Accounts rows for Grok and Cursor use the same states as the New chat page: ok, missing, signed out, old build. */
let t: TestEnv | null = null;
afterEach(() => { t?.cleanup(); t = null; });

type G = { found: boolean; auth: string; version?: string; error?: string };
type C = { found: boolean; signedIn?: boolean; version?: string; signInHint?: string; error?: string };
function setup(grok?: G, cursor?: C) {
  t = makeTestEnv();
  const home = join(t.root, 'home');
  mkdirSync(join(home, '.claude'), { recursive: true });
  let accounts: AccountService | null = null;
  const profiles = new ProfileService(t.deps, unlockedSecrets(t.deps), { prepareFolder: (a) => accounts!.prepareFolder(a), home, env: {} });
  accounts = new AccountService({
    profiles, now: () => 1000, home, env: { PATH: '/bin' }, claudePath: async () => '/fake/claude', geminiPath: async () => '/fake/gemini',
    meta: new AccountMetaStore(t.root),
    ...(grok ? { grokCheck: async () => grok } : {}), ...(cursor ? { cursorCheck: async () => cursor } : {}),
  });
  return accounts;
}

describe('Grok account row', () => {
  const id = ACCOUNTS.defaultIds.grok!;
  it('ok', async () => expect(await setup({ found: true, auth: 'login', version: '1.0.67' }).status(id)).toMatchObject({ state: 'signed-in', detail: 'Grok 1.0.67' }));
  it('missing', async () => expect(await setup({ found: false, auth: 'none' }).status(id)).toMatchObject({ state: 'incomplete', problem: 'cli-missing', detail: GROK_CLI.notFoundMessage }));
  it('signed out', async () => expect(await setup({ found: true, auth: 'none', version: '1.0.67' }).status(id)).toMatchObject({ state: 'not-signed-in' }));
  it('no check available: unknown, never a guess', async () => expect(await setup().status(id)).toMatchObject({ state: 'unknown' }));
});

describe('Cursor account row', () => {
  const id = ACCOUNTS.defaultIds.cursor!;
  it('ok', async () => expect(await setup(undefined, { found: true, signedIn: true, version: '2026.10.22-27dcf5f' }).status(id)).toMatchObject({ state: 'signed-in', detail: 'Cursor 2026.10.22-27dcf5f' }));
  it('missing', async () => expect(await setup(undefined, { found: false }).status(id)).toMatchObject({ state: 'incomplete', problem: 'cli-missing' }));
  it('signed out', async () => expect(await setup(undefined, { found: true, signedIn: false, version: '2026.10.22-27dcf5f' }).status(id)).toMatchObject({ state: 'not-signed-in', detail: CURSOR_CLI.signInHint('cursor-agent') }));
  it('old build: says the build and the update command, never runs it', async () => {
    const st = await setup(undefined, { found: true, signedIn: true, version: '2025.11.02-abcdef0' }).status(id);
    expect(st.detail).toContain('2025.11.02-abcdef0');
    expect(st.detail).toContain(CURSOR_CLI.updateCommand);
  });
});
