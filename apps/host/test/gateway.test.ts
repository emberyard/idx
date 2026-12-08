import { afterEach, describe, expect, it } from 'vitest';
import { ACCOUNTS } from '@idx/protocol/config';
import { buildAccountEnv, gatewayBase, gatewayUrlProblem } from '../src/accounts/account-env.js';
import { AccountMetaStore } from '../src/accounts/account-meta.js';
import { AccountService, type FetchFn } from '../src/accounts/account-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

const ROOT = '/data/IDX';
const GW = 'https://aperture.tail6f5c9e.ts.net';
const sub = (config: Record<string, string>, kind: 'claude-subscription' | 'claude-keychain' = 'claude-subscription') =>
  buildAccountEnv({ id: 's1', kind, config: kind === 'claude-keychain' ? { secureStorageDir: '/slot', ...config } : config, dataRoot: ROOT });
const CREDENTIAL_VARS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN'];

describe('IDX-1688 gateway address on a subscription account: launch env', () => {
  it('set: ANTHROPIC_BASE_URL is the normalised address; no key, token or helper is ever set', () => {
    for (const kind of ['claude-subscription', 'claude-keychain'] as const) {
      const r = sub({ gatewayUrl: `${GW}/` }, kind);
      expect(r.env.ANTHROPIC_BASE_URL).toBe(GW);
      for (const k of CREDENTIAL_VARS) { expect(r.env[k]).toBeUndefined(); expect(r.unset).toContain(k); }
      expect(Object.keys(r.env).some((k) => /api_?key|helper/i.test(k))).toBe(false);
      expect(r.unset).not.toContain('ANTHROPIC_BASE_URL'); // what it sets is never also removed
    }
  });

  it('unset (or blank, or unusable): the inherited ANTHROPIC_BASE_URL is stripped as before', () => {
    for (const config of [{}, { gatewayUrl: '' }, { gatewayUrl: 'http://gw.example.com' }]) {
      const r = sub(config);
      expect(r.env.ANTHROPIC_BASE_URL).toBeUndefined();
      expect(r.unset).toContain('ANTHROPIC_BASE_URL');
    }
  });

  it('a gateway address changes nothing on other kinds', () => {
    const r = buildAccountEnv({ id: 'k', kind: 'claude-api-key', config: { apiKey: 'sk', gatewayUrl: GW }, dataRoot: ROOT });
    expect(r.env.ANTHROPIC_BASE_URL).toBeUndefined();
  });
});

describe('IDX-1688 gateway address: what is accepted', () => {
  it('https anywhere; plain http only to this Mac or a Tailscale address; never a user:password', () => {
    for (const ok of [GW, 'https://gw.example.com/path', 'http://localhost:8080', 'http://127.0.0.1:3000', 'http://100.101.102.103', 'http://aperture.tail6f5c9e.ts.net']) {
      expect(gatewayUrlProblem(ok), ok).toBeUndefined();
    }
    for (const bad of ['http://gw.example.com', 'http://8.8.8.8', 'http://100.63.0.1', 'http://100.128.0.1', 'https://u:p@gw.example.com', 'ftp://gw.example.com', 'not a url']) {
      expect(gatewayUrlProblem(bad), bad).toBe(ACCOUNTS.gateway.copy.invalid);
      expect(gatewayBase(bad)).toBeUndefined();
    }
    expect(gatewayUrlProblem('  ')).toBeUndefined(); // blank = not set
  });
});

describe('IDX-1688 gateway address: saved and checked', () => {
  let t: TestEnv;
  afterEach(() => t?.cleanup());
  const setup = (fetch?: FetchFn) => {
    t = makeTestEnv();
    const profiles = new ProfileService(t.deps, unlockedSecrets(t.deps));
    const accounts = new AccountService({
      profiles, now: () => 1, meta: new AccountMetaStore(t.root), claudePath: async () => '/fake/claude', geminiPath: async () => '/fake/gemini',
      env: { PATH: '/bin' }, home: t.root, readText: async () => { throw new Error('absent'); }, ...(fetch ? { fetch } : {}),
    });
    return { profiles, accounts };
  };

  it('saves the normalised address, refuses plain http to a public host, clears with null', async () => {
    const { profiles } = setup();
    const a = await profiles.create('claude-subscription', 'Work', { gatewayUrl: `${GW}/` });
    expect(a.config?.gatewayUrl).toBe(GW);
    await expect(profiles.update(a.id, { config: { gatewayUrl: 'http://gw.example.com' } })).rejects.toThrow(/https/);
    await expect(profiles.create('claude-subscription', 'Bad', { gatewayUrl: 'http://gw.example.com' })).rejects.toThrow(/https/);
    expect((await profiles.resolveLaunch(a.id)).env.ANTHROPIC_BASE_URL).toBe(GW);
    await profiles.update(a.id, { config: { gatewayUrl: null } });
    const cleared = await profiles.resolveLaunch(a.id);
    expect(cleared.env.ANTHROPIC_BASE_URL).toBeUndefined();
    expect(cleared.unset).toContain('ANTHROPIC_BASE_URL');
  });

  it('Check sends nothing along (no auth headers, no redirect following) and says Reachable for any HTTP answer', async () => {
    const seen: Array<{ url: string; headers: Record<string, string>; redirect: string }> = [];
    const fetch: FetchFn = async (url, init) => { seen.push({ url, headers: init.headers, redirect: init.redirect }); return { status: 404, text: async () => '' }; };
    const { accounts } = setup(fetch);
    const r = await accounts.checkGateway({ url: `${GW}/` });
    expect(r).toMatchObject({ ok: true, status: 404, url: GW });
    expect(r.detail).toContain(ACCOUNTS.gateway.copy.reachable);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.redirect).toBe('manual');
    expect(Object.keys(seen[0]!.headers).map((h) => h.toLowerCase()).sort()).toEqual(['accept']);
  });

  it('Check says Not reachable when nothing answers, and refuses an unusable or empty address without a request', async () => {
    const seen: string[] = [];
    const { accounts } = setup(async (url) => { seen.push(url); throw new Error('ECONNREFUSED'); });
    const dead = await accounts.checkGateway({ url: GW });
    expect(dead.ok).toBe(false);
    expect(dead.detail).toContain(ACCOUNTS.gateway.copy.notReachable);
    expect(await accounts.checkGateway({ url: 'http://gw.example.com' })).toMatchObject({ ok: false, detail: ACCOUNTS.gateway.copy.invalid });
    expect(await accounts.checkGateway({ url: ' ' })).toMatchObject({ ok: false, detail: ACCOUNTS.gateway.copy.enterFirst });
    expect(seen).toEqual([GW]);
  });
});
