import { describe, expect, it } from 'vitest';
import { groupSpawner, newStdoutTap } from '../src/transport.js';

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
});
