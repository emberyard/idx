import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// IDX-1181 (1b.5 check 1): scripts/lint/motion.mjs fails on a literal duration or curve outside the tokens, a layout transition, a WAAPI call that
// does not read its duration from the tokens, `focus-visible:ring-2`, and `active:opacity-*` (a pressed control is a fill step, never an opacity change).
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
it('motion lint: every duration and curve comes from the tokens, no pressed opacity, one focus ring', () => {
  let out = '';
  try { out = execFileSync('node', ['scripts/lint/motion.mjs'], { cwd: root, encoding: 'utf8' }); } catch (e) { throw new Error((e as { stdout?: string }).stdout ?? String(e)); }
  expect(out).toContain('motion lint: 0 hit(s)');
});
