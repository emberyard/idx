import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');

describe('raw controls stay in the kit', () => {
  it('fails the lint when a screen draws a control outside the kit without a reason', () => {
    const r = spawnSync(process.execPath, [join(root, 'scripts/lint/raw-controls.mjs')], { cwd: root, encoding: 'utf8' });
    expect(r.status, r.stderr || r.stdout).toBe(0);
  });
});
