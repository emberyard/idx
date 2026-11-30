import { afterEach, describe, expect, it } from 'vitest';
import { ACCOUNTS, MODELS } from '@idx/protocol/config';
import type { ModelInfo } from '@idx/protocol/schemas';
import { AccountMetaStore } from '../src/accounts/account-meta.js';
import { AccountService } from '../src/accounts/account-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

type Deps = ConstructorParameters<typeof AccountService>[0];
const row = (value: string): ModelInfo => ({ value, displayName: value });
const GROK_ID = ACCOUNTS.defaultIds.grok;
const CURSOR_ID = ACCOUNTS.defaultIds.cursor;
const settle = async (f: () => boolean) => { for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 5)); };

/** IDX-532: Grok and Cursor lists are preloaded by a promptless probe, remembered per account, refreshed in the background. */
describe('IDX-532 Grok / Cursor model lists: preload, cache, refresh', () => {
  let t: TestEnv;
  afterEach(() => { t?.cleanup(); });
  const setup = (o: Partial<Deps> = {}) => {
    t = makeTestEnv();
    const profiles = new ProfileService(t.deps, unlockedSecrets(t.deps));
    const meta = new AccountMetaStore(t.root);
    let clock = 10_000;
    const accounts = new AccountService({
      profiles, now: () => clock, meta, claudePath: async () => '/fake/claude', geminiPath: async () => '/fake/gemini',
      env: { PATH: '/bin' }, readText: async () => { throw new Error('absent'); }, ...o,
    });
    return { accounts, meta, tick: (ms: number) => { clock += ms; } };
  };

  it('a brand-new account has no list: the first call waits for the probe and returns the real list (no "No models listed")', async () => {
    let calls = 0;
    const { accounts } = setup({ grokProbe: async () => { calls++; return { models: [row('grok-x'), row('grok-y')] }; } });
    const r = await accounts.models(GROK_ID);
    expect(r.models.map((m) => m.value)).toEqual(['grok-x', 'grok-y']);
    expect(r).toMatchObject({ source: 'acp' });
    expect(r.stale).toBeUndefined();
    expect(r.refreshing).toBeUndefined();
    expect(calls).toBe(1);
    await accounts.models(GROK_ID);
    expect(calls).toBe(1); // fresh: served from the cache
  });

  it('Cursor: models and modes are remembered together', async () => {
    const { accounts } = setup({ cursorProbe: async () => ({ models: [row('composer-2.5[fast=true]')], modes: ['agent', 'plan', 'ask'] }) });
    const r = await accounts.models(CURSOR_ID);
    expect(r.models.map((m) => m.value)).toEqual(['composer-2.5[fast=true]']);
    expect(r.modes).toEqual(['agent', 'plan', 'ask']);
  });

  it('stale list: answered at once, marked stale + refreshing, one shared background probe swaps in the new list', async () => {
    let gen = 1;
    let release: () => void = () => undefined;
    let gate: Promise<void> = Promise.resolve();
    let calls = 0;
    const { accounts, tick } = setup({ grokProbe: async () => { calls++; await gate; return { models: [row(`g-${gen}`)] }; } });
    await accounts.models(GROK_ID);
    tick(ACCOUNTS.usage.modelsTtlMs + 1);
    gen = 2;
    gate = new Promise((r) => { release = r; });
    const a = await accounts.models(GROK_ID);
    expect(a.models.map((m) => m.value)).toEqual(['g-1']);
    expect(a).toMatchObject({ stale: true, refreshing: true });
    expect(a.at).toBeTypeOf('number');
    await accounts.models(GROK_ID);
    await settle(() => calls === 2);
    expect(calls).toBe(2); // not one probe per menu open
    release();
    await settle(() => !accounts.probing(GROK_ID));
    const b = await accounts.models(GROK_ID);
    expect(b.models.map((m) => m.value)).toEqual(['g-2']);
    expect(b.stale).toBeUndefined();
    expect(b.refreshing).toBeUndefined();
  });

  it('a failed refresh keeps the old list, says it is stale and why, and is not retried for every menu open', async () => {
    let fail = false;
    let calls = 0;
    const { accounts, tick } = setup({ cursorProbe: async () => { calls++; if (fail) throw new Error('Cursor timed out'); return { models: [row('m-1')], modes: [] }; } });
    await accounts.models(CURSOR_ID);
    tick(ACCOUNTS.usage.modelsTtlMs + 1);
    fail = true;
    await accounts.models(CURSOR_ID); // starts the refresh
    await settle(() => !accounts.probing(CURSOR_ID));
    const r = await accounts.models(CURSOR_ID);
    expect(r.models.map((m) => m.value)).toEqual(['m-1']);
    expect(r).toMatchObject({ stale: true, detail: 'Cursor timed out' });
    expect(r.refreshing).toBeUndefined();
    await accounts.models(CURSOR_ID);
    expect(calls).toBe(2); // within the retry window
    tick(MODELS.probeRetryMs + 1);
    await accounts.models(CURSOR_ID);
    await settle(() => calls === 3);
    expect(calls).toBe(3);
  });

  it('a probe that fails with no list says why instead of "No models listed"', async () => {
    const { accounts } = setup({ grokProbe: async () => { throw new Error('Grok is not signed in'); } });
    const r = await accounts.models(GROK_ID);
    expect(r).toMatchObject({ models: [], source: 'none', detail: 'Grok is not signed in' });
  });

  it('a CLI that answers with no models at all is reported as really empty (no detail)', async () => {
    const { accounts } = setup({ cursorProbe: async () => ({ models: [], modes: [] }) });
    const r = await accounts.models(CURSOR_ID);
    expect(r).toEqual({ models: [], source: 'acp' });
  });

  it('a missing or signed-out CLI is not started: the reason is the answer', async () => {
    let probed = 0;
    const { accounts } = setup({
      grokProbe: async () => { probed++; return { models: [row('x')] }; },
      grokCheck: async () => ({ found: true, auth: 'none', version: '1.0.67' }),
      cursorProbe: async () => { probed++; return { models: [row('x')], modes: [] }; },
      cursorCheck: async () => ({ found: false, error: 'cursor-agent is not installed' }),
    });
    expect((await accounts.models(GROK_ID)).detail).toMatch(/sign in/i);
    expect((await accounts.models(CURSOR_ID)).detail).toBe('cursor-agent is not installed');
    expect(probed).toBe(0);
  });

  it('with no probe wired (older host, tests) the old words stay', async () => {
    const { accounts } = setup();
    expect((await accounts.models(GROK_ID)).detail).toBe('Grok lists its models when a chat starts');
    expect((await accounts.models(CURSOR_ID)).detail).toBe('Cursor lists its models once a chat is open');
  });

  it('warm(): probes a Grok / Cursor account with no list once at start; a changed CLI version refreshes a fresh list and marks it stale until then', async () => {
    let version = '1.0.67';
    let calls = 0;
    let release: () => void = () => undefined;
    let gate: Promise<void> = Promise.resolve();
    const { accounts } = setup({
      grokCheck: async () => ({ found: true, auth: 'cached', version }),
      grokProbe: async () => { calls++; await gate; return { models: [row(`v-${version}`)] }; },
    });
    await accounts.warm([GROK_ID]);
    expect(calls).toBe(1);
    await accounts.warm([GROK_ID]);
    expect(calls).toBe(1); // fresh, same version
    version = '1.0.68';
    gate = new Promise((r) => { release = r; });
    const warming = accounts.warm([GROK_ID]);
    await settle(() => accounts.probing(GROK_ID));
    const during = await accounts.models(GROK_ID);
    expect(during).toMatchObject({ stale: true, refreshing: true });
    expect(during.models.map((m) => m.value)).toEqual(['v-1.0.67']);
    release();
    await warming;
    const after = await accounts.models(GROK_ID);
    expect(after.models.map((m) => m.value)).toEqual(['v-1.0.68']);
    expect(after.stale).toBeUndefined();
  });

  it('a list a running chat reported counts too (no probe needed while it is fresh), and keeps the probe\'s CLI version', async () => {
    let calls = 0;
    const { accounts, meta } = setup({ cursorCheck: async () => ({ found: true, signedIn: true, version: '2026.10.22' }), cursorProbe: async () => { calls++; return { models: [row('p')], modes: ['agent'] }; } });
    await accounts.models(CURSOR_ID);
    accounts.recordModels(CURSOR_ID, [row('from-chat')], 'acp');
    expect(meta.get(CURSOR_ID).models?.cliVersion).toBe('2026.10.22');
    expect((await accounts.models(CURSOR_ID)).models.map((m) => m.value)).toEqual(['from-chat']);
    expect(calls).toBe(1);
  });
});

/** IDX-1270: an agent's list is only ever its own; Antigravity shows what its chat view last reported on that account. */
describe('IDX-1270 DeepSeek Harness and Antigravity lists', () => {
  let t: TestEnv;
  afterEach(() => { t?.cleanup(); });
  const setup = (o: Partial<Deps> = {}) => {
    t = makeTestEnv();
    const profiles = new ProfileService(t.deps, unlockedSecrets(t.deps));
    const meta = new AccountMetaStore(t.root);
    const accounts = new AccountService({
      profiles, now: () => 10_000, meta, claudePath: async () => '/fake/claude', geminiPath: async () => '/fake/gemini',
      env: { PATH: '/bin' }, readText: async () => { throw new Error('absent'); }, ...o,
    });
    return { accounts, meta, profiles };
  };

  it('DeepSeek Harness never runs the Claude probe and ignores a Claude list left on its account', async () => {
    let claudeCalls = 0;
    const { accounts, meta } = setup({ probe: async () => { claudeCalls++; return { models: [{ value: 'opus', displayName: 'Opus', description: '', supportsAutoMode: false }] }; } });
    const DSH = ACCOUNTS.defaultIds.dsh;
    meta.patch(DSH, { models: { list: [row('opus'), row('sonnet')], source: 'cli', at: 10_000, v: ACCOUNTS.usage.modelsSchema } });
    const r = await accounts.models(DSH);
    expect(r.models).toEqual([]);
    expect(r.source).toBe('none');
    expect(r.detail).toMatch(/DeepSeek Harness/);
    expect(claudeCalls).toBe(0);
    accounts.recordModels(DSH, [row('deepseek-v4-pro')], 'acp');
    expect((await accounts.models(DSH)).models.map((m) => m.value)).toEqual(['deepseek-v4-pro']);
  });

  it('Antigravity: nothing is started; the list its last chat-view chat reported on this account is shown', async () => {
    const { accounts } = setup();
    const AGY = ACCOUNTS.antigravityDefaultId;
    const before = await accounts.models(AGY);
    expect(before).toMatchObject({ models: [], source: 'none' });
    accounts.recordModels(AGY, [row('gemini-3.8-flash-high'), row('claude-sonnet-4-6')], 'acp', ['default', 'plan']);
    const after = await accounts.models(AGY);
    expect(after.models.map((m) => m.value)).toEqual(['gemini-3.8-flash-high', 'claude-sonnet-4-6']);
    expect(after).toMatchObject({ source: 'acp', modes: ['default', 'plan'] });
  });
});

/** The Antigravity list is what `agy models` prints for that sign-in, read once and remembered; nothing from config is added. */
describe('Antigravity account model list', () => {
  let t: TestEnv;
  afterEach(() => { t?.cleanup(); });
  it('reads `agy models` under the account, caches it, and offers only what it printed', async () => {
    t = makeTestEnv();
    const profiles = new ProfileService(t.deps, unlockedSecrets(t.deps));
    const meta = new AccountMetaStore(t.root);
    let runs = 0;
    const accounts = new AccountService({
      profiles, now: () => 10_000, meta, claudePath: async () => '/fake/claude', geminiPath: async () => '/fake/gemini', agyPath: async () => '/fake/agy',
      env: { PATH: '/bin' }, readText: async () => { throw new Error('absent'); },
      run: async (_file, args) => { runs++; expect(args).toEqual(['models']); return { code: 0, stdout: 'Fetching available models...\nflash-high\tFlash (High)\nflash-low\tFlash (Low)\n', stderr: '', ms: 1 } as never; },
    });
    const id = ACCOUNTS.antigravityDefaultId;
    const r = await accounts.models(id);
    expect(r.models.map((m) => [m.value, m.displayName])).toEqual([['flash-high', 'Flash (High)'], ['flash-low', 'Flash (Low)']]);
    await accounts.models(id);
    expect(runs).toBe(1);
  });
});
