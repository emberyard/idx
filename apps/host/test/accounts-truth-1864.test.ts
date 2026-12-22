import { afterEach, describe, expect, it } from 'vitest';
import { LIMIT_CARD, MODELS, USAGE_SAMPLES } from '@idx/protocol/config';
import { AccountMetaStore } from '../src/accounts/account-meta.js';
import { AccountService, type AccountProbe } from '../src/accounts/account-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { LimitResumeService } from '../src/sessions/resume-at-reset.js';
import { SessionStore } from '../src/sessions/session-store.js';
import { UsageMonitor } from '../src/usage/usage-monitor.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';
import { makeTestEnv, sessionFixture, unlockedSecrets, type TestEnv } from './helpers.js';

let t: TestEnv | undefined;
let env: SessionEnv | undefined;
afterEach(async () => { t?.cleanup(); t = undefined; if (env) { await env.sessions.stopAll(); env.cleanup(); env = undefined; } });

describe('ticket 1864 (host)', () => {
  it('5: a reply counts for the account stamped on its usage row, not the account the chat is on now', () => {
    env = makeSessionEnv();
    const store = new SessionStore(env.deps.db);
    store.insertSession(sessionFixture({ id: 'moved', projectId: env.projectId, profileId: 'personal', lastEventAt: 5_001 }));
    const usage = (profileId: string) => ({ type: 'usage' as const, inputTokens: 1, outputTokens: 1, durationMs: 1, costUsd: null, totalCostUsd: null, totalTokens: 2, profileId });
    store.upsertMessage({ id: 'u1', sessionId: 'moved', role: 'user', ts: 1, parts: [{ type: 'text', text: 'hi' }] });
    store.upsertMessage({ id: 'a1', sessionId: 'moved', role: 'assistant', ts: 5_000, parts: [{ type: 'text', text: 'done' }] });
    store.upsertMessage({ id: 'r1', sessionId: 'moved', role: 'system', ts: 5_001, parts: [usage('other')] });
    expect(store.lastAnswerAt('personal')).toBeUndefined();
    expect(store.lastAnswerAt('other')).toBe(5_000);
    expect(store.lastAnswerAt('other', 4_000)).toBe(5_000);
    expect(store.lastAnswerAt('other', 6_000)).toBeUndefined();
  });

  it('5: an account at its limit does not search the stored replies again on every read', async () => {
    t = makeTestEnv();
    const profiles = new ProfileService(t.deps, unlockedSecrets(t.deps));
    const meta = new AccountMetaStore(t.root);
    const asked: number[] = [];
    let now = 8_000;
    meta.patch('personal', { usage: { accountId: 'personal', status: 'rejected', current: 'seven_day', windows: [{ id: 'seven_day', percent: 100, resetsAt: 9_999_999_000, status: 'rejected', statusAt: 5_000 }], updatedAt: 5_000 } });
    const accounts = new AccountService({ profiles, now: () => now, meta, claudePath: async () => '', geminiPath: async () => '', lastAnswerAt: (_id, since) => { asked.push(since); return undefined; } });
    accounts.usage(); accounts.usage(); accounts.usage();
    expect(asked).toEqual([5_000]);
    now += USAGE_SAMPLES.focusRefreshAfterMs;
    accounts.usage();
    expect(asked).toHaveLength(2);
  });

  it('9: a sign-in done outside the app is noticed when the window comes forward', async () => {
    let reads = 0;
    const monitor = new UsageMonitor({
      now: () => 10_000_000, log: () => undefined, readable: () => ['a'],
      read: async () => { reads += 1; return { rate_limits_available: false }; },
      signedOut: async (_id, fresh) => !fresh, // the remembered check says signed out, a fresh one says signed in
      accounts: { recordReading: () => undefined, recordNextCheck: () => undefined, usageOf: () => undefined, recordCheckFailure: (id) => ({ accountId: id, windows: [], updatedAt: 1 }) },
      broadcast: () => undefined,
    });
    await monitor.onWindowFocus();
    expect(reads).toBe(1);
  });

  it('7: DeepSeek is not signed in by a Gemini key', async () => {
    t = makeTestEnv();
    const profiles = new ProfileService(t.deps, unlockedSecrets(t.deps));
    const run = (hostEnv: Record<string, string>, has: boolean) => new AccountService({ profiles, now: () => 1, env: hostEnv, home: '/nohome', exists: async () => has, claudePath: async () => '', geminiPath: async () => '' }).status('dsh');
    expect(await run({ GEMINI_API_KEY: 'x' }, false)).toMatchObject({ state: 'unknown', detail: expect.stringContaining('Could not check') });
    expect(await run({ DEEPSEEK_API_KEY: 'x' }, false)).toMatchObject({ state: 'configured' });
    expect(await run({}, true)).toMatchObject({ state: 'configured' });
  });

  it('9: a signed-out account says so and is not polled; a reply or Re-check looks again', async () => {
    let out = true;
    let reads = 0;
    const failures: string[] = [];
    const monitor = new UsageMonitor({
      now: () => 10_000_000, log: () => undefined, readable: () => ['a'],
      read: async () => { reads += 1; return { rate_limits_available: false }; },
      signedOut: async () => out,
      accounts: {
        recordReading: () => undefined, recordNextCheck: () => undefined, usageOf: () => undefined,
        recordCheckFailure: (id, source, kind) => { failures.push(kind); return { accountId: id, windows: [], updatedAt: 1, check: { at: 1, source, basis: 'measured', ok: false, failure: { kind, message: USAGE_SAMPLES.copy.failure[kind]! } } }; },
      },
      broadcast: () => undefined,
    });
    await monitor.onWindowFocus();
    expect(reads).toBe(0);
    expect(failures).toEqual(['signed_out']);
    out = false;
    await monitor.recheck('a');
    expect(reads).toBe(1);
    expect(failures.at(-1)).toBe('not_available');
  });

  it('9: "no plan limits" from an account nobody is signed in to reads as signed out', async () => {
    const failures: string[] = [];
    const monitor = new UsageMonitor({
      now: () => 1, log: () => undefined, readable: () => ['a'],
      read: async () => ({ rate_limits_available: false }),
      signedOut: async (_id, fresh) => fresh,
      accounts: { recordReading: () => undefined, recordNextCheck: () => undefined, usageOf: () => undefined, recordCheckFailure: (_i, _s, kind) => { failures.push(kind); return { accountId: 'a', windows: [], updatedAt: 1 }; } },
      broadcast: () => undefined,
    });
    await monitor.recheck('a');
    expect(failures).toEqual(['signed_out']);
  });

  it('10: room before the reset time sends the waiting chat once', async () => {
    t = makeTestEnv();
    const profiles = new ProfileService(t.deps, unlockedSecrets(t.deps));
    const sent: string[] = [];
    const chat = sessionFixture({ profileId: 'personal' });
    const resume = new LimitResumeService({ db: t.deps.db, now: t.deps.now, log: () => undefined, session: () => chat, pendingApprovals: () => 0, send: async (id) => { sent.push(id); }, autoOn: () => true, changed: () => undefined });
    const accounts = new AccountService({ profiles, now: t.deps.now, meta: new AccountMetaStore(t.root), claudePath: async () => '', geminiPath: async () => '', roomAgain: (id) => { resume.roomAgain(id); } });
    const resetsAt = t.deps.now() + 3 * 3_600_000;
    accounts.recordUsage('personal', { status: 'rejected', rateLimitType: 'five_hour', utilization: 1, resetsAt: resetsAt / 1000 });
    resume.limitHit(chat.id, { resetsAt, ts: t.deps.now() });
    t.tick(1_000);
    const reading = { unifiedWindows: { five_hour: { utilization: 0, resetsAt: (resetsAt + 3_600_000) / 1000 } } };
    accounts.recordReading('personal', reading);
    expect(sent).toEqual([chat.id]);
    // The continue hits the same limit again: it waits, and the same reset time is not sent early twice.
    accounts.recordUsage('personal', { status: 'rejected', rateLimitType: 'five_hour', utilization: 1, resetsAt: (resetsAt + 3_600_000) / 1000 });
    resume.limitHit(chat.id, { resetsAt: resetsAt + 3_600_000, ts: t.deps.now() });
    accounts.recordReading('personal', { unifiedWindows: { five_hour: { utilization: 0, resetsAt: (resetsAt + 7_200_000) / 1000 } } });
    expect(sent.length).toBeLessThanOrEqual(LIMIT_CARD.resume.maxTries);
    const before = sent.length;
    accounts.recordReading('personal', reading);
    expect(sent.length).toBe(before);
  });

  it('11: a Claude list read with another CLI version is read again', async () => {
    t = makeTestEnv();
    const profiles = new ProfileService(t.deps, unlockedSecrets(t.deps));
    const sub = await profiles.create('claude-subscription', 'Work');
    let probes = 0;
    let version = '2.1.1';
    let defaults = 0;
    const probe: AccountProbe = async () => { probes += 1; return { models: [{ value: `m${probes}`, displayName: 'M', description: '', supportsAutoMode: false }] }; };
    const accounts = new AccountService({ profiles, now: t.deps.now, meta: new AccountMetaStore(t.root), probe, claudePath: async () => '', geminiPath: async () => '', claudeVersion: async () => version, refreshDefaultModels: async () => { defaults += 1; } });
    await accounts.warm([sub.id, 'personal']);
    await accounts.warm([sub.id]);
    expect(probes).toBe(1);
    version = '2.1.2';
    await accounts.warm([sub.id]);
    expect(probes).toBe(2);
    expect(defaults).toBe(1);
  });

  it('11: the built-in account\'s shared list is read again after a CLI update', async () => {
    let version = '1.0.0';
    let probes = 0;
    env = makeSessionEnv({ claudeVersion: async () => version, modelProbe: async () => { probes += 1; return [{ value: MODELS.defaultAlias, displayName: `v${probes}`, description: '', supportsAutoMode: false }]; } });
    await env.sessions.refreshModelsIfStale();
    await env.sessions.refreshModelsIfStale();
    expect(probes).toBe(1);
    version = '1.0.1';
    expect((await env.sessions.refreshModelsIfStale())[0]!.displayName).toBe('v2');
  });
});
