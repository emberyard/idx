import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ACCOUNTS, CLAUDE_CLI } from '@idx/protocol/config';
import { accountCustomModels, buildAccountEnv, isLocalUrl, meteredAccount, missingConfig } from '../src/accounts/account-env.js';
import { AccountMetaStore, mergeRateLimit } from '../src/accounts/account-meta.js';
import { AccountService, childEnv, localModelList, modelIds, planName, type AccountProbe, type FetchFn } from '../src/accounts/account-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

const ROOT = '/data/IDX';
const custom = (config: Record<string, string>) => buildAccountEnv({ id: 'c1', kind: 'claude-custom', config, dataRoot: ROOT });

describe('IDX-78 custom endpoint: exactly the documented gateway env (code.claude.com llm-gateway-connect / model-config)', () => {
  it('bearer (default): ANTHROPIC_BASE_URL + ANTHROPIC_AUTH_TOKEN; the first model is ANTHROPIC_MODEL and every alias', () => {
    const r = custom({ baseUrl: 'http://localhost:11434/', authToken: 'ollama', models: 'qwen3-coder, gpt-oss:20b' });
    expect(r.env).toEqual({
      ANTHROPIC_BASE_URL: 'http://localhost:11434',
      ANTHROPIC_AUTH_TOKEN: 'ollama',
      ANTHROPIC_MODEL: 'qwen3-coder',
      ANTHROPIC_DEFAULT_OPUS_MODEL: 'qwen3-coder',
      ANTHROPIC_DEFAULT_SONNET_MODEL: 'qwen3-coder',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'qwen3-coder',
    });
    // Everything inherited that would outrank or redirect it goes; nothing it sets is removed; the deprecated
    // ANTHROPIC_SMALL_FAST_MODEL is never set and an inherited one is removed.
    for (const k of ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'ANTHROPIC_CUSTOM_HEADERS',
      'ANTHROPIC_BEDROCK_BASE_URL', 'AWS_PROFILE', 'AWS_BEARER_TOKEN_BEDROCK', 'CLOUD_ML_REGION', 'ANTHROPIC_SMALL_FAST_MODEL']) expect(r.unset).toContain(k);
    for (const k of Object.keys(r.env)) expect(r.unset).not.toContain(k);
    expect(Object.keys(r.env)).not.toContain('ANTHROPIC_SMALL_FAST_MODEL');
  });

  it('x-api-key: ANTHROPIC_API_KEY instead (and an inherited ANTHROPIC_AUTH_TOKEN, which would outrank it, is removed)', () => {
    const r = custom({ baseUrl: 'https://gw.example.com', authToken: 'sk-gw', authHeader: 'x-api-key', models: 'claude-sonnet-x' });
    expect(r.env.ANTHROPIC_API_KEY).toBe('sk-gw');
    expect(r.env.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
    expect(r.unset).toContain('ANTHROPIC_AUTH_TOKEN');
  });

  it('no token: a placeholder, so the CLI never sends the claude.ai login to a non-Anthropic host', () => {
    expect(custom({ baseUrl: 'http://127.0.0.1:4000', models: 'm' }).env.ANTHROPIC_AUTH_TOKEN).toBe(ACCOUNTS.custom.placeholderToken);
  });

  it('per-alias pins on the account win over the first model', () => {
    const r = custom({ baseUrl: 'http://localhost:1', models: 'a,b', haikuModel: 'small' });
    expect(r.env.ANTHROPIC_DEFAULT_HAIKU_MODEL).toBe('small');
    expect(r.env.ANTHROPIC_DEFAULT_SONNET_MODEL).toBe('a');
  });

  it('a shell ANTHROPIC_BASE_URL never leaks: the account sets its own, and other accounts remove it (PR #28 rule)', () => {
    const host = { PATH: '/bin', ANTHROPIC_BASE_URL: 'https://shell-proxy.example', ANTHROPIC_CUSTOM_HEADERS: 'X: y', ANTHROPIC_AUTH_TOKEN: 'shell' };
    const mine = childEnv(host, custom({ baseUrl: 'http://localhost:11434', authToken: 'ollama', models: 'm' }));
    expect(mine).toMatchObject({ ANTHROPIC_BASE_URL: 'http://localhost:11434', ANTHROPIC_AUTH_TOKEN: 'ollama' });
    expect(mine.ANTHROPIC_CUSTOM_HEADERS).toBeUndefined();
    for (const kind of ['claude-subscription', 'claude-api-key', 'claude-bedrock', 'claude-vertex'] as const) {
      const other = childEnv(host, buildAccountEnv({ id: 'o', kind, config: { apiKey: 'k', awsProfile: 'p', gcpProject: 'g', region: 'r' }, dataRoot: ROOT }));
      expect(other.ANTHROPIC_BASE_URL).toBeUndefined();
    }
  });

  it('needs a base URL (http/https, no user:password) and at least one model id', () => {
    expect(missingConfig('claude-custom', {})).toBe('Needs a base URL');
    expect(missingConfig('claude-custom', { baseUrl: 'ftp://x' })).toMatch(/http/);
    expect(missingConfig('claude-custom', { baseUrl: 'http://u:p@localhost:1', models: 'm' })).toMatch(/user:password/);
    expect(missingConfig('claude-custom', { baseUrl: 'http://localhost:1' })).toBe('Needs at least one model id');
    expect(missingConfig('claude-custom', { baseUrl: 'http://localhost:1', models: 'm' })).toBeUndefined();
  });

  it('metered rules: a gateway is metered; "Local (free)" counts only on a local address', () => {
    expect(meteredAccount('claude-custom', [], { baseUrl: 'https://gw.example.com' })).toBe(true);
    expect(meteredAccount('claude-custom', [], { endpointMode: 'gateway', baseUrl: 'http://localhost:4000' })).toBe(true);
    expect(meteredAccount('claude-custom', [], { endpointMode: 'local', baseUrl: 'http://localhost:11434' })).toBe(false);
    expect(meteredAccount('claude-custom', [], { endpointMode: 'local', baseUrl: 'https://api.example.com' })).toBe(true);
    // Extra variables with a metered credential still make it metered.
    expect(meteredAccount('claude-custom', ['ANTHROPIC_API_KEY'], { endpointMode: 'local', baseUrl: 'http://localhost:1' })).toBe(true);
    for (const u of ['http://127.0.0.1:1', 'http://[::1]:1', 'http://10.0.0.5', 'http://192.168.1.9:11434', 'http://172.20.0.1', 'http://mac-studio.local:11434']) expect(isLocalUrl(u)).toBe(true);
    for (const u of ['http://172.40.0.1', 'https://ollama.example.com', 'http://8.8.8.8']) expect(isLocalUrl(u)).toBe(false);
    // verify-refute finding: IP-range rules apply to IP literals only; a NAME that starts like a private IP is remote.
    for (const u of ['http://10.evil.com', 'http://127.evil.com', 'http://192.168.evil.com', 'http://172.16.evil.com', 'http://169.254.evil.com',
      'http://10.0.0.1.evil.com', 'http://127.0.0.1.attacker.io', 'http://localhost.evil.com', 'http://fc00.evil.com']) expect(isLocalUrl(u)).toBe(false);
    expect(meteredAccount('claude-custom', [], { endpointMode: 'local', baseUrl: 'http://10.evil.com' })).toBe(true);
  });
});

describe('IDX-78 usage from Claude\'s own rate_limit_event (parity fixture shape, SDK 0.3.296)', () => {
  const fixture = JSON.parse(readFileSync(new URL('../../../packages/adapter-claude/test/fixtures/probe-subagent-background.jsonl', import.meta.url), 'utf8')
    .split('\n').find((l) => l.includes('rate_limit_event'))!) as { rate_limit_info: unknown };
  const NOW = 1_791_840_000_000; // before both resets in the fixture

  it('reads every window of unifiedWindows (utilization 0–1 → %, resetsAt s → ms)', () => {
    const u = mergeRateLimit(undefined, 'personal', fixture.rate_limit_info, NOW)!;
    expect(u.windows).toEqual([
      { id: 'five_hour', percent: 23, resetsAt: 1_791_844_800_000, status: 'allowed', statusAt: NOW, at: NOW },
      { id: 'seven_day', percent: 25, resetsAt: 1_792_317_600_000, at: NOW },
    ]);
    expect(u).toMatchObject({ accountId: 'personal', current: 'five_hour', status: 'allowed', overageStatus: 'rejected', updatedAt: NOW });
  });

  it('keeps the last known windows across events; a typed top-level utilization belongs to rateLimitType', () => {
    const first = mergeRateLimit(undefined, 'a', fixture.rate_limit_info, NOW);
    const next = mergeRateLimit(first, 'a', { status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 0.86, resetsAt: 1_792_317_600 }, NOW + 1)!;
    expect(next.windows.find((w) => w.id === 'five_hour')?.percent).toBe(23);
    expect(next.windows.find((w) => w.id === 'seven_day')).toMatchObject({ percent: 86, status: 'allowed_warning' });
  });

  it('IDX-198 / IDX-364: a rejected report with no figure marks that window; a later allowed report (the CLI could send) clears it', () => {
    const u = mergeRateLimit(undefined, 'a', { status: 'rejected', rateLimitType: 'five_hour', resetsAt: 1_791_844_800 }, NOW)!;
    expect(u.windows).toEqual([{ id: 'five_hour', resetsAt: 1_791_844_800_000, status: 'rejected', statusAt: NOW, at: NOW }]);
    expect(u.status).toBe('rejected');
    const later = mergeRateLimit(u, 'a', { status: 'allowed', rateLimitType: 'seven_day', utilization: 0.3, resetsAt: 1_792_317_600 }, NOW + 1)!;
    expect(later.windows.find((w) => w.id === 'five_hour')?.status).toBeUndefined();
    // ...but a later report that is itself a rejection of another window leaves the first one standing
    const both = mergeRateLimit(u, 'a', { status: 'rejected', rateLimitType: 'seven_day', resetsAt: 1_792_317_600 }, NOW + 1)!;
    expect(both.windows.map((w) => w.status)).toEqual(['rejected', 'rejected']);
  });

  it('each window keeps its own reading time: a report about other windows does not make an older figure look new', () => {
    const first = mergeRateLimit(undefined, 'a', { unifiedWindows: { seven_day: { utilization: 0.79, resetsAt: 1_792_317_600 }, five_hour: { utilization: 0.1, resetsAt: 1_791_844_800 } } }, NOW)!;
    const next = mergeRateLimit(first, 'a', { unifiedWindows: { five_hour: { utilization: 0.12, resetsAt: 1_791_844_800 } } }, NOW + 600_000)!;
    expect(next.windows.find((w) => w.id === 'seven_day')).toMatchObject({ percent: 79, at: NOW });
    expect(next.windows.find((w) => w.id === 'five_hour')).toMatchObject({ percent: 12, at: NOW + 600_000 });
    expect(next.updatedAt).toBe(NOW + 600_000);
  });

  it('a window past its reset loses its percentage; junk is ignored', () => {
    const u = mergeRateLimit(undefined, 'a', fixture.rate_limit_info, 1_791_900_000_000)!;
    expect(u.windows.find((w) => w.id === 'five_hour')?.percent).toBeUndefined();
    expect(mergeRateLimit(undefined, 'a', 'nope', NOW)).toBeUndefined();
    expect(mergeRateLimit(undefined, 'a', { unifiedWindows: { 'bad id!': { utilization: 1 } } }, NOW)).toBeUndefined();
  });
});

describe('IDX-78 AccountService: names, auto label, usage, per-account models, Check, sign-out', () => {
  let t: TestEnv;
  let server: Server | undefined;
  afterEach(async () => {
    t?.cleanup();
    if (server) await new Promise<void>((r) => server!.close(() => r()));
    server = undefined;
  });
  const setup = (o: { probe?: AccountProbe; fetch?: FetchFn; run?: ConstructorParameters<typeof AccountService>[0]['run']; geminiProbe?: ConstructorParameters<typeof AccountService>[0]['geminiProbe'] } = {}) => {
    t = makeTestEnv();
    const secrets = unlockedSecrets(t.deps);
    const profiles = new ProfileService(t.deps, secrets);
    const meta = new AccountMetaStore(t.root);
    let clock = 1_000;
    const accounts = new AccountService({
      profiles, now: () => clock, meta, claudePath: async () => '/fake/claude', geminiPath: async () => '/fake/gemini',
      env: { PATH: '/bin' }, home: join(t.root, 'home'), readText: async () => { throw new Error('absent'); },
      ...(o.probe ? { probe: o.probe } : {}), ...(o.fetch ? { fetch: o.fetch } : {}), ...(o.run ? { run: o.run } : {}),
      ...(o.geminiProbe ? { geminiProbe: o.geminiProbe } : {}),
    });
    return { profiles, accounts, meta, secrets, tick: (ms: number) => { clock += ms; } };
  };

  it('renames the built-in accounts; the names persist (a new service over the same database reads them back)', async () => {
    const { profiles, secrets } = setup();
    await profiles.update('personal', { label: 'Personal Max 20x' });
    await profiles.update('gemini', { label: 'Gemini work' });
    const again = new ProfileService(t.deps, secrets);
    expect(again.get('personal').label).toBe('Personal Max 20x');
    expect(again.get('gemini').label).toBe('Gemini work');
    expect(again.get('personal').kind).toBe('claude-default'); // still the zero-setup account
  });

  it('auto label from `claude auth status --json` and accountInfo(); kept on disk (0600), never a token', async () => {
    const run = async () => ({ code: 0, timedOut: false, stdout: JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', email: 'me@example.com', orgName: 'Org', subscriptionType: 'max' }) });
    const { accounts, meta } = setup({ run });
    const st = await accounts.status('personal');
    expect(st.details).toMatchObject({ plan: 'Max', email: 'me@example.com', organization: 'Org', apiProvider: 'firstParty' });
    expect(accounts.recordAccountInfo('personal', { subscriptionType: 'Claude Max', email: 'me@example.com' }).plan).toBe('Max');
    expect(meta.get('personal').details?.plan).toBe('Max');
    const file = join(t.root, ACCOUNTS.dirName, ACCOUNTS.usage.metaFile);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(planName('pro')).toBe('Pro');
  });

  it('Gemini: the auth method and project as the auto label', async () => {
    const { accounts, profiles } = setup();
    const v = await profiles.create('gemini-vertex', 'GCP', { gcpProject: 'my-proj', region: 'us-central1' });
    expect((await accounts.status(v.id)).details).toMatchObject({ plan: 'Vertex AI', project: 'my-proj', location: 'us-central1' });
    const k = await profiles.create('gemini-api-key', 'Key', { apiKey: 'AIza-test-key' });
    expect((await accounts.status(k.id)).details).toMatchObject({ plan: 'API key' });
  });

  it('usage per account is recorded, listed, survives a restart, and goes with a removed account', async () => {
    const { accounts, profiles } = setup();
    const sub = await profiles.create('claude-subscription', 'Work');
    const info = { status: 'allowed_warning', rateLimitType: 'five_hour', resetsAt: 9_999_999_999, unifiedWindows: { five_hour: { utilization: 0.82, resetsAt: 9_999_999_999 }, seven_day: { utilization: 0.4, resetsAt: 9_999_999_999 } } };
    expect(accounts.recordUsage(sub.id, info)?.windows.map((w) => w.percent)).toEqual([82, 40]);
    const fresh = new AccountService({ profiles, now: () => 2_000, meta: new AccountMetaStore(t.root), claudePath: async () => '', geminiPath: async () => '' });
    expect(fresh.usage()).toEqual([expect.objectContaining({ accountId: sub.id, status: 'allowed_warning' })]);
    profiles.delete(sub.id);
    fresh.forget(sub.id);
    expect(fresh.usage()).toEqual([]);
  });

  it('IDX-370: a reply the account gave AFTER a rejection ends it (Home reads the stored verdict, so it must not stand)', async () => {
    const { accounts, profiles, tick } = setup();
    const sub = await profiles.create('claude-subscription', 'Work');
    const weekly = Math.floor(10_000_000);
    accounts.recordUsage(sub.id, { status: 'rejected', rateLimitType: 'seven_day', resetsAt: weekly, utilization: 1 });
    expect(accounts.usage()[0]!.windows.find((w) => w.id === 'seven_day')?.status).toBe('rejected');
    tick(60_000);
    // A turn that answered after the verdict: recordAnswered clears it, stored and returned.
    const u = accounts.recordAnswered(sub.id, 1_000 + 60_000);
    expect(u?.windows.find((w) => w.id === 'seven_day')).toMatchObject({ id: 'seven_day', resetsAt: weekly * 1000 });
    expect(u?.windows.find((w) => w.id === 'seven_day')?.status).toBeUndefined();
    expect(u?.windows.find((w) => w.id === 'seven_day')?.percent).toBeUndefined(); // the stale 100% goes with the verdict
    expect(u?.status).not.toBe('rejected');
    expect(accounts.usage()[0]!.windows.find((w) => w.id === 'seven_day')?.status).toBeUndefined();
    // A reply OLDER than the verdict changes nothing.
    accounts.recordUsage(sub.id, { status: 'rejected', rateLimitType: 'seven_day', resetsAt: weekly });
    expect(accounts.recordAnswered(sub.id, 500)).toBeUndefined();
    expect(accounts.usage()[0]!.windows.find((w) => w.id === 'seven_day')?.status).toBe('rejected');
  });

  it('ticket 1649: a refused account keeps the CLI\'s own words as a failed check until a later reply or reading', async () => {
    const { accounts, profiles, tick } = setup();
    const sub = await profiles.create('claude-subscription', 'Work');
    accounts.recordUsage(sub.id, { status: 'allowed', rateLimitType: 'five_hour', utilization: 0 });
    const words = "Claude Code can't use your Claude subscription, usually because a payment is past due";
    const refused = accounts.recordRefused(sub.id, words);
    expect(refused.check).toMatchObject({ ok: false, failure: { kind: 'cli_refused', message: words } });
    expect(refused.windows).toHaveLength(1); // the figures stay; only the check changes
    expect(accounts.usage()[0]!.check?.failure?.kind).toBe('cli_refused');
    // A reply older than the refusal does not end it.
    expect(accounts.recordAnswered(sub.id, 500)).toBeUndefined();
    tick(60_000);
    expect(accounts.recordAnswered(sub.id, 1_000 + 60_000)?.check).toMatchObject({ ok: true });
    expect(accounts.usage()[0]!.check?.failure).toBeUndefined();
    // A later reading ends it too.
    accounts.recordRefused(sub.id, words);
    expect(accounts.recordReading(sub.id, { unifiedWindows: { five_hour: { utilization: 0.1, resetsAt: 9_999_999_999 } } })?.check).toMatchObject({ ok: true });
  });

  it('IDX-370: on load, a stored rejection older than the account\'s newest good reply (any chat) is expired, so a relaunch never shows it', async () => {
    t = makeTestEnv();
    const profiles = new ProfileService(t.deps, unlockedSecrets(t.deps));
    const meta = new AccountMetaStore(t.root);
    const sub = await profiles.create('claude-subscription', 'Work');
    meta.patch(sub.id, { usage: { accountId: sub.id, status: 'rejected', current: 'seven_day', windows: [{ id: 'seven_day', percent: 100, resetsAt: 9_999_999_000, status: 'rejected', statusAt: 5_000 }], updatedAt: 5_000 } });
    let lastGood: number | undefined = 4_000;
    const mk = () => new AccountService({ profiles, now: () => 8_000, meta, claudePath: async () => '', geminiPath: async () => '', lastAnswerAt: () => lastGood });
    expect(mk().usage()[0]!.windows[0]!.status).toBe('rejected'); // the last good reply is before the verdict: it stands
    lastGood = 6_000; // the account answered after it
    const u = mk().usage()[0]!;
    expect(u.windows[0]!.status).toBeUndefined();
    expect(u.status).toBe('allowed');
    expect(meta.get(sub.id).usage?.windows[0]?.status).toBeUndefined(); // and it is stored that way
  });

  it('models per account: custom + Bedrock/Vertex = the saved ids (no cloud call); subscription = the SDK list under ITS env; Gemini = ACP', async () => {
    const probes: Array<Record<string, string>> = [];
    const probe: AccountProbe = async (launch) => { probes.push(launch.env); return { models: [{ value: 'sonnet', displayName: 'Sonnet', description: '', supportsAutoMode: false }], account: { subscriptionType: 'pro', email: 'w@x.com' } }; };
    // IDX-1371: a local endpoint is asked for its live list first; here nothing answers (never the real server on this machine).
    const refused: FetchFn = async () => { throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }); };
    const { accounts, profiles } = setup({ probe, fetch: refused });
    const c = await profiles.create('claude-custom', 'Ollama', { baseUrl: 'http://localhost:11434', models: 'qwen3-coder, gpt-oss:20b', endpointMode: 'local' });
    expect(await accounts.models(c.id)).toEqual({ source: 'configured', detail: ACCOUNTS.custom.discoverCopy.notRunning('localhost:11434'), models: [
      { value: 'qwen3-coder', displayName: 'qwen3-coder', description: 'Saved on this account' },
      { value: 'gpt-oss:20b', displayName: 'gpt-oss:20b', description: 'Saved on this account' },
    ] });
    const bed = await profiles.create('claude-bedrock', 'AWS', { awsProfile: 'p', model: 'us.anthropic.x', haikuModel: 'us.anthropic.h' });
    expect((await accounts.models(bed.id)).models.map((m) => m.value)).toEqual(['us.anthropic.x', 'us.anthropic.h']);
    expect(probes).toHaveLength(0); // never the CLI (which would call AWS) for a cloud account
    const sub = await profiles.create('claude-subscription', 'Work');
    expect(await accounts.models(sub.id)).toMatchObject({ source: 'cli', models: [{ value: 'sonnet' }] });
    expect(probes[0]?.CLAUDE_CONFIG_DIR).toContain(sub.id); // its own env
    await accounts.models(sub.id);
    expect(probes).toHaveLength(1); // cached
    expect(accounts.details(sub.id)?.plan).toBe('Pro'); // the probe's accountInfo() labels it too
    const g = await profiles.create('gemini-google', 'School');
    expect((await accounts.models(g.id)).source).toBe('none');
    accounts.recordModels(g.id, [{ value: 'gemini-x', displayName: 'Gemini X' }], 'acp');
    expect(await accounts.models(g.id)).toEqual({ source: 'acp', models: [{ value: 'gemini-x', displayName: 'Gemini X' }] });
  });

  it('IDX-98: Gemini lists come from a no-turn probe: awaited only with no cache, then served at once and refreshed when stale', async () => {
    const launches: Array<Record<string, string>> = [];
    let gen = 1;
    let release: () => void = () => undefined;
    let gate: Promise<void> = Promise.resolve();
    const geminiProbe = async (launch: { env: Record<string, string> }) => {
      launches.push(launch.env);
      await gate;
      return { models: [{ value: 'auto', displayName: 'Auto' }, { value: `g-${gen}`, displayName: `g-${gen}` }], modes: ['default', 'autoEdit', 'yolo'] };
    };
    const { profiles, accounts, tick } = setup({ geminiProbe });
    const g = await profiles.create('gemini-api-key', 'Key', { apiKey: 'AIza-k' });
    // No cache: the first call waits for the probe and gets models + modes.
    expect(await accounts.models(g.id)).toEqual({ source: 'acp', models: [{ value: 'auto', displayName: 'Auto' }, { value: 'g-1', displayName: 'g-1' }], modes: ['default', 'autoEdit', 'yolo'] });
    expect(launches[0]?.GEMINI_API_KEY).toBe('AIza-k');
    // Fresh: no second probe.
    await accounts.models(g.id);
    expect(launches).toHaveLength(1);
    // Stale: answered from the cache at once while ONE background probe (shared by concurrent callers) refreshes it.
    tick(ACCOUNTS.usage.modelsTtlMs + 1);
    gen = 2;
    gate = new Promise((r) => { release = r; });
    expect((await accounts.models(g.id)).models.map((m) => m.value)).toEqual(['auto', 'g-1']);
    expect((await accounts.models(g.id)).models.map((m) => m.value)).toEqual(['auto', 'g-1']);
    expect(accounts.probing(g.id)).toBe(true);
    for (let i = 0; i < 100 && launches.length < 2; i++) await new Promise((r) => setTimeout(r, 5));
    expect(launches).toHaveLength(2);
    release();
    for (let i = 0; i < 100 && accounts.probing(g.id); i++) await new Promise((r) => setTimeout(r, 5));
    expect((await accounts.models(g.id)).models.map((m) => m.value)).toEqual(['auto', 'g-2']);
  });

  it('IDX-98: warm() probes each account with no fresh list once (saved-id kinds and the built-in Claude account need none)', async () => {
    const claudeProbes: string[] = [];
    const geminiProbes: string[] = [];
    const { profiles, accounts } = setup({
      probe: async (launch) => { claudeProbes.push(launch.env.CLAUDE_CONFIG_DIR ?? ''); return { models: [{ value: 'sonnet', displayName: 'Sonnet', description: '', supportsAutoMode: false }] }; },
      geminiProbe: async () => { geminiProbes.push('x'); return { models: [{ value: 'auto', displayName: 'Auto' }], modes: ['default'] }; },
    });
    await profiles.create('claude-subscription', 'Work');
    await profiles.create('claude-custom', 'Local', { baseUrl: 'http://localhost:1', models: 'm' });
    await accounts.warm();
    expect(claudeProbes).toHaveLength(1);
    expect(geminiProbes).toHaveLength(1); // the built-in Gemini account
    await accounts.warm();
    expect(claudeProbes).toHaveLength(1);
    expect(geminiProbes).toHaveLength(1);
    // A sign-in change forgets the list; the next warm-up probes again.
    accounts.forgetModels('gemini');
    await accounts.warm(['gemini']);
    expect(geminiProbes).toHaveLength(2);
  });

  it('IDX-97: a Gemini account keeps typed model ids in its `models` field (plain, survives a restart); Claude accounts give none', async () => {
    const { profiles, secrets } = setup();
    await profiles.update('gemini', { config: { models: 'my-model-a, my-model-b,my-model-a' } });
    expect(accountCustomModels(profiles.get('gemini'))).toEqual(['my-model-a', 'my-model-b']);
    expect(profiles.get('gemini').config?.models).toBe('my-model-a, my-model-b,my-model-a'); // not a secret: windows can read it
    expect(accountCustomModels(new ProfileService(t.deps, secrets).get('gemini'))).toEqual(['my-model-a', 'my-model-b']);
    expect(accountCustomModels(profiles.get('personal'))).toEqual([]);
    // Nothing about the Gemini launch env changes.
    expect((await profiles.resolveLaunch('gemini')).env).toEqual({});
    await profiles.update('gemini', { config: { models: null } });
    expect(accountCustomModels(profiles.get('gemini'))).toEqual([]);
  });

  it('Check: only the base URL (bearer header, no redirects followed), Ollama tags parsed; never an Anthropic host', async () => {
    const seen: Array<{ url: string; headers: Record<string, string>; redirect: string }> = [];
    const fetch: FetchFn = async (url, init) => {
      seen.push({ url, headers: init.headers, redirect: init.redirect });
      if (url.endsWith('/v1/models')) return { status: 404, text: async () => 'not found' };
      return { status: 200, text: async () => JSON.stringify({ models: [{ name: 'qwen3-coder:latest' }, { name: 'gpt-oss:20b' }] }) };
    };
    const { accounts, profiles } = setup({ fetch });
    const c = await profiles.create('claude-custom', 'Ollama', { baseUrl: 'http://localhost:11434', authToken: 'ollama', models: 'm', endpointMode: 'local' });
    const r = await accounts.checkEndpoint({ id: c.id });
    expect(r).toMatchObject({ ok: true, models: ['qwen3-coder:latest', 'gpt-oss:20b'], url: 'http://localhost:11434/api/tags' });
    expect(r.detail).toContain('32K');
    expect(seen.map((s) => s.url)).toEqual(['http://localhost:11434/v1/models', 'http://localhost:11434/api/tags']);
    expect(seen.every((s) => s.headers.authorization === 'Bearer ollama' && s.redirect === 'manual')).toBe(true);
    seen.length = 0;
    // verify-refute finding: a trailing dot (or upper case) is the same host and is refused too.
    for (const u of ['https://api.anthropic.com', 'https://x.claude.ai', 'https://api.anthropic.com.', 'https://API.ANTHROPIC.COM.', 'https://claude.com..']) {
      expect((await accounts.checkEndpoint({ baseUrl: u, authToken: 'k' })).ok).toBe(false);
    }
    expect(seen).toEqual([]); // refused before any request
    const k = await accounts.checkEndpoint({ baseUrl: 'http://localhost:4000', authToken: 'vk', authHeader: 'x-api-key' });
    expect(k.ok).toBe(true);
    expect(seen[0]?.headers['x-api-key']).toBe('vk');
    expect(seen[0]?.headers.authorization).toBeUndefined();
    // verify-refute finding: an unsaved URL typed in the form never receives the account's SAVED token.
    seen.length = 0;
    await accounts.checkEndpoint({ id: c.id, baseUrl: 'https://other.example.org' });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((x) => x.headers.authorization === undefined && x.headers['x-api-key'] === undefined)).toBe(true);
  });

  it('Check against a real local server: /v1/models, 401, and nothing listening', async () => {
    server = createServer((req, res) => {
      if (req.headers.authorization !== 'Bearer good') { res.writeHead(401).end('{}'); return; }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'local-coder' }] }));
    });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as AddressInfo).port;
    const { accounts } = setup();
    expect(await accounts.checkEndpoint({ baseUrl: `http://127.0.0.1:${port}`, authToken: 'good' })).toMatchObject({ ok: true, models: ['local-coder'] });
    expect(await accounts.checkEndpoint({ baseUrl: `http://127.0.0.1:${port}`, authToken: 'bad' })).toMatchObject({ ok: false, status: 401 });
    const dead = await accounts.checkEndpoint({ baseUrl: 'http://127.0.0.1:9' });
    expect(dead.ok).toBe(false);
    expect(dead.detail).toMatch(/Not reachable/);
    expect(modelIds('<html>')).toEqual([]);
  });

  it('IDX-1371: a local endpoint lists its live models (stub Ollama on loopback): facts kept, embedders dropped, saved ids after, cached briefly', async () => {
    const asked: string[] = [];
    // Invented names in the Ollama /api/tags shape (size, details, capabilities); not a product list.
    const tags = { models: [
      { name: 'hf.co/acme-labs/orchid-coder-32b-instruct-GGUF:Q5_K_M', size: 23_300_000_000, details: { parameter_size: '32.8B', quantization_level: 'Q5_K_M', context_length: 131072 }, capabilities: ['completion', 'tools'] },
      { name: 'lumen-chat:8b-instruct-q8_0', size: 8_100_000_000, details: { parameter_size: '8.0B', quantization_level: 'Q8_0' } },
      { name: 'saffron-embed:0.6b', size: 600_000_000, details: {}, capabilities: ['embedding'] },
    ] };
    server = createServer((req, res) => {
      asked.push(`${req.method} ${req.url} ${req.headers.authorization ?? ''}`);
      if (req.url === '/api/tags') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(tags)); return; }
      res.writeHead(404).end();
    });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as AddressInfo).port;
    const { accounts, profiles, tick } = setup();
    const c = await profiles.create('claude-custom', 'Ollama', { baseUrl: `http://127.0.0.1:${port}`, authToken: 'ollama', models: 'my-saved-model, lumen-chat:8b-instruct-q8_0', endpointMode: 'local' });
    const r = await accounts.models(c.id);
    expect(r.source).toBe('configured');
    expect(r.detail).toBeUndefined();
    expect(r.models.map((m) => m.value)).toEqual(['hf.co/acme-labs/orchid-coder-32b-instruct-GGUF:Q5_K_M', 'lumen-chat:8b-instruct-q8_0', 'my-saved-model']);
    expect(r.models[0]!.facts).toEqual({ local: true, sizeBytes: 23_300_000_000, parameterSize: '32.8B', quantization: 'Q5_K_M', contextTokens: 131072 });
    expect(r.models[2]).toEqual({ value: 'my-saved-model', displayName: 'my-saved-model', description: ACCOUNTS.custom.discoverCopy.savedOnly });
    expect(asked).toEqual(['GET /api/tags Bearer ollama']);
    await accounts.models(c.id);
    expect(asked).toHaveLength(1); // cached for a moment
    tick(ACCOUNTS.custom.discover.cacheMs + 1);
    await accounts.models(c.id);
    expect(asked).toHaveLength(2);
    // A gateway account (billed) is never asked live; its saved ids are the list.
    const gw = await profiles.create('claude-custom', 'GW', { baseUrl: `http://127.0.0.1:${port}`, models: 'a', endpointMode: 'gateway' });
    expect((await accounts.models(gw.id)).models.map((m) => m.value)).toEqual(['a']);
    expect(asked).toHaveLength(2);
  });

  it('IDX-1371 zero setup: a loopback Ollama is offered only while no Ollama account exists and the setting is on; nothing when none answers', async () => {
    const asked: string[] = [];
    server = createServer((req, res) => {
      asked.push(`${req.method} ${req.url}`);
      if (req.url === '/api/tags') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ models: [{ name: 'lumen-chat:8b-instruct-q8_0', size: 8e9, details: { parameter_size: '8.0B' } }, { name: 'saffron-embed:0.6b', capabilities: ['embedding'] }] })); return; }
      res.writeHead(404).end();
    });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as AddressInfo).port;
    t = makeTestEnv();
    const profiles = new ProfileService(t.deps, unlockedSecrets(t.deps));
    let on = true;
    let clock = 1_000;
    const mk = (base: string) => new AccountService({ profiles, now: () => clock, claudePath: async () => '', geminiPath: async () => '', localOfferBase: base, showLocalModels: () => on });
    const accounts = mk(`http://127.0.0.1:${port}`);
    const offer = await accounts.localOffer();
    expect(offer.baseUrl).toBe(`http://127.0.0.1:${port}`);
    expect(offer.models.map((m) => m.value)).toEqual(['lumen-chat:8b-instruct-q8_0']);
    expect(offer.models[0]!.facts).toMatchObject({ local: true, parameterSize: '8.0B' });
    await accounts.localOffer();
    expect(asked).toEqual(['GET /api/tags']); // one quick check, cached
    on = false;
    clock += ACCOUNTS.custom.discover.cacheMs + 1;
    expect(await accounts.localOffer()).toEqual({ models: [] });
    expect(asked).toHaveLength(1); // off: not even asked
    on = true;
    await profiles.create('claude-custom', 'Ollama (local)', { baseUrl: `http://localhost:${port}`, authToken: 'ollama', models: 'lumen-chat:8b-instruct-q8_0', endpointMode: 'local' });
    expect(await accounts.localOffer()).toEqual({ models: [] }); // an Ollama account exists (any loopback name, same port)
    expect(asked).toHaveLength(1);
    // Nothing listening: nothing offered. A non-loopback address is never asked.
    expect(await mk('http://127.0.0.1:9').localOffer()).toEqual({ models: [] });
    expect(await mk('http://192.168.1.20:11434').localOffer()).toEqual({ models: [] });
  });

  it('IDX-1371: an OpenAI-style /v1/models list works too; a body that is neither is ignored', () => {
    expect(localModelList(JSON.stringify({ data: [{ id: 'x:1b' }, { id: 'x:1b' }] }), 1e6, 10)).toEqual([{ value: 'x:1b', displayName: 'x:1b', facts: { local: true } }]);
    expect(localModelList('<html>', 1e6, 10)).toBeNull();
    expect(localModelList(JSON.stringify({ models: [] }), 1e6, 10)).toEqual([]);
    expect(localModelList('x'.repeat(20), 10, 10)).toBeNull();
  });

  it('a custom endpoint\'s status is its config only (Local / Gateway + host), never a call', async () => {
    const { accounts, profiles } = setup();
    const local = await profiles.create('claude-custom', 'Ollama', { baseUrl: 'http://localhost:11434', models: 'm', endpointMode: 'local' });
    expect(profiles.get(local.id).metered).toBe(false);
    expect(await accounts.status(local.id)).toMatchObject({ state: 'configured', detail: 'Local · localhost:11434' });
    const gw = await profiles.create('claude-custom', 'GW', { baseUrl: 'https://gw.example.com', models: 'm', endpointMode: 'local' });
    expect(profiles.get(gw.id).metered).toBe(true); // "local" on a remote URL still follows the metered rules
    expect((await accounts.status(gw.id)).details?.plan).toBe('Gateway (not a local address)');
    await expect(profiles.update(gw.id, { config: { endpointMode: 'free' } })).rejects.toThrow(/endpointMode/);
  });

  it('Sign out runs the CLI\'s own logout with the account env; Gemini has none', async () => {
    const { accounts, profiles } = setup();
    const sub = await profiles.create('claude-subscription', 'Work');
    expect(await accounts.login(sub.id, true)).toMatchObject({ file: '/fake/claude', args: CLAUDE_CLI.logoutArgs, assign: { CLAUDE_CONFIG_DIR: expect.stringContaining(sub.id) } });
    await expect(accounts.login('gemini', true)).rejects.toThrow(/no sign-out/);
  });
});

/**
 * IDX-364: real-shaped rate_limit_info fixtures (SDK 0.3.296 SDKRateLimitInfo: status, rateLimitType, utilization 0-1, resetsAt s,
 * overageStatus, isUsingOverage, plus unifiedWindows as seen in the parity fixture). The table pins the strict rule's host half:
 * what is remembered as a standing rejection, and what clears it.
 */
describe('IDX-364 rate_limit_info shapes: a rejection stands only while it is genuine', () => {
  const T0 = 1_791_840_000_000;
  const S = (ms: number) => Math.round(ms / 1000);
  const H = 3_600_000;
  const rej = (u: ReturnType<typeof mergeRateLimit>, id: string) => u?.windows.find((w) => w.id === id)?.status === 'rejected';
  const table: Array<[string, Record<string, unknown>, { rejected?: string; covered?: boolean; percent?: number }]> = [
    ['allowed with utilization', { status: 'allowed', rateLimitType: 'seven_day', utilization: 0.42, resetsAt: S(T0 + 24 * H) }, { percent: 42 }],
    ['allowed_warning at 85%', { status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 0.85, resetsAt: S(T0 + 24 * H) }, { percent: 85 }],
    ['rejected five_hour', { status: 'rejected', rateLimitType: 'five_hour', resetsAt: S(T0 + H) }, { rejected: 'five_hour' }],
    ['rejected seven_day', { status: 'rejected', rateLimitType: 'seven_day', utilization: 1, resetsAt: S(T0 + 24 * H) }, { rejected: 'seven_day', percent: 100 }],
    ['rejected seven_day_opus', { status: 'rejected', rateLimitType: 'seven_day_opus', resetsAt: S(T0 + 24 * H) }, { rejected: 'seven_day_opus' }],
    ['rejected but extra usage in use', { status: 'rejected', rateLimitType: 'seven_day', resetsAt: S(T0 + 24 * H), isUsingOverage: true, overageStatus: 'allowed' }, { rejected: 'seven_day', covered: true }],
    ['rejected but extra usage allowed', { status: 'rejected', rateLimitType: 'five_hour', resetsAt: S(T0 + H), overageStatus: 'allowed' }, { rejected: 'five_hour', covered: true }],
    ['overage allowed', { status: 'allowed', rateLimitType: 'overage', overageStatus: 'allowed', resetsAt: S(T0 + 24 * H) }, {}],
    ['99.6% (rounds to 100) and still allowed', { status: 'allowed', rateLimitType: 'seven_day', utilization: 0.996, resetsAt: S(T0 + 24 * H) }, { percent: 100 }],
    ['missing fields', { status: 'allowed' }, {}],
    ['rejected with no rateLimitType', { status: 'rejected', resetsAt: S(T0 + H) }, { rejected: 'usage' }],
  ];
  it.each(table)('%s', (_name, info, want) => {
    const u = mergeRateLimit(undefined, 'a', info, T0)!;
    expect(u.last).toMatchObject({ status: info.status, at: T0 });
    if (want.rejected) {
      expect(rej(u, want.rejected)).toBe(true);
      expect(u.windows.find((w) => w.id === want.rejected)?.covered ?? false).toBe(want.covered ?? false);
    } else expect(u.windows.some((w) => w.status === 'rejected')).toBe(false);
    if (want.percent !== undefined) expect(u.windows.find((w) => w.percent !== undefined)?.percent).toBe(want.percent);
  });
  it('keeps the raw last event (status, type, percent, reset, overage) for Diagnostics', () => {
    const u = mergeRateLimit(undefined, 'a', { status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 0.85, resetsAt: S(T0 + H), overageStatus: 'rejected', isUsingOverage: false }, T0)!;
    expect(u.last).toEqual({ status: 'allowed_warning', type: 'seven_day', percent: 85, resetsAt: T0 + H, overageStatus: 'rejected', isUsingOverage: false, at: T0 });
  });
  it('THE false positive: last week\'s rejected seven_day does not survive into the next week when a new report brings the new reset time', () => {
    const week1 = mergeRateLimit(undefined, 'a', { status: 'rejected', rateLimitType: 'seven_day', resetsAt: S(T0 + 3 * 24 * H) }, T0)!;
    const NEXT = T0 + 4 * 24 * H; // the old window ended; the CLI reports the new one on a five_hour event
    const week2 = mergeRateLimit(week1, 'a', { status: 'allowed', rateLimitType: 'five_hour', utilization: 0.1, resetsAt: S(NEXT + 5 * H), unifiedWindows: { seven_day: { utilization: 0.2, resetsAt: S(NEXT + 3 * 24 * H) } } }, NEXT)!;
    expect(rej(week2, 'seven_day')).toBe(false);
    expect(week2.windows.find((w) => w.id === 'seven_day')).toMatchObject({ percent: 20 });
  });
  it('a window with a new reset time is a new window: the old verdict does not carry over even before the old reset', () => {
    const old = mergeRateLimit(undefined, 'a', { status: 'rejected', rateLimitType: 'seven_day', resetsAt: S(T0 + 24 * H) }, T0)!;
    const next = mergeRateLimit(old, 'a', { status: 'allowed_warning', rateLimitType: 'five_hour', utilization: 0.5, resetsAt: S(T0 + 2 * H), unifiedWindows: { seven_day: { utilization: 0.9, resetsAt: S(T0 + 48 * H) } } }, T0 + 1000)!;
    expect(rej(next, 'seven_day')).toBe(false);
  });
  it('a model window (Opus) is cleared only by its own event or its reset, not by a Sonnet success', () => {
    const o = mergeRateLimit(undefined, 'a', { status: 'rejected', rateLimitType: 'seven_day_opus', resetsAt: S(T0 + 24 * H) }, T0)!;
    const s = mergeRateLimit(o, 'a', { status: 'allowed', rateLimitType: 'seven_day_sonnet', utilization: 0.1, resetsAt: S(T0 + 24 * H) }, T0 + 1)!;
    expect(rej(s, 'seven_day_opus')).toBe(true);
    const back = mergeRateLimit(s, 'a', { status: 'allowed', rateLimitType: 'seven_day_opus', utilization: 0.2, resetsAt: S(T0 + 24 * H) }, T0 + 2)!;
    expect(rej(back, 'seven_day_opus')).toBe(false);
  });
  it('a legacy stored report (rejected, no statusAt) still reads back; the renderer judges it', () => {
    expect(mergeRateLimit({ accountId: 'a', windows: [{ id: 'seven_day', status: 'rejected', resetsAt: T0 + H }], updatedAt: T0 }, 'a', { status: 'allowed', rateLimitType: 'five_hour', utilization: 0.1 }, T0 + 1)!.windows.find((w) => w.id === 'seven_day')?.status).toBeUndefined();
  });
});
