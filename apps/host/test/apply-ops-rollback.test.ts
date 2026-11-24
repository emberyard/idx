import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyOps } from '../src/review/file-ops.js';
import { UndoStore } from '../src/review/undo-store.js';

describe('applyOps rollback', () => {
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

  it('puts back the file that threw and the files already written', () => {
    const root = mkdtempSync(join(tmpdir(), 'idx-ops-'));
    dirs.push(root);
    const a = join(root, 'a.txt');
    const b = join(root, 'b.txt');
    writeFileSync(a, 'old');
    const undo = new UndoStore(root, () => 1, () => undefined);
    const result = applyOps(root, [
      { path: a, expect: 'any', target: { kind: 'file', bytes: Buffer.from('new') } },
      { path: b, expect: 'any', target: { kind: 'file', bytes: Buffer.from('x'), mode: -1 } },
    ], undo, 's1', () => undefined);
    expect(result).toEqual({ ok: false, reason: 'io' });
    expect(readFileSync(a, 'utf8')).toBe('old');
    expect(existsSync(b)).toBe(false);
  });
});
