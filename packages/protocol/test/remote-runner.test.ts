import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');

describe('IDX-868 remote runner (check:remote, remote:box, remote:sweep)', () => {
  it('passes its unit tests: config, key handling, no-leak, labels, cost, TTL, guards, plan, payload', () => {
    const out = execFileSync('node', ['--test', 'scripts/remote/remote.test.mjs'], { cwd: root, encoding: 'utf8' });
    expect(out).toMatch(/# pass/);
    expect(out).not.toMatch(/# fail [1-9]/);
  }, 60_000);
});
