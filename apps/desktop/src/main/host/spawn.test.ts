import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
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
});
