import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseWindowHint, readWindowHint, writeWindowHint } from './window-hint';

const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'idx-hint-')); dirs.push(d); return join(d, 'window-hint.json'); };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('window hint (IDX-30)', () => {
  const hint = { id: 'w1', bounds: { x: 10, y: 20, width: 1200, height: 800 } };
  it('round-trips through the file', () => {
    const f = tmp();
    writeWindowHint(f, hint);
    expect(JSON.parse(readFileSync(f, 'utf8'))).toEqual(hint);
    expect(readWindowHint(f)).toEqual(hint);
  });
  it('a missing, corrupt or wrong-shaped file is no hint (never throws)', () => {
    const f = tmp();
    expect(readWindowHint(f)).toBeNull();
    writeFileSync(f, '{nope');
    expect(readWindowHint(f)).toBeNull();
    expect(parseWindowHint({ id: '', bounds: hint.bounds })).toBeNull();
    expect(parseWindowHint({ id: 'w1', bounds: { x: 0, y: 0, width: 0, height: 10 } })).toBeNull();
    expect(parseWindowHint({ id: 'w1', bounds: { ...hint.bounds, width: 10.5 } })).toEqual({ id: 'w1', bounds: { ...hint.bounds, width: 11 } });
  });
  it('a failed write is swallowed (the hint is an optimisation)', () => {
    expect(() => writeWindowHint('/nonexistent-dir/x/window-hint.json', hint)).not.toThrow();
  });
});
