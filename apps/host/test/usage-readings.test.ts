import { describe, expect, it } from 'vitest';
import { USAGE_SAMPLES } from '@idx/protocol/config';
import { AccountUsage, UsageRecheckRow } from '@idx/protocol/schemas';
import { AccountService } from '../src/accounts/account-service.js';
import { AccountMetaStore, mergeRateLimit } from '../src/accounts/account-meta.js';
import { openDatabase } from '../src/db/database.js';
import { parseUsageReport } from '../src/usage/sdk-usage.js';
import { UsageMonitor } from '../src/usage/usage-monitor.js';
import { UsageSamples } from '../src/usage/usage-samples.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const T0 = Date.UTC(2026, 9, 31, 10, 0, 0);
const iso = (ms: number): string => new Date(ms).toISOString();
const report = (over: Record<string, unknown> = {}) => ({
  rate_limits_available: true,
  session: {}, subscription_type: 'max',
  rate_limits: { five_hour: { utilization: 41.5, resets_at: iso(T0 + 3_600_000) }, seven_day: { utilization: 12, resets_at: iso(T0 + 86_400_000) }, seven_day_opus: null },
  ...over,
});

describe('parseUsageReport (SDK get_usage answer)', () => {
  it('maps windows to the rate_limit_event shape; null figures stay out', () => {
    const r = parseUsageReport(report());
    expect(r).toEqual({ ok: true, info: { unifiedWindows: {
      five_hour: { utilization: 0.415, resetsAt: (T0 + 3_600_000) / 1000 },
      seven_day: { utilization: 0.12, resetsAt: (T0 + 86_400_000) / 1000 },
    } } });
  });
  it('not available on an API-key account; anything of another shape is failed (never 0)', () => {
    expect(parseUsageReport({ rate_limits_available: false, rate_limits: null })).toEqual({ ok: false, kind: 'not_available' });
    expect(parseUsageReport(undefined)).toEqual({ ok: false, kind: 'failed' });
    expect(parseUsageReport({ rate_limits_available: 'yes' })).toEqual({ ok: false, kind: 'failed' });
    expect(parseUsageReport({ rate_limits_available: true, rate_limits: null })).toEqual({ ok: false, kind: 'failed' });
    const empty = parseUsageReport({ rate_limits_available: true, rate_limits: { five_hour: { utilization: null, resets_at: null } } });
    expect(empty).toEqual({ ok: true, info: { unifiedWindows: {} } });
  });
  it('keeps the weekly bar and maps the credit codename, with dollars when the API sends them', () => {
    const creditAt = T0 + 5 * 86_400_000;
    const r = parseUsageReport(report({
      rate_limits: {
        seven_day: { utilization: 40, resets_at: iso(T0 + 86_400_000) },
        five_hour: { utilization: 12, resets_at: iso(T0 + 3_600_000) },
        iguana_necktie: { utilization: 94, resets_at: iso(creditAt), remaining: 15, limit: 250 },
      },
      extra_usage: { is_enabled: true, monthly_limit: 40, used_credits: 0, utilization: 0 },
    }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.info.unifiedWindows.seven_day).toEqual({ utilization: 0.4, resetsAt: (T0 + 86_400_000) / 1000 });
    expect(r.info.unifiedWindows.iguana_necktie).toMatchObject({ utilization: 0.94, left: 15, cap: 250 });
    expect(r.info.unifiedWindows.usage_credits).toEqual({ left: 40, cap: 40 });
    const merged = mergeRateLimit(undefined, 'a', r.info, T0)!;
    expect(merged.windows.map((w) => w.id)[0]).toBe('five_hour');
    expect(merged.windows.find((w) => w.id === 'iguana_necktie')).toMatchObject({ percent: 94, left: 15, cap: 250 });
  });
  it('IDX-1267: reads each model\'s weekly window and extra usage from inside rate_limits (the shape Claude answers today)', () => {
    // Shape of the answer read on this Mac on 21 Nov 2026 (figures changed): `seven_day_opus` null, the model window under `model_scoped`,
    // extra usage inside `rate_limits`, plus arrays and summary objects that are not windows.
    const at = iso(T0 + 2 * 86_400_000);
    const r = parseUsageReport(report({ rate_limits: {
      five_hour: null, seven_day: { utilization: 46, resets_at: at, limit_dollars: null }, seven_day_opus: null, seven_day_sonnet: null,
      extra_usage: { is_enabled: true, monthly_limit: 50, used_credits: 20, utilization: 40, currency: 'USD' },
      limits: [{ kind: 'weekly', percent: 46, resets_at: at }],
      model_scoped: [{ display_name: 'Fable', utilization: 20, resets_at: at }, { display_name: 'Opus', utilization: 5, resets_at: at }, { display_name: 'Broken' }],
      seven_day_breakdown: { rows: [] }, weekly_scoped_shares: [{ limit_index: 1 }],
    } }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.info.unifiedWindows).toEqual({
      seven_day: { utilization: 0.46, resetsAt: (T0 + 2 * 86_400_000) / 1000 },
      seven_day_model_fable: { utilization: 0.2, resetsAt: (T0 + 2 * 86_400_000) / 1000 },
      seven_day_opus: { utilization: 0.05, resetsAt: (T0 + 2 * 86_400_000) / 1000 },
      usage_credits: { left: 30, cap: 50 },
    });
    const merged = mergeRateLimit(undefined, 'a', r.info, T0)!;
    expect(merged.windows.find((w) => w.id === 'seven_day_model_fable')).toMatchObject({ percent: 20 });
  });
  it('IDX-1267: extra usage turned off is no row (not 0, not clutter)', () => {
    const r = parseUsageReport(report({ rate_limits: { seven_day: { utilization: 46 }, extra_usage: { is_enabled: false, monthly_limit: null, used_credits: null } } }));
    expect(r.ok && r.info.unifiedWindows.usage_credits).toBeFalsy();
  });
});

function rig(opts: { enabled?: boolean } = {}) {
  const db = openDatabase(':memory:');
  let now = T0;
  const logs: string[] = [];
  const samples = new UsageSamples({ db, now: () => now, enabled: () => opts.enabled !== false, log: (m) => { logs.push(m); } });
  const meta = new AccountMetaStore(mkdtempSync(join(tmpdir(), 'idx-meta-')));
  const profiles = { list: () => [{ id: 'a1' }, { id: 'g1' }], kind: (id: string) => (id === 'a1' ? 'claude-personal' : 'gemini-api-key') };
  const accounts = new AccountService({ profiles, now: () => now, meta, samples } as never);
  return { db, samples, accounts, logs, set: (t: number) => { now = t; }, now: () => now };
}

describe('usage samples (migration v39)', () => {
  it('stores one row per window, NULL for no figure, dedupes an identical figure inside the window, and honours the usage switch', () => {
    const r = rig();
    const w = [{ id: 'five_hour', percent: 40, resetsAt: T0 + 1000 }, { id: 'seven_day' }];
    expect(r.samples.record('a1', w, 'chat-event', T0)).toBe(1); // seven_day has nothing to store
    expect(r.samples.record('a1', w, 'chat-event', T0 + 5_000)).toBe(0); // same figure seconds later
    expect(r.samples.record('a1', w, 'sdk-usage', T0 + USAGE_SAMPLES.dedupeMs + 1)).toBe(1);
    expect(r.samples.record('a1', [{ id: 'five_hour', percent: 45, resetsAt: T0 + 1000 }], 'sdk-usage', T0 + 70_000)).toBe(1);
    const list = r.samples.list({ accountId: 'a1' });
    expect(list.map((s) => [s.windowId, s.percent, s.source, s.basis])).toEqual([
      ['five_hour', 40, 'chat-event', 'measured'], ['five_hour', 40, 'sdk-usage', 'measured'], ['five_hour', 45, 'sdk-usage', 'measured'],
    ]);
    expect(r.samples.list({ accountId: 'nobody' })).toEqual([]);
    const off = rig({ enabled: false });
    expect(off.samples.record('a1', w, 'chat-event', T0)).toBe(0);
  });
  it('prunes by age and resets', () => {
    const r = rig();
    r.samples.record('a1', [{ id: 'five_hour', percent: 1 }], 'chat-event', T0 - (USAGE_SAMPLES.keepDays + 1) * 86_400_000);
    r.samples.record('a1', [{ id: 'five_hour', percent: 2 }], 'chat-event', T0);
    expect(r.samples.prune()).toBe(1);
    expect(r.samples.reset()).toBe(1);
  });
});

describe('AccountService readings (IDX-747)', () => {
  it('a chat event stores the figures, a check (chat-event, measured, ok) and a history row', () => {
    const r = rig();
    const u = r.accounts.recordUsage('a1', { status: 'allowed', rateLimitType: 'five_hour', unifiedWindows: { five_hour: { utilization: 0.3, resetsAt: (T0 + 5000) / 1000 } } })!;
    expect(u.check).toEqual({ at: T0, source: 'chat-event', basis: 'measured', ok: true });
    expect(AccountUsage.safeParse(u).success).toBe(true);
    expect(r.samples.list().map((s) => s.percent)).toEqual([30]);
  });
  it('a failed check keeps the last figures and says why in plain words; with no figures it never invents a 0', () => {
    const r = rig();
    r.accounts.recordReading('a1', { unifiedWindows: { five_hour: { utilization: 0.5, resetsAt: (T0 + 9_000_000) / 1000 } } });
    r.set(T0 + 60_000);
    const failed = r.accounts.recordCheckFailure('a1', 'sdk-usage', 'rate_limited', T0 + 600_000);
    expect(failed.windows[0]).toMatchObject({ id: 'five_hour', percent: 50 });
    expect(failed.check).toMatchObject({ ok: false, at: T0 + 60_000, failure: { kind: 'rate_limited', message: USAGE_SAMPLES.copy.failure.rate_limited }, nextAt: T0 + 600_000 });
    const fresh = rig().accounts.recordCheckFailure('a1', 'sdk-usage', 'timeout');
    expect(fresh.windows).toEqual([]);
    expect(r.samples.list()).toHaveLength(1); // a failure writes no sample
  });
  it('ticket 1647: a reading whose reset time differs replaces a chat event\'s figure for that window (never kept beside it)', () => {
    const event = mergeRateLimit(undefined, 'a', { unifiedWindows: { seven_day: { utilization: 0.98, resetsAt: (T0 + 3_600_000) / 1000 } } }, T0)!;
    const reading = mergeRateLimit(event, 'a', { unifiedWindows: { seven_day: { utilization: 0.67, resetsAt: (T0 + 5 * 86_400_000) / 1000 } } }, T0 + 60_000)!;
    expect(reading.windows.find((w) => w.id === 'seven_day')).toMatchObject({ percent: 67, resetsAt: T0 + 5 * 86_400_000 });
  });

  it('ticket 1648: a reading drops a window it does not report when a chat event wrote it earlier (the other account\'s weekly figure), and replaces the ones it does', () => {
    const DAY = 86_400_000;
    // Account B's weekly window (100% used, resets in 2.5 h) was saved under account A by a mis-attributed chat event.
    const poisoned = mergeRateLimit(undefined, 'a', { status: 'rejected', rateLimitType: 'seven_day', utilization: 1, resetsAt: (T0 + 2.5 * 3_600_000) / 1000 }, T0 - 600_000)!;
    expect(poisoned.windows.find((w) => w.id === 'seven_day')).toMatchObject({ status: 'rejected' });
    // A's own reading: this week 57% (extra-usage window) and Fable 58%, resets Sunday; it carries no `seven_day`.
    const reading = mergeRateLimit(poisoned, 'a', { unifiedWindows: {
      seven_day_overage_included: { utilization: 0.57, resetsAt: (T0 + 3 * DAY) / 1000 },
      seven_day_model_fable: { utilization: 0.58, resetsAt: (T0 + 3 * DAY) / 1000 },
    } }, T0, { reading: true })!;
    expect(reading.windows.map((w) => w.id).sort()).toEqual(['seven_day_model_fable', 'seven_day_overage_included']);
    expect(reading.status).toBeUndefined();
    expect(reading.windows.every((w) => w.status === undefined)).toBe(true);
    // A reading that does report `seven_day` replaces it whole, even with no reset time of its own: nothing of B's carries over.
    const again = mergeRateLimit(poisoned, 'a', { unifiedWindows: { seven_day: { utilization: 0.69 } } }, T0, { reading: true })!;
    expect(again.windows.find((w) => w.id === 'seven_day')).toEqual({ id: 'seven_day', percent: 69, at: T0 });
    // A chat event (not a reading) never drops what it does not mention.
    const event = mergeRateLimit(poisoned, 'a', { unifiedWindows: { five_hour: { utilization: 0.1 } } }, T0)!;
    expect(event.windows.map((w) => w.id).sort()).toEqual(['five_hour', 'seven_day']);
  });

  it('mergeRateLimit carries the check across a later event merge', () => {
    const prev = { accountId: 'a1', windows: [], updatedAt: T0, check: { at: T0, source: 'sdk-usage' as const, basis: 'measured' as const, ok: true } };
    expect(mergeRateLimit(prev, 'a1', { status: 'allowed', rateLimitType: 'five_hour', utilization: 0.1 }, T0)?.check).toEqual(prev.check);
  });
});

function monitor(opts: { read?: (id: string) => Promise<unknown>; pollOn?: boolean; readable?: string[] }) {
  const r = rig();
  const sent: string[] = [];
  let calls = 0;
  const m = new UsageMonitor({
    now: r.now, log: () => undefined,
    readable: () => opts.readable ?? ['a1'],
    ...(opts.read ? { read: async (id: string) => { calls++; return opts.read!(id); }, readLive: async (id: string) => { calls++; return opts.read!(id); } } : {}),
    pollOn: () => opts.pollOn === true,
    accounts: { recordReading: (id, i) => r.accounts.recordReading(id, i), recordCheckFailure: (id, s, k, n) => r.accounts.recordCheckFailure(id, s, k, n), recordNextCheck: (id, n) => r.accounts.recordNextCheck(id, n), usageOf: (id) => r.accounts.usageOf(id) },
    broadcast: (u) => { sent.push(u.accountId); },
  });
  return { r, m, sent, calls: () => calls };
}

describe('UsageMonitor: Details opening (a fresh reading, no prompt)', () => {
  const D = USAGE_SAMPLES;
  const seed = (r: ReturnType<typeof rig>) => r.accounts.recordReading('a1', { unifiedWindows: { five_hour: { utilization: 0.2, resetsAt: (T0 + 9e6) / 1000 } } });
  it('a stale reading is read once; a second window opening Details right after reads nothing', async () => {
    const { r, m, calls } = monitor({ read: async () => report() });
    seed(r);
    r.set(T0 + D.detailsStaleAfterMs + 1);
    const first = await m.recheck('a1', 'details');
    const second = await m.recheck('a1', 'details');
    expect(first).toHaveLength(1);
    expect(second).toEqual([]);
    expect(calls()).toBe(1);
  });
  it('two windows asking at the same moment share one read', async () => {
    const { r, m, calls } = monitor({ read: async () => report() });
    seed(r);
    r.set(T0 + D.detailsStaleAfterMs + 1);
    await Promise.all([m.recheck('a1', 'details'), m.recheck('a1', 'details')]);
    expect(calls()).toBe(1);
  });
  it('a reading younger than the threshold is left alone', async () => {
    const { r, m, calls } = monitor({ read: async () => report() });
    seed(r);
    r.set(T0 + D.detailsStaleAfterMs - 1);
    expect(await m.recheck('a1', 'details')).toEqual([]);
    expect(calls()).toBe(0);
  });
  it('an agent that is off or not installed (not readable) is never read; no reader (the fake driver) leaves no trace', async () => {
    const off = monitor({ read: async () => report(), readable: [] });
    off.r.set(T0 + D.detailsStaleAfterMs + 1);
    expect(await off.m.recheck('a1', 'details')).toEqual([]);
    expect(off.calls()).toBe(0);
    const fake = monitor({});
    fake.r.set(T0 + D.detailsStaleAfterMs + 1);
    expect(await fake.m.recheck('a1', 'details')).toEqual([]);
    expect(fake.r.accounts.usageOf('a1')).toBeUndefined();
    const other = monitor({ read: async () => report() });
    expect(await other.m.recheck('g1', 'details')).toEqual([]);
    expect(other.calls()).toBe(0);
  });
  it('after a rate limit the gap doubles; a good read resets it', async () => {
    let fail = true;
    const { r, m, calls } = monitor({ read: async () => { if (fail) throw new Error('HTTP 429 Too Many Requests'); return report(); } });
    seed(r);
    let t = T0 + D.detailsStaleAfterMs + 1;
    r.set(t);
    expect((await m.recheck('a1', 'details'))[0]!.check.failure?.kind).toBe('rate_limited');
    r.set(t + D.detailsGapMs + 1); // one gap is not enough any more (it doubled)
    expect(await m.recheck('a1', 'details')).toEqual([]);
    expect(calls()).toBe(1);
    fail = false;
    t += 2 * D.detailsGapMs + 2;
    r.set(t);
    expect((await m.recheck('a1', 'details'))[0]!.ok).toBe(true);
    expect(calls()).toBe(2);
  });
});

describe('UsageMonitor', () => {
  it('Re-check reads, stores a sdk-usage sample, broadcasts, and returns a schema-valid row', async () => {
    const { r, m, sent } = monitor({ read: async () => report() });
    const rows = await m.recheck('a1');
    expect(rows).toHaveLength(1);
    expect(UsageRecheckRow.safeParse(rows[0]).success).toBe(true);
    expect(rows[0]).toMatchObject({ accountId: 'a1', ok: true });
    expect(rows[0]!.usage!.windows.map((w) => [w.id, w.percent])).toEqual([['five_hour', 42], ['seven_day', 12]]); // 41.5 rounds like the event path
    expect(sent).toEqual(['a1']);
    expect(r.samples.list().every((s) => s.source === 'sdk-usage')).toBe(true);
  });
  it('a second Re-check inside the gap does not read again; after it, it does', async () => {
    const { r, m, calls } = monitor({ read: async () => report() });
    await m.recheck('a1'); await m.recheck('a1');
    expect(calls()).toBe(1);
    r.set(T0 + USAGE_SAMPLES.recheckGapMs + 1);
    await m.recheck('a1');
    expect(calls()).toBe(2);
  });
  it('an account that is not Claude is answered without a trace', async () => {
    const { r, m } = monitor({ read: async () => report() });
    const [row] = await m.recheck('g1');
    expect(row).toMatchObject({ accountId: 'g1', ok: false, check: { failure: { kind: 'no_reader' } } });
    expect(r.accounts.usageOf('g1')).toBeUndefined();
  });
  it('failures: no reader, 429, timeout, a bad shape and an API-key account each get their plain reason, and old figures stay', async () => {
    const cases: Array<[string, () => Promise<unknown>, string]> = [
      ['429', () => Promise.reject(new Error('HTTP 429 Too Many Requests')), 'rate_limited'],
      ['timeout', () => Promise.reject(new Error('usage read timed out after 30000 ms')), 'timeout'],
      ['shape', () => Promise.resolve({ nope: 1 }), 'failed'],
      ['apikey', () => Promise.resolve({ rate_limits_available: false, rate_limits: null }), 'not_available'],
      ['sdk lacks the call', () => Promise.resolve(undefined), 'failed'],
    ];
    for (const [, read, kind] of cases) {
      const { r, m } = monitor({ read });
      r.accounts.recordReading('a1', { unifiedWindows: { five_hour: { utilization: 0.2, resetsAt: (T0 + 9e6) / 1000 } } });
      r.set(T0 + 60_000);
      const [row] = await m.recheck('a1');
      expect(row!.ok).toBe(false);
      expect(row!.check.failure?.kind).toBe(kind);
      expect(row!.usage!.windows[0]!.percent).toBe(20);
    }
    const none = monitor({});
    expect((await none.m.recheck('a1'))[0]!.check.failure?.kind).toBe('no_reader');
  });
  it('IDX-780: a reply refreshes once per minute; focus refreshes a reading older than 10 minutes; neither polls', async () => {
    const { r, m, calls } = monitor({ read: async () => report() });
    await m.afterReply('a1');
    await m.afterReply('a1');
    expect(calls()).toBe(1);
    await m.afterReply('g1');
    expect(calls()).toBe(1);
    r.set(T0 + USAGE_SAMPLES.replyRefreshGapMs + 1);
    await m.afterReply('a1');
    expect(calls()).toBe(2);
    r.accounts.recordReading('a1', { unifiedWindows: { five_hour: { utilization: 0.1, resetsAt: (T0 + 9e6) / 1000 } } });
    r.set(T0 + USAGE_SAMPLES.replyRefreshGapMs + 2);
    await m.onWindowFocus();
    expect(calls()).toBe(2);
    r.set(T0 + USAGE_SAMPLES.replyRefreshGapMs + USAGE_SAMPLES.focusRefreshAfterMs + 3);
    await m.onWindowFocus();
    expect(calls()).toBe(3);
  });
  it('no timer polls usage; start and tick never read an account', async () => {
    const { m, calls } = monitor({ read: async () => report(), pollOn: true });
    const timers: number[] = [];
    const orig = global.setInterval;
    global.setInterval = ((fn: TimerHandler, ms?: number) => { timers.push(ms ?? 0); return orig(fn, ms); }) as typeof setInterval;
    try {
      m.start();
      await m.tick();
      expect(calls()).toBe(0);
      expect(timers).toEqual([]);
    } finally {
      global.setInterval = orig;
      m.stop();
    }
  });
});

describe('IDX-747 P4: usage.eaters (what used it)', () => {
  it('lists chats by tokens and cost (NULL stays unknown), splits the weekly rise by tokens, and reports the rest as unassigned', async () => {
    const { UsageLedger } = await import('../src/usage/usage-ledger.js');
    const r = rig();
    const ledger = new UsageLedger({ db: r.db, now: r.now, settings: { get: () => ({}) }, exportDir: () => tmpdir(), log: () => undefined, account: () => ({ kind: 'claude-subscription', metered: false }) as never });
    const s = (id: string) => ({ id, kind: 'claude', projectId: 'p', profileId: 'a1', title: id });
    const part = (inp: number, out: number, cost = 0) => ({ type: 'usage', inputTokens: inp, outputTokens: out, costUsd: cost, durationMs: 1000, profileId: 'a1' }) as never;
    ledger.recordTurn(s('chatA'), 'm1', part(700, 100), T0 + 10 * 60_000);
    ledger.recordTurn(s('chatB'), 'm2', part(200, 0, 0.5), T0 + 20 * 60_000);
    const w = (percent: number, at: number) => r.samples.record('a1', [{ id: 'seven_day', percent, resetsAt: T0 + 86_400_000 }], 'chat-event', at);
    w(10, T0); w(20, T0 + 3_600_000); w(24, T0 + 2 * 3_600_000);
    const e = ledger.eaters(T0 - 1, r.samples);
    expect(e.rows.map((x) => x.sessionId)).toEqual(['chatA', 'chatB']);
    expect(e.rows[0]).toMatchObject({ tokens: 800, costUsd: null, accountId: 'a1' });
    expect(e.rows[0]!.sharePercent).toBeCloseTo(8);
    expect(e.rows[1]).toMatchObject({ tokens: 200, costUsd: 0.5 });
    expect(e.rows[1]!.sharePercent).toBeCloseTo(2);
    expect(e.unassigned).toEqual([{ accountId: 'a1', percent: 4 }]);
    expect(ledger.eaters(T0 - 1, undefined).rows.every((x) => x.sharePercent === null)).toBe(true);
    expect(() => import('@idx/protocol/observability').then((m) => m.UsageEaters.parse(e))).not.toThrow();
  });
});
