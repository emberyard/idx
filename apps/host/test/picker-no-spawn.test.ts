import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ACCOUNT_KINDS, ACCOUNT_KIND_INFO, ACCOUNTS } from '@idx/protocol/config';
import type { ModelInfo } from '@idx/protocol/schemas';
import { buildAccountEnv, probeHomeBlock } from '../src/accounts/account-env.js';
import { AccountMetaStore } from '../src/accounts/account-meta.js';
import { AccountService, type EnvRun } from '../src/accounts/account-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

// Ticket 1389: opening the model picker started `agy models` under an account's own HOME on macOS, and macOS asked for the login keychain.
const row = (value: string): ModelInfo => ({ value, displayName: value });
const REAL_HOME = '/Users/someone';

describe('ticket 1389: the picker opening never starts an agent', () => {
  let t: TestEnv | undefined;
  afterEach(() => { t?.cleanup(); t = undefined; });

  const setup = (o: { platform?: string; agentOff?: (a: string) => boolean; grok?: () => Promise<{ models: ModelInfo[] }> } = {}) => {
    t = makeTestEnv();
    const profiles = new ProfileService(t.deps, unlockedSecrets(t.deps));
    const meta = new AccountMetaStore(t.root);
    const spawned: Array<{ file: string; args: readonly string[]; env: Record<string, string> }> = [];
    const run: EnvRun = async (file, args, env) => { spawned.push({ file, args, env }); return { code: 0, stdout: 'gemini-pro-x  Pro X\n', timedOut: false }; };
    const accounts = new AccountService({
      profiles, now: () => 10_000, meta, claudePath: async () => '/fake/claude', geminiPath: async () => '/fake/gemini', agyPath: async () => '/fake/agy',
      env: { PATH: '/bin', HOME: REAL_HOME }, platform: o.platform ?? 'darwin', run, agentOff: o.agentOff,
      readText: async () => { throw new Error('absent'); }, ...(o.grok ? { grokProbe: o.grok } : {}),
    });
    return { accounts, profiles, spawned, meta };
  };

  it('Antigravity (own HOME): an open starts nothing, however often it happens', async () => {
    const { accounts, profiles, spawned } = setup();
    const a = await profiles.create('antigravity-google', 'Second Google');
    for (let i = 0; i < 5; i++) {
      const r = await accounts.models(a.id, { probe: false });
      expect(r.models).toEqual([]);
    }
    expect(spawned).toHaveLength(0);
  });

  it('an open answers from the remembered list (marked stale when old) and still starts nothing', async () => {
    const { accounts, profiles, spawned, meta } = setup();
    const a = await profiles.create('antigravity-google', 'Second Google');
    meta.patch(a.id, { models: { list: [row('m1')], at: -ACCOUNTS.usage.modelsTtlMs, v: ACCOUNTS.usage.modelsSchema, source: 'cli' } });
    const r = await accounts.models(a.id, { probe: false });
    expect(r.models.map((m) => m.value)).toEqual(['m1']);
    expect(r.stale).toBe(true);
    expect(spawned).toHaveLength(0);
  });

  it('Grok: an open with no list starts no probe; an explicit Refresh does', async () => {
    let probes = 0;
    const { accounts } = setup({ grok: async () => { probes++; return { models: [row('g1')] }; } });
    const id = ACCOUNTS.defaultIds.grok;
    expect((await accounts.models(id, { probe: false })).models).toEqual([]);
    expect(probes).toBe(0);
    expect((await accounts.models(id, { probe: true })).models.map((m) => m.value)).toEqual(['g1']);
    expect(probes).toBe(1);
    // Now remembered but old: an open must not refresh it behind the person's back.
    expect((await accounts.models(id, { probe: false })).models.map((m) => m.value)).toEqual(['g1']);
    expect(probes).toBe(1);
  });

  it('a switched-off agent is never probed, even by an explicit Refresh', async () => {
    let probes = 0;
    const { accounts } = setup({ agentOff: (a) => a === 'grok', grok: async () => { probes++; return { models: [row('g1')] }; } });
    await accounts.models(ACCOUNTS.defaultIds.grok, { probe: true });
    expect(probes).toBe(0);
  });
});

describe('ticket 1389: a list process never gets a HOME that hides the login keychain', () => {
  let t: TestEnv | undefined;
  afterEach(() => { t?.cleanup(); t = undefined; });

  it('explicit Refresh of an account with its own HOME starts nothing on macOS, and starts agy with the real HOME elsewhere', async () => {
    t = makeTestEnv();
    const profiles = new ProfileService(t.deps, unlockedSecrets(t.deps));
    const spawned: Array<Record<string, string>> = [];
    const run: EnvRun = async (_f, _a, env) => { spawned.push(env); return { code: 0, stdout: 'm1  Model One\n', timedOut: false }; };
    const mk = (platform: string) => new AccountService({ profiles, now: () => 1, claudePath: async () => '/c', geminiPath: async () => '/g', agyPath: async () => '/fake/agy', env: { HOME: REAL_HOME }, platform, run });
    const a = await profiles.create('antigravity-google', 'Second Google');
    await mk('darwin').models(a.id, { probe: true });
    expect(spawned).toHaveLength(0);
    await mk('linux').models(a.id, { probe: true });
    expect(spawned).toHaveLength(1);
  });

  it('guard: no account kind lets a list or status process run with its own HOME on macOS', () => {
    const base = { HOME: REAL_HOME };
    for (const kind of ACCOUNT_KINDS) {
      const launch = buildAccountEnv({ id: 'x', kind, config: { apiKey: 'k', baseUrl: 'http://127.0.0.1:1', models: 'm', secureStorageDir: '/s', acpHomeEnv: undefined } as never, dataRoot: join('/data', 'IDX') });
      const blocked = probeHomeBlock(base, launch, 'darwin', kind);
      if (launch.env.HOME !== undefined && launch.env.HOME !== REAL_HOME) expect(blocked, `${kind} sets its own HOME`).toBeTypeOf('string');
      else expect(blocked, `${kind} keeps the real HOME`).toBeUndefined();
      expect(probeHomeBlock(base, launch, 'linux', kind)).toBeUndefined();
    }
    expect(ACCOUNT_KIND_INFO['antigravity-google'].agent).toBe('antigravity');
  });
});
