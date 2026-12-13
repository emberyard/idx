import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OBSERVABILITY } from '../src/config.js';
import { ErrorStore, RotatingFile, createJsonLogger, readTail } from '../src/log-file.js';
import { describeError, groupPrefix, localDay, metricName, redact, safeContext, scrubConfig, sumPrefix } from '../src/observability.js';

const HOME = '/Users/rahul';
const tmp = (): string => mkdtempSync(join(tmpdir(), 'idx-obs-'));

describe('redact', () => {
  it('shows the home folder as ~ and hides other users', () => {
    expect(redact('open /Users/rahul/code/app/main.ts failed', { home: HOME })).toBe('open ~/code/app/main.ts failed');
    expect(redact('at /Users/someone/x.js:1:2')).toBe('at /Users/~/x.js:1:2');
  });

  it.each([
    ['ANTHROPIC_API_KEY=sk-ant-api03-abcdefghijklmnopqrstuvwxyz', 'sk-ant-api03'],
    ['key sk-ant-oat01-ZZZZZZZZZZZZZZZZZZZZ in text', 'ZZZZZZZZZZZZ'],
    ['GEMINI_API_KEY: AIzaSyA1234567890abcdefghijklmnop', 'AIzaSyA1234567890'],
    ['Authorization: Bearer abcdef0123456789abcdef', 'abcdef0123456789abcdef'],
    ['ws://127.0.0.1:4000/?token=0123456789abcdef0123456789abcdef', '0123456789abcdef0123'],
    ['{"refreshToken":"r-123-secret-value"}', 'r-123-secret-value'],
    ['https://user:hunter2@example.com/x', 'hunter2'],
    ['token ghp_abcdefghijklmnopqrstuvwxyz0123', 'ghp_abcdefghijklmnop'],
    ['PASSWORD="correct horse"', 'correct horse'],
    ['jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk', 'eyJzdWIiOiIxMjM0'],
  ])('removes the secret in %s', (input, secret) => {
    const out = redact(input, { home: HOME });
    expect(out).not.toContain(secret);
    expect(out).toContain('redacted');
  });

  it('caps length and is idempotent', () => {
    const once = redact('x'.repeat(50), { maxChars: 10 });
    expect(once.startsWith('x'.repeat(10))).toBe(true);
    expect(once).toContain('[+40 chars]');
    const r = redact('a /Users/rahul/b sk-ant-api03-abcdefghijklmnop', { home: HOME });
    expect(redact(r, { home: HOME })).toBe(r);
  });
});

describe('safeContext / describeError / scrubConfig', () => {
  it('keeps only allow-listed id keys (content can never ride along)', () => {
    const ctx = safeContext({ sessionId: 's1', prompt: 'my secret plan', text: 'answer', input: { file: 'x' }, pid: 42, method: 'session.send' });
    expect(ctx).toEqual({ sessionId: 's1', pid: 42, method: 'session.send' });
  });

  it('never JSON-dumps a thrown object (it may hold content)', () => {
    expect(describeError({ prompt: 'hello world' }).message).not.toContain('hello');
    expect(describeError(new TypeError('bad /Users/rahul/x'), HOME).message).toBe('TypeError: bad ~/x');
  });

  it('scrubs secret keys and env maps from config', () => {
    const out = scrubConfig({ claudePath: '/Users/rahul/.local/bin/claude', apiKey: 'k', profiles: [{ env: { GEMINI_API_KEY: 'AIza…', FOO: 'bar' } }] }, HOME);
    expect(out).toEqual({ claudePath: '~/.local/bin/claude', apiKey: '[redacted]', profiles: [{ env: { GEMINI_API_KEY: '[redacted]', FOO: '[redacted]' } }] });
  });
});

describe('metric helpers', () => {
  it('keeps safe names only', () => {
    expect(metricName('mcp__github__create_issue')).toBe('mcp__github__create_issue');
    expect(metricName('Bash')).toBe('Bash');
    expect(metricName('rm -rf /')).toBe('other');
    expect(metricName(undefined)).toBe('unknown');
  });
  it('sums and groups across days', () => {
    const week = { days: [{ day: 'a', values: { 'tools.Bash': 2, 'tools.Read': 1, turns: 3 } }, { day: 'b', values: { 'tools.Bash': 1 } }] };
    expect(sumPrefix(week, 'tools.')).toBe(4);
    expect(groupPrefix(week, 'tools.')).toEqual({ Bash: 3, Read: 1 });
    expect(localDay(new Date(2026, 9, 3, 23, 59).getTime())).toBe('2026-10-03');
  });
});

describe('RotatingFile', () => {
  it('rotates by size and keeps at most maxFiles', () => {
    const dir = tmp();
    const f = new RotatingFile(join(dir, 'main.jsonl'), { maxBytes: 100, maxFiles: 2, maxAgeDays: 14 });
    for (let i = 0; i < 20; i++) f.append(`line-${i}-${'x'.repeat(30)}`);
    expect(readdirSync(dir).sort()).toEqual(['main.jsonl', 'main.jsonl.1', 'main.jsonl.2']);
    for (const p of f.files()) expect(readFileSync(p).length).toBeLessThanOrEqual(100);
    expect(readFileSync(join(dir, 'main.jsonl'), 'utf8')).toContain('line-19');
  });

  it('deletes rotated files older than maxAgeDays at open', () => {
    const dir = tmp();
    const p = join(dir, 'host.jsonl');
    writeFileSync(`${p}.1`, 'old\n');
    writeFileSync(`${p}.2`, 'fresh\n');
    const old = (Date.now() - 20 * 86_400_000) / 1000;
    utimesSync(`${p}.1`, old, old);
    new RotatingFile(p, { maxBytes: 1000, maxFiles: 5, maxAgeDays: 14 });
    expect(readdirSync(dir)).toEqual(['host.jsonl.2']);
  });

  it('IDX-1710: recovers when its folder disappears mid-run', () => {
    const dir = join(tmp(), 'logs');
    const f = new RotatingFile(join(dir, 'main.jsonl'), { maxBytes: 10_000, maxFiles: 2, maxAgeDays: 14 });
    f.append('before');
    rmSync(dir, { recursive: true, force: true });
    f.append('after the folder went');
    const text = readFileSync(join(dir, 'main.jsonl'), 'utf8');
    expect(text).toContain('after the folder went');
  });

  it('IDX-1710: a write that fails is counted, and the next write that works notes the gap', () => {
    const dir = tmp();
    const p = join(dir, 'main.jsonl');
    const f = new RotatingFile(p, { maxBytes: 10_000, maxFiles: 2, maxAgeDays: 14 });
    f.append('one');
    chmodSync(p, 0o400);
    f.append('lost-a');
    f.append('lost-b');
    chmodSync(p, 0o600);
    f.append('two');
    const lines = readFileSync(p, 'utf8').trim().split('\n');
    expect(lines[0]).toBe('one');
    expect(lines.some((l) => l.includes('2 log line(s) could not be written'))).toBe(true);
    expect(lines.at(-1)).toBe('two');
  });

  it('uses the configured defaults (10 MB × 5, 14 days)', () => {
    expect(OBSERVABILITY.log).toMatchObject({ maxBytes: 10 * 1024 * 1024, maxFiles: 5, maxAgeDays: 14 });
  });
});

describe('createJsonLogger', () => {
  it('writes redacted JSON lines with id fields only', () => {
    const lines: string[] = [];
    const log = createJsonLogger({ append: (l) => lines.push(l) }, 'host', { home: HOME, now: () => 0 });
    log('error', 'send failed for /Users/rahul/p with ANTHROPIC_API_KEY=sk-ant-api03-abcdefghijklmnop', { sessionId: 's1', prompt: 'TOP SECRET PROMPT', err: new Error('boom') });
    const e = JSON.parse(lines[0]!) as Record<string, unknown>;
    expect(e).toMatchObject({ level: 'error', component: 'host', sessionId: 's1', ts: '1970-01-01T00:00:00.000Z' });
    expect(lines[0]).not.toContain('TOP SECRET PROMPT');
    expect(lines[0]).not.toContain('sk-ant-api03');
    expect(lines[0]).not.toContain('/Users/rahul');
    expect((e.err as { message: string }).message).toBe('boom');
  });
});

describe('ErrorStore', () => {
  it('appends, folds quick repeats and lists newest first', () => {
    let t = 1_000;
    const store = new ErrorStore(join(tmp(), 'diagnostics', 'errors.jsonl'), { version: '1.2.3', home: HOME, now: () => t });
    store.add({ component: 'renderer', kind: 'onerror', message: 'A failed at /Users/rahul/x' });
    t += 100;
    store.add({ component: 'renderer', kind: 'onerror', message: 'A failed at /Users/rahul/x' });
    t += 60_000;
    store.add({ component: 'host', kind: 'exit', message: 'B', context: { pid: 9, prompt: 'nope' } });
    const list = store.list();
    expect(list.map((r) => r.message)).toEqual(['B', 'A failed at ~/x']);
    expect(list[1]!.count).toBe(2);
    expect(list[0]!.context).toEqual({ pid: 9 });
    expect(list[0]!.version).toBe('1.2.3');
  });

  it('compacts by count and age, survives torn lines (a restart reads them back)', () => {
    let t = 0;
    const path = join(tmp(), 'errors.jsonl');
    const store = new ErrorStore(path, { version: 'v', now: () => t, maxRecords: 3, retentionDays: 1 });
    for (let i = 0; i < 5; i++) { t = i * 20_000; store.add({ component: 'main', kind: 'uncaught', message: `e${i}` }); }
    writeFileSync(path, `${readFileSync(path, 'utf8')}{"torn":`);
    const again = new ErrorStore(path, { version: 'v', now: () => t, maxRecords: 3, retentionDays: 1 });
    expect(again.compact()).toEqual({ kept: 3, dropped: 2 });
    expect(again.list().map((r) => r.message)).toEqual(['e4', 'e3', 'e2']);
    t += 2 * 86_400_000;
    again.compact();
    expect(again.list()).toEqual([]);
  });

  it('readTail starts at a line boundary', () => {
    const p = join(tmp(), 'x.log');
    writeFileSync(p, 'aaaa\nbbbb\ncccc\n');
    expect(readTail(p, 7)).toBe('cccc\n');
    expect(readTail(join(tmp(), 'missing'), 10)).toBe('');
  });
});

describe('verifier round (IDX-67): more secret shapes, paths, valid JSON, dedupe, bounds', () => {
  it.each([
    'npm_abcdefghijklmnopqrstuvwxyz0123', 'glpat-abcdefghij1234567890', 'hf_abcdefghijklmnopqrstuvwxyz', 'sk_live_51Habcdefghijk',
    'pk_test_abcdefgh12345', 'ya29.a0AfH6SMBabcdefghij', 'ASIAABCDEFGHIJKLMNOP', 'https://hooks.slack.com/services/T000/B000/XXXXXXXX',
    'https://x.com/cb?code=4/0AbCdEf123', 'Authorization: Token abcdef123456', 'x-api-key: abcdef123456', '{"clientSecret":"s3cr3t-value"}',
    "{'passwd': 'hunter22'}", '{"pwd":"hunter22"}', 'FOO_AUTH=abc123def', 'COOKIE=sessionid=abc123',
    'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', '-----BEGIN RSA PRIVATE KEY-----\nMIIEow\n-----END RSA PRIVATE KEY-----',
  ])('removes %s', (secret) => {
    const out = redact(`value ${secret} end`, { home: HOME });
    const core = secret.replace(/^.*?[=:]\s*|^https:\/\/hooks\.slack\.com\//, '').slice(-8);
    expect(out).toContain('redacted');
    expect(out).not.toContain(core);
  });

  it('keeps readable words after a secret-named label, and JSON lines stay valid', () => {
    expect(redact('IDX_INSECURE_SECRETS: profile secrets use a key file')).toBe('IDX_INSECURE_SECRETS: profile secrets use a key file');
    const line = JSON.stringify({ msg: 'request token=abc123 password=hunter2', err: { message: 'x' } });
    expect(() => JSON.parse(redact(line))).not.toThrow();
  });

  it('scrubs other users (names with spaces), /home and external volumes', () => {
    expect(redact('/Users/Rahul Soni/work/a.ts')).toBe('/Users/~/work/a.ts');
    expect(redact('/users/bob/x')).toBe('/users/~/x');
    expect(redact('/Volumes/Work/secretproj/src')).toBe('/Volumes/~/secretproj/src');
  });

  it('scrubConfig keeps auth kinds, redacts argv secrets', () => {
    expect(scrubConfig({ signedIn: true, authMethod: 'claude.ai', auth: 'api-key', args: ['--token', 'abc123def456', '--verbose'] })).toEqual({ signedIn: true, authMethod: 'claude.ai', auth: 'api-key', args: ['--token', '[redacted]', '--verbose'] });
  });

  it('dedupe keeps errors from different places or chats apart; a steady repeat starts a new record each window', () => {
    let t = 0;
    const store = new ErrorStore(join(tmp(), 'e.jsonl'), { version: 'v', now: () => t });
    store.add({ component: 'host', kind: 'rpc', message: 'same', stack: 'Error: same\n    at a (a.js:1:1)', context: { sessionId: 'S1' } });
    store.add({ component: 'host', kind: 'rpc', message: 'same', stack: 'Error: same\n    at b (b.js:1:1)', context: { sessionId: 'S1' } });
    store.add({ component: 'host', kind: 'rpc', message: 'same', stack: 'Error: same\n    at a (a.js:1:1)', context: { sessionId: 'S2' } });
    expect(store.list()).toHaveLength(3);
    for (let i = 0; i < 70; i++) { t += 1000; store.add({ component: 'main', kind: 'loop', message: 'tick' }); }
    const ticks = store.list().filter((r) => r.message === 'tick');
    expect(ticks.length).toBeGreaterThanOrEqual(6);
    expect(ticks.reduce((n, r) => n + r.count, 0)).toBe(70);
  });

  it('repeats are written as few count lines, and the file stays bounded while running', () => {
    let t = 0;
    const path = join(tmp(), 'e.jsonl');
    const store = new ErrorStore(path, { version: 'v', now: () => t, maxRecords: 50 });
    for (let i = 0; i < 1000; i++) { t += 1; store.add({ component: 'r', kind: 'k', message: 'flood' }); }
    expect(store.list()[0]!.count).toBe(1000);
    expect(readFileSync(path, 'utf8').split('\n').length).toBeLessThan(30);
    for (let i = 0; i < 500; i++) { t += 20_000; store.add({ component: 'r', kind: 'k', message: `distinct ${i}` }); }
    expect(readFileSync(path, 'utf8').trim().split('\n').length).toBeLessThanOrEqual(100);
    expect(store.list(1e9)).toHaveLength(50);
    expect(store.countSince(0)).toBeGreaterThan(0);
  });
});
