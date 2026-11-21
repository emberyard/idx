import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { attachStdoutTap, groupSpawner, newStdoutTap, STDOUT_LINE_MAX } from '../src/transport.js';

/** IDX-551: the tap sees the CLI's stdout beside the SDK, and the SDK still gets every byte. */
describe('groupSpawner stdout tap', () => {
  it('counts JSON frames, keeps the other lines, and passes everything on unchanged', async () => {
    const tap = newStdoutTap();
    const script = "process.stdout.write('hello banner\\n{\"type\":\"system\"}\\nnot json {\\n'); process.stdout.write('{\"a\":1}\\n')";
    const proc = groupSpawner(undefined, tap)({ command: process.execPath, args: ['-e', script], cwd: undefined, env: { PATH: process.env.PATH ?? '' }, signal: new AbortController().signal } as never);
    let seen = '';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (d: string) => { seen += d; });
    await new Promise<void>((ok) => { proc.stdout.on('end', () => { ok(); }); });
    expect(seen).toBe('hello banner\n{"type":"system"}\nnot json {\n{"a":1}\n');
    expect(tap.frames).toBe(2);
    expect(tap.junk).toEqual(['hello banner', 'not json {']);
  });

  it('counts one JSON frame when it is larger than 100KB and split across chunks', () => {
    const tap = newStdoutTap();
    const stdout = new PassThrough();
    attachStdoutTap(stdout, tap);
    const body = JSON.stringify({ type: 'system', pad: 'y'.repeat(150_000) });
    const mid = Math.floor(body.length / 2);
    stdout.write(body.slice(0, mid));
    stdout.write(`${body.slice(mid)}\n`);
    expect(tap.frames).toBe(1);
    expect(tap.junk).toEqual([]);
  });

  it('skips a line that is too long and still counts the next frame', () => {
    const tap = newStdoutTap();
    const stdout = new PassThrough();
    attachStdoutTap(stdout, tap);
    stdout.write('x'.repeat(STDOUT_LINE_MAX + 1));
    stdout.write('{"a":1}\n{"b":2}\n');
    expect(tap.frames).toBe(1);
    expect(tap.junk).toEqual([]);
  });

  it('a stdout error does not throw', () => {
    const tap = newStdoutTap();
    const stdout = new PassThrough();
    attachStdoutTap(stdout, tap);
    expect(() => stdout.emit('error', new Error('EIO'))).not.toThrow();
  });
});
