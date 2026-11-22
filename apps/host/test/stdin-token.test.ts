import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { readFirstLine } from '../src/secrets/stdin-token.js';

describe('readFirstLine (IDX-34 provider token on stdin)', () => {
  it('returns the first line, across chunks, trimmed', async () => {
    const s = new PassThrough();
    const r = readFirstLine(s, 1_000);
    s.write('abc');
    s.write('def\nsecond line\n');
    expect(await r).toBe('abcdef');
  });
  it('EOF without a newline still yields the text; empty input or EOF yields undefined', async () => {
    const a = new PassThrough();
    const ra = readFirstLine(a, 1_000);
    a.end('tok');
    expect(await ra).toBe('tok');
    const b = new PassThrough();
    const rb = readFirstLine(b, 1_000);
    b.end();
    expect(await rb).toBeUndefined();
    const c = new PassThrough();
    const rc = readFirstLine(c, 1_000);
    c.end('\n');
    expect(await rc).toBeUndefined();
  });
  it('gives up after the timeout (no provider)', async () => {
    expect(await readFirstLine(new PassThrough(), 20)).toBeUndefined();
  });
});

describe('readLines (IDX-1334: provider token, then the host token, on stdin)', () => {
  it('returns the first n lines, in order, and undefined for a missing one', async () => {
    const { PassThrough } = await import('node:stream');
    const { readLines } = await import('../src/secrets/stdin-token.js');
    const s = new PassThrough();
    const r = readLines(s, 2, 1_000);
    s.write('prov');
    s.write('ider\nhost-token-0123456789\nignored\n');
    expect(await r).toEqual(['provider', 'host-token-0123456789']);
    const t = new PassThrough();
    const r2 = readLines(t, 2, 1_000);
    t.end('only-one\n');
    expect(await r2).toEqual(['only-one', undefined]);
    expect(await readLines(new PassThrough(), 2, 20)).toEqual([undefined, undefined]);
  });
});
