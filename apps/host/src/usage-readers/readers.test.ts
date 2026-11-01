import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { USAGE_READERS } from '@idx/protocol/config';
import { parseAgyUsage, read as readAgy } from './agy.js';
import { read as readCursor } from './cursor.js';
import { read as readGrok } from './grok.js';
import type { CliRun } from './types.js';

const fixture = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures/agy-1.4.12-usage.json'), 'utf8');
const NOW = 1_762_000_000_000;

const ok = (stdout: string): CliRun => async () => ({ code: 0, stdout, stderr: '', timedOut: false });

describe('agy usage reader (fixture agy 1.4.12)', () => {
  it('turns remaining fractions into used percent and reset times', async () => {
    const got = await readAgy({ run: ok(fixture), now: NOW });
    expect(got).toEqual([{
      source: 'agy /usage',
      measuredAt: NOW,
      quality: 'measured',
      windows: [
        { name: 'Gemini Models · weekly', usedPct: 0, resetsAt: Date.parse('2026-11-07T17:46:12Z') },
        { name: 'Gemini Models · 5-hour', usedPct: 0, resetsAt: Date.parse('2026-10-31T22:46:12Z') },
        { name: 'Claude and GPT models · weekly', usedPct: 46.1, resetsAt: Date.parse('2026-11-01T23:57:23Z') },
        { name: 'Claude and GPT models · 5-hour', usedPct: 0, resetsAt: Date.parse('2026-10-31T22:46:12Z') },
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
    const failed: CliRun = async () => ({ code: 1, stdout: '', stderr: 'sign in as person@example.com', timedOut: false });
    expect(await readAgy({ run: failed, now: NOW })).toEqual({ error: 'Antigravity usage failed. sign in as [email]' });
  });
});

describe('grok and cursor usage readers', () => {
  it('says the CLIs do not report plan usage', async () => {
    expect(await readGrok()).toEqual({ error: 'Grok CLI does not report a plan window. Run: grok usage <session id>' });
    expect(await readCursor()).toEqual({ error: 'Cursor CLI does not report how much of the plan is used. Run: cursor-agent status' });
  });
});
