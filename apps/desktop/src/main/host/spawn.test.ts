import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ENV_SECRETS_PROVIDER_STDIN } from '@idx/protocol/config';
import { LineTail, createHostSpawner } from './spawn';

describe('LineTail', () => {
  it('keeps the last N non-empty lines across chunk boundaries', () => {
    const t = new LineTail(2);
    t.push('a\nb');
    t.push('c\n\nd\n');
    expect(t.get()).toEqual(['bc', 'd']);
    t.push('partial');
    expect(t.get()).toEqual(['d', 'partial']);
  });
});

describe('createHostSpawner', () => {
  it('a missing binary emits error on the child (no throw), captured in the tail', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-spawn-'));
    const s = createHostSpawner(join(dir, 'logs', 'host.log'), 5);
    const child = s.spawn({ command: join(dir, 'no-such-binary'), args: [], env: {} });
    const err = await new Promise<Error>((resolve) => { child.once('error', resolve); });
    expect(err.message).toMatch(/ENOENT/);
    expect(s.tail().join('\n')).toMatch(/spawn error/);
  });
  it('captures output in the tail and the log file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-spawn-'));
    const log = join(dir, 'host.log');
    const s = createHostSpawner(log, 5);
    const child = s.spawn({ command: process.execPath, args: ['-e', 'console.error("boom: no db")'], env: {} });
    await new Promise<void>((resolve) => { child.once('exit', () => resolve()); });
    await new Promise((r) => setTimeout(r, 20));
    expect(s.tail()).toEqual(['boom: no db']);
    expect(readFileSync(log, 'utf8')).toContain('boom: no db');
  });
  it('IDX-34: the provider token reaches the host on stdin only; the spawned env carries just the flag', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-spawn-'));
    const token = randomBytes(32).toString('hex');
    // Stands in for the host: reports its env (as spawned) and a hash of its first stdin line, never the token.
    const probe = `
      let buf = '';
      process.stdin.on('data', (c) => { buf += c; });
      process.stdin.on('end', () => {
        const line = buf.split('\\n')[0];
        const env = JSON.stringify(process.env);
        console.log(JSON.stringify({
          sha: require('node:crypto').createHash('sha256').update(line).digest('hex'),
          flag: process.env['${ENV_SECRETS_PROVIDER_STDIN}'] ?? null,
          tokenInEnv: env.includes(process.argv[1]),
        }));
      });`;
    const s = createHostSpawner(join(dir, 'host.log'), 5);
    // argv[1] = the token's first half only, enough to detect it in env without passing the token itself.
    const child = s.spawn({ command: process.execPath, args: ['-e', probe, token.slice(0, 32)], env: { [ENV_SECRETS_PROVIDER_STDIN]: '1' }, stdin: `${token}\n` });
    await new Promise<void>((resolve) => { child.once('exit', () => resolve()); });
    await new Promise((r) => setTimeout(r, 20));
    const report = JSON.parse(s.tail().at(-1)!) as { sha: string; flag: string; tokenInEnv: boolean };
    expect(report).toEqual({ sha: createHash('sha256').update(token).digest('hex'), flag: '1', tokenInEnv: false });
    expect(readFileSync(join(dir, 'host.log'), 'utf8')).not.toContain(token);
  });
});
