import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { USAGE_READERS } from '@idx/protocol/config';
import { parseAgyUsage, read as readAgy } from './agy.js';
import { parseCursorPeriod, parseCursorSummary, read as readCursor } from './cursor.js';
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
  it('rejects a shape that is not the billing config', () => {
    expect(parseGrokBilling({ status: 'ok' }, NOW)).toEqual({ error: 'shape' });
    expect(parseGrokBilling({ config: { creditUsagePercent: 200, currentPeriod: { type: 'USAGE_PERIOD_TYPE_WEEKLY' } } }, NOW)).toEqual({ error: 'shape' });
  });
});

describe('cursor usage reader (Orca public shapes, no network)', () => {
  const summary = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures/cursor-usage-summary-unified-ultra.json'), 'utf8')) as unknown;
  const period = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures/cursor-current-period-unified-ultra.json'), 'utf8')) as unknown;
  it('a unified plan with a zero summary uses the current-period pools', async () => {
    const got = await readCursor({
      now: NOW,
      readAuth: () => ({ accessToken: 'token-value' }),
      http: {
        get: async () => ({ status: 200, body: summary }),
        post: async () => ({ status: 200, body: period }),
      },
    });
    expect(got).toEqual([{
      source: 'cursor usage', measuredAt: NOW, quality: 'measured',
      windows: [
        { name: 'Plan', id: 'plan_weekly', usedPct: 1.1, resetsAt: Date.parse('2026-10-25T06:32:13.504Z') },
        { name: 'Cursor Models', id: 'cursor_models_weekly', usedPct: 1.1, resetsAt: Date.parse('2026-10-25T06:32:13.504Z') },
        { name: 'Other Models', id: 'other_models_weekly', usedPct: 0, resetsAt: Date.parse('2026-10-25T06:32:13.504Z') },
      ],
    }]);
  });
  it('does not read a keychain when Re-check was not pressed, and rejects a wrong shape', async () => {
    let keychain = 0;
    const missing = await readCursor({
      readAuth: () => ({}),
      allowKeychain: false,
      readKeychain: async () => { keychain += 1; return 'nope'; },
      http: { get: async () => ({ status: 200, body: summary }), post: async () => ({ status: 200, body: period }) },
    });
    expect(keychain).toBe(0);
    expect(missing).toEqual({ error: USAGE_READERS.cursor.signedOut });
    expect(parseCursorSummary({ membershipType: 'pro' }, NOW)).toBe('shape');
    expect(parseCursorPeriod({ planUsage: { totalPercentUsed: 'lots' } }, NOW)).toBeNull();
  });
});
