#!/usr/bin/env node
// IDX-1207: the fast lane's tests for a pull request into dev. Not the whole suite of each changed package, only:
//   1. tests related to the changed files (vitest `related` / jest `--findRelatedTests`: the test files that import them, directly or not),
//   2. every test of that package that reads files (fs reads or import.meta.glob: the scanners and guards such as tokenGuard,
//      constantsLint and kitGuard, which import nothing they check), and every guard-map test that lives in that package,
//   3. the tests that name a changed file outside the packages (docs/KT.md, a changelog fragment, scripts/live/*), wherever they live,
//   4. the whole suite of a changed package when a changed file sits outside its src/, test/ and lab/ (a config, the manifest, scripts) or
//      when the package changed only as a reader of another one (the phone apps after a protocol change; there are no files of its own).
// Everything else runs after the merge, on the new dev head (ci.yml on push to dev, the full lane). Same tool as `pnpm check:pr`.
//   node scripts/ci/related-tests.mjs --files <name-status file> --packages <a,b> [--only @idx/renderer | --skip @idx/renderer] [--shard 1/4] [--dry-run]
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LIGHT_PACKAGES, outsideNeedle } from './classify-changes.mjs';
import { loadGuardMap } from './guard-map.mjs';

/** Same pattern as guard-map.mjs: a test that reads files. */
export const READS = /\b(readFileSync|readdirSync|readFile|readdir|statSync|existsSync|globSync|createReadStream)\b|import\.meta\.glob/;
export const TEST_FILE = /\.test\.(ts|tsx|mts|mjs|js|jsx)$/;
const CODE = /\.(ts|tsx|mts|cts|js|mjs|cjs|jsx|css|json)$/;

/** Pure: the text a test must contain to "name" a changed file outside the packages ('' = not such a file). One rule with the classifier. */
export const needleFor = outsideNeedle;

/** Pure: package dir ("apps/renderer") for a package name, or '' when unknown. */
export const dirOf = (name) => (LIGHT_PACKAGES.find(([, n]) => n === name)?.[0] ?? '').replace(/\/$/, '');
/** Pure: the package dir that holds a repo path, longest prefix wins. */
export const packageOfPath = (p) => LIGHT_PACKAGES.map(([prefix]) => prefix).filter((prefix) => p.startsWith(prefix)).sort((a, b) => b.length - a.length)[0]?.replace(/\/$/, '') ?? '';

/**
 * Pure. One entry per package to run.
 *   files: changed repo paths that still exist (deleted ones are the typecheck's job)
 *   packages: package names the classifier listed for tests
 *   tests: { [repoPath]: text } of every test file in the repo the caller could read (only READS and the needles are looked at)
 *   runner: (dir) => 'vitest' | 'jest' | 'other'
 *   guardTests: guard-map test paths
 *   only / skip: a package name to keep alone, or to leave out (the renderer runs sharded in its own job)
 * Result: [{ dir, mode: 'related' | 'all', changed: [...], always: [...], why }]
 */
export function planRelated({ files, packages, tests, runner, guardTests = [], only = '', skip = '' }) {
  const keep = (dir) => (!only || dir === dirOf(only)) && (!skip || dir !== dirOf(skip));
  const testPaths = Object.keys(tests);
  const plans = new Map();
  const get = (dir) => {
    if (!plans.has(dir)) plans.set(dir, { dir, mode: 'related', changed: [], always: new Set(), why: [] });
    return plans.get(dir);
  };
  for (const name of packages) {
    const dir = dirOf(name);
    if (!dir || !keep(dir)) continue;
    const p = get(dir);
    const own = files.filter((f) => f.startsWith(`${dir}/`) && !f.includes('/changelog.d/'));
    const rel = own.map((f) => f.slice(dir.length + 1));
    if (own.length === 0) { p.mode = 'all'; p.why.push('no file of its own changed (tested as a reader of a changed package)'); continue; }
    const outside = rel.filter((r) => !/^(src|test|tests|__tests__|lab)\//.test(r)); // lab/: renderer stories; the tests that read them are file readers
    if (outside.length) { p.mode = 'all'; p.why.push(`changed outside src/ and test/: ${outside.slice(0, 3).join(', ')}`); continue; }
    if (runner(dir) === 'other') { p.mode = 'all'; p.why.push('test script is not vitest or jest'); continue; }
    p.changed.push(...rel.filter((r) => CODE.test(r)));
    for (const t of testPaths) {
      if (!t.startsWith(`${dir}/`)) continue;
      if (READS.test(tests[t]) || guardTests.includes(t)) p.always.add(t.slice(dir.length + 1));
    }
    p.why.push(`related to ${p.changed.length} changed file(s), plus ${p.always.size} file-reading test(s)`);
  }
  // Changed files outside every package that a test names.
  const needles = [...new Set(files.map(needleFor).filter(Boolean))];
  if (needles.length) {
    for (const t of testPaths) {
      const dir = packageOfPath(t);
      if (!dir || !keep(dir)) continue;
      const hit = needles.filter((n) => tests[t].includes(n));
      if (!hit.length) continue;
      const p = get(dir);
      if (p.mode === 'all') continue;
      p.always.add(t.slice(dir.length + 1));
      if (!p.why.some((w) => w.startsWith('names '))) p.why.push(`names ${hit.join(', ')}`);
    }
  }
  return [...plans.values()]
    .map((p) => ({ ...p, always: [...p.always].sort(), changed: [...new Set(p.changed)].sort() }))
    .filter((p) => p.mode === 'all' || p.changed.length || p.always.length)
    .sort((a, b) => a.dir.localeCompare(b.dir));
}

/** Pure: the command for one plan entry. Paths are relative to the package dir; the command runs there. */
export function commandFor(p, runnerKind, shard = '') {
  const sh = shard ? [`--shard=${shard}`] : [];
  if (p.mode === 'all') {
    if (runnerKind === 'vitest') return ['pnpm', ['exec', 'vitest', 'run', '--passWithNoTests', ...sh]];
    return ['pnpm', ['run', 'test']]; // jest or a custom script: the package's own test script, unsharded
  }
  const targets = [...p.changed, ...p.always];
  if (runnerKind === 'jest') return ['pnpm', ['exec', 'jest', '--ci', '--passWithNoTests', '--findRelatedTests', ...targets]];
  return ['pnpm', ['exec', 'vitest', 'related', '--run', '--passWithNoTests', ...sh, ...targets]];
}

/** Pure: "A\tpath" lines -> paths that are not deleted. */
export function existingFromNameStatus(text) {
  return String(text).split('\n').map((l) => l.split('\t')).filter((p) => p.length === 2 && p[0] !== 'D' && p[1]).map((p) => p[1]);
}

export function runnerOf(root, dir) {
  try {
    const t = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8')).scripts?.test ?? '';
    if (/^vitest run\b/.test(t)) return 'vitest';
    if (/^jest\b/.test(t)) return 'jest';
    return 'other';
  } catch { return 'other'; }
}

export function readTests(root) {
  const out = {};
  const skip = new Set(['node_modules', 'dist', 'release', 'ios', 'android', 'out', 'coverage']);
  const walk = (d) => {
    for (const n of readdirSync(d)) {
      if (skip.has(n) || n.startsWith('.')) continue;
      const p = join(d, n);
      const s = statSync(p);
      if (s.isDirectory()) walk(p);
      else if (TEST_FILE.test(n)) out[p.slice(root.length + 1)] = readFileSync(p, 'utf8');
    }
  };
  for (const [prefix] of LIGHT_PACKAGES) if (existsSync(join(root, prefix))) walk(join(root, prefix.replace(/\/$/, '')));
  return out;
}

/** Runs the groups with at most `limit` at once; each group's output is buffered and printed when it ends. Resolves in plan order. */
export async function runAll(items, limit, dry, root, spawnImpl = spawn) {
  const out = new Array(items.length);
  let next = 0;
  const one = (it) => new Promise((resolve) => {
    const t0 = Date.now();
    if (dry) { console.log(it.title); resolve({ dir: it.p.dir, ok: true, ms: 0 }); return; }
    const chunks = [];
    const child = spawnImpl(it.cmd, it.args, { cwd: join(root, it.p.dir), env: process.env });
    let done = false;
    const finish = (code) => {
      if (done) return;
      done = true;
      console.log(`\n${it.title}\n${chunks.join('')}`);
      resolve({ dir: it.p.dir, ok: code === 0, ms: Date.now() - t0 });
    };
    child.stdout?.on('data', (d) => chunks.push(String(d)));
    child.stderr?.on('data', (d) => chunks.push(String(d)));
    child.on('error', (e) => { chunks.push(`${e.message}\n`); finish(1); });
    child.on('close', (code) => finish(code ?? 1));
  });
  const worker = async () => { while (next < items.length) { const i = next++; out[i] = await one(items[i]); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

function arg(argv, name) { const i = argv.indexOf(name); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : ''; }

async function main(argv) {
  const root = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
  const nsFile = arg(argv, '--files');
  if (!nsFile) { console.error('usage: related-tests.mjs --files <name-status file> --packages <a,b> [--only X | --skip X] [--shard i/n] [--dry-run]'); return 2; }
  const files = existingFromNameStatus(readFileSync(nsFile, 'utf8'));
  const packages = arg(argv, '--packages').split(',').map((s) => s.trim()).filter(Boolean);
  let guardTests = [];
  try { guardTests = loadGuardMap(root).guards.map((g) => g.test); } catch { /* no map: the readers rule still applies */ }
  const plans = planRelated({ files, packages, tests: readTests(root), runner: (d) => runnerOf(root, d), guardTests, only: arg(argv, '--only'), skip: arg(argv, '--skip') });
  const shard = arg(argv, '--shard');
  if (!plans.length) { console.log('related-tests: nothing to run for these files'); return 0; }
  // IDX-1207: the package groups run at the same time (a protocol change ran protocol, phone, phone-core and mobile one after another:
  // 225 s on one runner). Output is kept per group and printed whole when it ends. RELATED_JOBS overrides the limit.
  const limit = Math.max(1, Number(process.env.RELATED_JOBS) || Math.min(4, Math.max(2, availableParallelism())));
  const dry = argv.includes('--dry-run');
  // Biggest groups start first (a whole suite, then the most test targets), so the longest one is not left to run last.
  const order = [...plans].sort((a, b) => (b.mode === 'all') - (a.mode === 'all') || (b.changed.length + b.always.length) - (a.changed.length + a.always.length));
  const results = await runAll(order.map((p) => {
    const kind = runnerOf(root, p.dir);
    const [cmd, args] = commandFor(p, kind, kind === 'vitest' ? shard : '');
    return { p, cmd, args, title: `== ${p.dir} (${p.mode}): ${p.why.join('; ')}\n   ${cmd} ${args.join(' ')}` };
  }), limit, dry, root);
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nrelated-tests: ${results.length} group(s), at most ${limit} at once`);
  for (const r of results) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${(r.ms / 1000).toFixed(1).padStart(6)}s  ${r.dir}`);
  return failed ? 1 : 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) process.exit(await main(process.argv.slice(2)));
