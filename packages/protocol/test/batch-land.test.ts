import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');

describe('IDX-768 batch landing tool', () => {
  it('passes the temp-repo fixture', () => {
    const out = execFileSync('node', ['--test', 'scripts/batch/land.test.mjs'], { cwd: root, encoding: 'utf8' });
    expect(out).toMatch(/# pass/);
    expect(out).not.toMatch(/# fail [1-9]/);
  }, 60_000);
});
