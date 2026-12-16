import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { USAGE_READERS } from '@idx/protocol/config';
import { parseAgyUsage, read as readAgy } from './agy.js';
import { cursorCookie, cursorSessionHttp, parseCursorPeriod, parseCursorSummary, read as readCursor } from './cursor.js';
import { parseGrokBilling, read as readGrok } from './grok.js';
import type { CliRun } from './types.js';

const fixture = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures/agy-1.4.12-usage.json'), 'utf8');
const NOW = 1_762_000_000_000;

const ok = (stdout: string): CliRun => async (_bin, args) => (
  args[0] === '--version' ? { code: 0, stdout: '1.4.12\n', stderr: '', timedOut: false } : { code: 0, stdout, stderr: '', timedOut: false }
);

describe('agy usage reader (fixture agy 1.4.12)', () => {
  it('turns remaining fractions into used percent and reset times', async () => {
    const got = await readAgy({ run: ok(fixture), now: NOW });
    expect(got).toEqual([{
      source: 'agy /usage',
      measuredAt: NOW,
      quality: 'measured',
      windows: [
        { name: 'Gemini Models · weekly', id: 'gemini_models_weekly', usedPct: 0, resetsAt: Date.parse('2026-11-07T17:46:12Z') },
        { name: 'Gemini Models · 5-hour', id: 'gemini_models_5h', usedPct: 0, resetsAt: Date.parse('2026-10-31T22:46:12Z') },
        { name: 'Claude and GPT models · weekly', id: 'claude_and_gpt_models_weekly', usedPct: 46.1, resetsAt: Date.parse('2026-11-01T23:57:23Z') },
        { name: 'Claude and GPT models · 5-hour', id: 'claude_and_gpt_models_5h', usedPct: 0, resetsAt: Date.parse('2026-10-31T22:46:12Z') },
      ],
    }]);
    expect(USAGE_READERS.agy.args).toEqual(['-p', '/usage', '--output-format', 'json', '--print-timeout', '10s']);
    expect(USAGE_READERS.timeoutMs).toBe(10_000);
  });

  it('rejects a shape that is not the usage command', () => {
    expect(parseAgyUsage('{"status":"SUCCESS"}', NOW)).toEqual({ error: 'Antigravity usage output was not the expected shape.' });
    expect(parseAgyUsage('not json', NOW)).toEqual({ error: 'Antigravity usage output was not JSON.' });
    const badFraction = JSON.parse(fixture) as { command: { data: { groups: Array<{ buckets: Array<{ remaining_fraction: number }> }> } } };
    badFraction.command.data.groups[0]!.buckets[0]!.remaining_fraction = 2;
    expect(parseAgyUsage(JSON.stringify(badFraction), NOW)).toEqual({ error: 'Antigravity usage output was not the expected shape.' });
    const renamed = JSON.parse(fixture) as { command: { name: string } };
    renamed.command.name = 'models';
    expect(parseAgyUsage(JSON.stringify(renamed), NOW)).toEqual({ error: 'Antigravity usage output was not the expected shape.' });
  });

  it('says why a run failed, without keeping an address', async () => {
    const timed: CliRun = async () => ({ code: null, stdout: '', stderr: '', timedOut: true });
    expect(await readAgy({ run: timed, now: NOW })).toEqual({ error: 'Antigravity did not answer within 10 seconds.' });
    const missing: CliRun = async () => ({ code: null, stdout: '', stderr: '', timedOut: false, error: 'not-found' });
    expect(await readAgy({ run: missing, now: NOW })).toEqual({ error: 'Antigravity CLI was not found.' });
    const failed: CliRun = async (_bin, args) => (
      args[0] === '--version'
        ? { code: 0, stdout: '1.4.12', stderr: '', timedOut: false }
        : { code: 1, stdout: '', stderr: 'sign in as person@example.com', timedOut: false }
    );
    expect(await readAgy({ run: failed, now: NOW })).toEqual({ error: 'Antigravity usage failed. sign in as [email]' });
  });
});

describe('grok billing reader (captured grok 1.0.70)', () => {
  const body = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures/grok-1.0.70-billing.json'), 'utf8')) as unknown;
  const fetch = async (url: string) => ({ status: url.includes('format=credits') ? 200 : 500, body });
  it('maps the weekly percent and the period end, and does not call the second view', async () => {
    const urls: string[] = [];
    const got = await readGrok({
      now: NOW,
      readAuth: () => ({ 'https://auth.x.ai::x': { key: 'token-value' } }),
      fetch: async (url) => { urls.push(url); return fetch(url); },
    });
    expect(urls).toEqual(['https://cli-chat-proxy.grok.com/v1/billing?format=credits']);
    expect(got).toEqual([{
      source: 'grok billing', measuredAt: NOW, quality: 'measured',
      windows: [{ name: 'Weekly limit', id: 'weekly', usedPct: 79, resetsAt: Date.parse('2026-11-06T08:52:02.866+00:00') }],
    }]);
  });
  it('IDX-1743: an expired saved token is not "refused": no call, and it says Grok renews it', async () => {
    let calls = 0;
    const counting = async () => { calls += 1; return { status: 401, body: {} }; };
    const old = { 'https://auth.x.ai::x': { key: 'token-value', expires_at: new Date(NOW - 60_000).toISOString() } };
    expect(await readGrok({ now: NOW, readAuth: () => old, fetch: counting })).toEqual({ error: USAGE_READERS.grok.stale });
    expect(calls).toBe(0);
    expect(USAGE_READERS.grok.stale).not.toMatch(/refused|not signed in|signed out/i);
    const fresh = { 'https://auth.x.ai::x': { key: 'token-value', expires_at: new Date(NOW + 60_000).toISOString() } };
    expect(await readGrok({ now: NOW, readAuth: () => fresh, fetch: counting })).toEqual({ error: USAGE_READERS.grok.unauthorized });
    expect(USAGE_READERS.cursor.expired).not.toMatch(/login|not signed in|signed out/i);
  });
  it('rejects a shape that is not the billing config', () => {
    expect(parseGrokBilling({ status: 'ok' }, NOW)).toEqual({ error: 'shape' });
    expect(parseGrokBilling({ config: { creditUsagePercent: 200, currentPeriod: { type: 'USAGE_PERIOD_TYPE_WEEKLY' } } }, NOW)).toEqual({ error: 'shape' });
  });
});

describe('cursor usage reader (Orca public shapes and the 21 Nov 2026 live shapes, no network)', () => {
  const fx = (name: string) => JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), `fixtures/${name}`), 'utf8')) as unknown;
  const summary = fx('cursor-usage-summary-unified-ultra.json');
  const period = fx('cursor-current-period-unified-ultra.json');
  const liveSummary = fx('cursor-usage-summary-2026-11-21.json');
  const livePeriod = fx('cursor-current-period-2026-11-21.json');
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const jwt = (claims: Record<string, unknown>) => `${b64({ alg: 'none' })}.${b64(claims)}.sig`;
  const TOKEN = jwt({ sub: 'auth0|user_1', exp: NOW / 1000 + 3600 });
  const answer = (sum: unknown, per: unknown) => ({
    get: async () => ({ status: 200, body: sum }),
    post: async () => ({ status: 200, body: per }),
  });

  it('a unified plan with a zero summary uses the current-period pools', async () => {
    const got = await readCursor({ now: NOW, readAuth: () => ({ accessToken: TOKEN }), http: answer(summary, period) });
    expect(got).toEqual([{
      source: 'cursor usage', measuredAt: NOW, quality: 'measured', plan: 'unified_ultra',
      windows: [
        { name: 'Plan', id: 'plan_weekly', usedPct: 1.1, resetsAt: Date.parse('2026-10-25T06:32:13.504Z') },
        { name: 'Cursor Models', id: 'cursor_models_weekly', usedPct: 1.1, resetsAt: Date.parse('2026-10-25T06:32:13.504Z') },
        { name: 'Other Models', id: 'other_models_weekly', usedPct: 0, resetsAt: Date.parse('2026-10-25T06:32:13.504Z') },
      ],
    }]);
  });

  it('reads the live shape: millisecond-string cycle end and no Other Models pool', async () => {
    const got = await readCursor({ now: NOW, readAuth: () => ({}), allowKeychain: true, readKeychain: async () => TOKEN, http: answer(liveSummary, livePeriod) });
    expect(got).toEqual([{
      source: 'cursor usage', measuredAt: NOW, quality: 'measured', plan: 'unified_ultra',
      windows: [
        { name: 'Plan', id: 'plan_weekly', usedPct: 0.2, resetsAt: 1_795_704_800_000 },
        { name: 'Cursor Models', id: 'cursor_models_weekly', usedPct: 0.2, resetsAt: 1_795_704_800_000 },
      ],
    }]);
  });

  it('a non-unified plan reads the summary alone, with used / limit and on-demand', async () => {
    let posts = 0;
    const body = {
      membershipType: 'pro', billingCycleEnd: '2026-12-01T00:00:00.000Z',
      individualUsage: { plan: { enabled: true, used: 250, limit: 1000, autoPercentUsed: 20, apiPercentUsed: 5 }, onDemand: { enabled: true, used: 3, limit: 12 } },
    };
    const got = await readCursor({ now: NOW, readAuth: () => ({ accessToken: TOKEN }), http: { get: async () => ({ status: 200, body }), post: async () => { posts += 1; return { status: 200, body: {} }; } } });
    const end = Date.parse('2026-12-01T00:00:00.000Z');
    expect(posts).toBe(0);
    expect(got).toEqual([{
      source: 'cursor usage', measuredAt: NOW, quality: 'measured', plan: 'pro',
      windows: [
        { name: 'Plan', id: 'plan_weekly', usedPct: 25, resetsAt: end },
        { name: 'Cursor Models', id: 'cursor_models_weekly', usedPct: 20, resetsAt: end },
        { name: 'Other Models', id: 'other_models_weekly', usedPct: 5, resetsAt: end },
        { name: 'On-demand', id: 'on_demand', usedPct: 25, resetsAt: end },
      ],
    }]);
  });

  it('sends the cookie the dashboard accepts, with its own Origin and Referer, and only reads', async () => {
    const seen: { url: string; method: string; headers: Record<string, string>; body?: unknown }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      seen.push({ url, method: String(init.method), headers: init.headers as Record<string, string>, body: init.body });
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    const http = cursorSessionHttp(fake);
    await http.get('https://cursor.com/api/usage-summary', TOKEN);
    await http.post('https://cursor.com/api/dashboard/get-current-period-usage', TOKEN);
    expect(cursorCookie(TOKEN)).toBe(`WorkosCursorSessionToken=auth0%7Cuser_1%3A%3A${TOKEN}`);
    for (const r of seen) {
      expect(r.headers.Cookie).toBe(cursorCookie(TOKEN));
      expect(r.headers.Origin).toBe('https://cursor.com');
      expect(r.headers.Referer).toBe('https://cursor.com/dashboard');
    }
    expect(seen.map((r) => r.method)).toEqual(['GET', 'POST']);
    expect(seen[1]?.body).toBe('{}');
  });

  it('refuses a token that is not a JWT, an expired one, and a refused period read', async () => {
    let calls = 0;
    const counting = { get: async () => { calls += 1; return { status: 200, body: summary }; }, post: async () => ({ status: 403, body: {} }) };
    expect(await readCursor({ now: NOW, readAuth: () => ({ accessToken: 'token-value' }), http: counting })).toEqual({ error: USAGE_READERS.cursor.badAuth });
    expect(await readCursor({ now: NOW, readAuth: () => ({ accessToken: jwt({ sub: 'u', exp: NOW / 1000 - 1 }) }), http: counting })).toEqual({ error: USAGE_READERS.cursor.expired });
    expect(calls).toBe(0);
    expect(await readCursor({ now: NOW, readAuth: () => ({ accessToken: TOKEN }), http: counting })).toEqual({ error: USAGE_READERS.cursor.unauthorized });
  });

  it('does not read a keychain unless allowed, and rejects a wrong shape', async () => {
    let keychain = 0;
    const missing = await readCursor({
      readAuth: () => ({}),
      allowKeychain: false,
      readKeychain: async () => { keychain += 1; return TOKEN; },
      http: answer(summary, period),
    });
    expect(keychain).toBe(0);
    expect(missing).toEqual({ error: USAGE_READERS.cursor.signedOut });
    expect(parseCursorSummary({ membershipType: 'pro' }, NOW)).toBe('shape');
    expect(parseCursorPeriod({ planUsage: { totalPercentUsed: 'lots' } }, NOW)).toBeNull();
    expect(parseCursorPeriod({ planUsage: { autoPercentUsed: 3 } }, NOW)).toBeNull();
  });
});
