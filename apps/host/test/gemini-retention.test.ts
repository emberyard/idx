import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ACCOUNTS } from '@idx/protocol/config';
import { AccountMetaStore } from '../src/accounts/account-meta.js';
import { AccountService } from '../src/accounts/account-service.js';
import { carryGeminiRetention } from '../src/accounts/gemini-retention.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

/** IDX-1508: an app-made Gemini home links `.gemini/tmp` to your store; it must not sweep it sooner than your own settings do. Fixtures only. */
let t: TestEnv | null = null;
afterEach(() => { t?.cleanup(); t = null; });
const KEEP = { enabled: true, maxAge: '3650d' };

function services(yours?: Record<string, unknown>) {
  t = makeTestEnv();
  const home = join(t.root, 'home');
  mkdirSync(join(home, '.gemini', 'tmp'), { recursive: true });
  if (yours) writeFileSync(join(home, ACCOUNTS.geminiSettingsRelative), JSON.stringify(yours));
  let accounts: AccountService | null = null;
  const profiles = new ProfileService(t.deps, unlockedSecrets(t.deps), { prepareFolder: (a) => accounts!.prepareFolder(a), home, env: {} });
  accounts = new AccountService({ profiles, now: () => 1, home, env: { PATH: '/bin' }, claudePath: async () => '/c', geminiPath: async () => '/g', meta: new AccountMetaStore(t.root) });
  return { home, profiles };
}
const fileOf = (folder: string): Record<string, unknown> => JSON.parse(readFileSync(join(folder, ACCOUNTS.geminiSettingsRelative), 'utf8')) as Record<string, unknown>;

describe('IDX-1508 Gemini chat retention', () => {
  it('a Start clean Gemini home gets your sessionRetention beside its sign-in choice; your file is only read', async () => {
    const { home, profiles } = services({ general: { sessionRetention: KEEP }, theme: 'x' });
    const before = readFileSync(join(home, ACCOUNTS.geminiSettingsRelative), 'utf8');
    const a = await profiles.create('gemini-google', 'Work Gemini', {}, 'clean');
    const f = fileOf(a.folder!);
    expect((f.general as Record<string, unknown>).sessionRetention).toEqual(KEEP);
    expect((f.security as { auth: { selectedType: string } }).auth.selectedType).toBeTruthy();
    expect(f.theme).toBeUndefined(); // only the retention is carried, not your other settings
    expect(readFileSync(join(home, ACCOUNTS.geminiSettingsRelative), 'utf8')).toBe(before);
  });

  it('with no retention of yours nothing is added; an account that set its own keeps it', async () => {
    const { profiles } = services({ theme: 'x' });
    const a = await profiles.create('gemini-google', 'Plain', {}, 'clean');
    expect(fileOf(a.folder!).general).toBeUndefined();
    const own = join(t!.root, 'own.json');
    writeFileSync(own, JSON.stringify({ general: { sessionRetention: { maxAge: '7d' } } }));
    const yours = join(t!.root, 'yours.json');
    writeFileSync(yours, JSON.stringify({ general: { sessionRetention: KEEP } }));
    expect(await carryGeminiRetention(own, yours, 1)).toBe(false);
    expect(JSON.parse(readFileSync(own, 'utf8')).general.sessionRetention).toEqual({ maxAge: '7d' });
    writeFileSync(own, '{ broken');
    expect(await carryGeminiRetention(own, yours, 1)).toBe(false);
    expect(readFileSync(own, 'utf8')).toBe('{ broken');
  });
});
