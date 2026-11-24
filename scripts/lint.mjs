/**
 * IDX-1000. The lockfile has no ESLint, Biome or oxlint, and adding one would pull a large
 * unused toolchain. This runs `tsc --noEmit` in every workspace package that already has a
 * tsconfig, which is the check the repo can run offline.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const dirs = ['apps', 'packages'];
const failed = [];

const raw = spawnSync(process.execPath, [join(root, 'scripts/lint/raw-controls.mjs')], { stdio: 'inherit' });
if (raw.status !== 0) {
  console.error('lint failed: raw controls');
  process.exit(1);
}

// ticket 1386: no workflow job may run on a GitHub-hosted runner.
const hosted = spawnSync(process.execPath, [join(root, 'scripts/ci/no-hosted-runners.mjs')], { stdio: 'inherit' });
if (hosted.status !== 0) {
  console.error('lint failed: a workflow could run on a GitHub-hosted runner');
  process.exit(1);
}

function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (!statSync(p).isDirectory()) continue;
    const pkg = join(p, 'package.json');
    const ts = join(p, 'tsconfig.json');
    try {
      statSync(pkg);
      statSync(ts);
    } catch {
      walk(p);
      continue;
    }
    const body = JSON.parse(readFileSync(pkg, 'utf8'));
    if (!body.scripts?.typecheck && !body.scripts?.lint) {
      walk(p);
      continue;
    }
    process.stdout.write(`tsc --noEmit  ${body.name ?? name}\n`);
    const r = spawnSync('pnpm', ['exec', 'tsc', '-p', 'tsconfig.json', '--noEmit'], { cwd: p, stdio: 'inherit' });
    if (r.status !== 0) failed.push(body.name ?? name);
  }
}

for (const d of dirs) walk(join(root, d));
if (failed.length) {
  console.error(`lint failed: ${failed.join(', ')}`);
  process.exit(1);
}
