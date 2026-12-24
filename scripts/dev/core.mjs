#!/usr/bin/env node
// IDX-1927: the small set of tests that protects messages, data, approvals and money, plus restart and resume. The list is `core.tests` in
// scripts/ci/test-tiers.json. One command: `pnpm test:core` (at most 4 workers, one package at a time). It is not part of the merge gate.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packageOfPath, runnerOf } from '../ci/related-tests.mjs';

const WORKERS = 4;
const root = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
const { core } = JSON.parse(readFileSync(join(root, 'scripts/ci/test-tiers.json'), 'utf8'));
const missing = core.tests.filter((t) => !existsSync(join(root, t)));
if (missing.length) { console.error(`core: listed but not on disk:\n  ${missing.join('\n  ')}`); process.exit(1); }
const groups = Map.groupBy(core.tests, (t) => packageOfPath(t));
const t0 = Date.now();
const failed = [];
for (const [dir, tests] of groups) {
  const files = tests.map((t) => t.slice(dir.length + 1));
  const args = runnerOf(root, dir) === 'jest' ? ['exec', 'jest', '--ci', `--maxWorkers=${WORKERS}`, '--runTestsByPath', ...files] : ['exec', 'vitest', 'run', `--maxWorkers=${WORKERS}`, ...files];
  const start = Date.now();
  const r = spawnSync('pnpm', args, { cwd: join(root, dir), stdio: 'inherit', env: { ...process.env, VITEST_MAX_WORKERS: String(WORKERS) } });
  console.log(`core: ${r.status === 0 ? 'PASS' : 'FAIL'} ${dir} (${files.length} file(s), ${Math.round((Date.now() - start) / 1000)}s)`);
  if (r.status !== 0) failed.push(dir);
}
console.log(`core: ${failed.length ? `FAILED (${failed.join(', ')})` : 'PASSED'}: ${core.tests.length} test file(s) in ${Math.round((Date.now() - t0) / 1000)}s`);
process.exit(failed.length ? 1 : 0);
