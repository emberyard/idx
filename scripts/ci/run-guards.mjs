#!/usr/bin/env node
// IDX-1188: runs the guard tests the classifier named (comma separated repo paths), one vitest run per package, all packages in parallel.
//   node scripts/ci/run-guards.mjs "apps/renderer/src/lib/constantsLint.test.ts,packages/protocol/test/changelog.test.ts"
import { spawn } from 'node:child_process';
import { packageDirOf } from './guard-map.mjs';

const tests = (process.argv[2] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
if (tests.length === 0) { console.error('no guard tests given'); process.exit(1); }
const byPkg = new Map();
for (const t of tests) {
  const dir = packageDirOf(t);
  if (!dir) { console.error(`not inside a workspace package: ${t}`); process.exit(1); }
  byPkg.set(dir, [...(byPkg.get(dir) ?? []), t.slice(dir.length + 1)]);
}
const runs = [...byPkg].map(([dir, files]) => new Promise((resolve) => {
  console.log(`== ${dir}: ${files.join(' ')}`);
  const p = spawn('pnpm', ['--dir', dir, 'exec', 'vitest', 'run', ...files], { stdio: 'inherit' });
  p.on('close', (code) => resolve({ dir, code }));
}));
const results = await Promise.all(runs);
const bad = results.filter((r) => r.code !== 0);
for (const r of results) console.log(`${r.code === 0 ? 'ok  ' : 'FAIL'} ${r.dir}`);
process.exit(bad.length ? 1 : 0);
