#!/usr/bin/env node
// IDX-1188: runs the guard tests the classifier named (comma separated repo paths), one vitest run per package, all packages in parallel.
//   node scripts/ci/run-guards.mjs "apps/renderer/src/lib/constantsLint.test.ts,packages/protocol/test/changelog.test.ts"
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { packageDirOf } from './guard-map.mjs';

/** One vitest run per package. A spawn error (pnpm missing) fails that package instead of leaving the promise pending. */
export function runGuardProcs(entries, spawnImpl = spawn) {
  return Promise.all(entries.map(([dir, files]) => new Promise((resolve) => {
    const p = spawnImpl('pnpm', ['--dir', dir, 'exec', 'vitest', 'run', ...files], { stdio: 'inherit' });
    let settled = false;
    const finish = (code) => {
      if (settled) return;
      settled = true;
      resolve({ dir, code: code ?? 1 });
    };
    p.on('error', () => finish(1));
    p.on('close', (code) => finish(code));
  })));
}

export function groupGuardTests(tests) {
  const byPkg = new Map();
  for (const t of tests) {
    const dir = packageDirOf(t);
    if (!dir) return { error: `not inside a workspace package: ${t}` };
    byPkg.set(dir, [...(byPkg.get(dir) ?? []), t.slice(dir.length + 1)]);
  }
  return { entries: [...byPkg] };
}

async function main(argv) {
  const tests = (argv[0] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (tests.length === 0) { console.error('no guard tests given'); return 1; }
  const grouped = groupGuardTests(tests);
  if (grouped.error) { console.error(grouped.error); return 1; }
  for (const [dir, files] of grouped.entries) console.log(`== ${dir}: ${files.join(' ')}`);
  const results = await runGuardProcs(grouped.entries);
  const bad = results.filter((r) => r.code !== 0);
  for (const r of results) console.log(`${r.code === 0 ? 'ok  ' : 'FAIL'} ${r.dir}`);
  return bad.length ? 1 : 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) process.exit(await main(process.argv.slice(2)));
