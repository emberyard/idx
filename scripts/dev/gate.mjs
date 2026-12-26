#!/usr/bin/env node
// IDX-1897 (owner, 24 Dec 2026): quick code sanity only. By default this runs steps 1, 3 and 5 below: ticket key, typecheck, secret scan. No tests,
// no look or wording rules. GATE_TESTS=1 (or --safety <name>) brings the tests back.
// IDX-1275: the per-change merge gate for a branch into dev. GitHub Actions is off for good; this runs on our own Mac (the scratchpad
// local-gate.sh calls it through the heavy-job slot, then squash-merges on PASS). It runs ONLY:
//   1. the PR title has a ticket key (when --title is given),
//   2. (a note, not a check) whether the branch contains the dev tip: local-gate.sh runs this on a local merge with the current dev,
//   3. typecheck of the changed packages and every package that depends on them, incremental and without test files
//      (scripts/dev/typecheck-fast.mjs),
//   4. the tests related to the changed files: one hop, the tests that import a changed file directly or are named after it (GATE_RELATED=deep:
//      vitest `related` / jest `--findRelatedTests`, the whole import graph); a changed file outside the packages pulls in the tests that
//      name it; minus the daily-only tests of scripts/ci/test-tiers.json; plus the SAFETY entries whose paths changed.
//      A failed package group runs once more on its own (timing tests fail falsely on a loaded Mac); it fails only if both runs fail.
//   5. IDX-1416: a secret scan (gitleaks, .gitleaks.toml) of the branch commits; the whole history is a safety entry, so daily.
//   6. IDX-1332, whatever files changed: the ALWAYS set of scripts/ci/test-tiers.json: the custom lint rules (raw controls, motion, icons)
//      and the tests that read the whole source tree or pin a repo-wide count (wording, look, kit and source guards; the migration count
//      and fingerprints). One hop never selects them, so 54 guard failures and 5 raw buttons reached dev unseen on 21-22 Nov.
// Everything else (full suites, meta-tests, drift, live suites) is daily or pre-stable.
//   node scripts/dev/gate.mjs [--base origin/dev] [--title T] [--branch B] [--files <name-status file>] [--plan]
//   node scripts/dev/gate.mjs --safety <name|all> [--plan]       one safety entry by name (or all), whatever changed
// Output: one "PASS|FAIL <secs>s  <step>" line per step, then the step logs. Exit 0 pass, 1 fail, 2 usage.
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BRANCH_RE, LIGHT_PACKAGES, depsFromManifests, outsideNeedle, withDependents } from '../ci/classify-changes.mjs';
import { existingFromNameStatus, packageOfPath, readTests, runnerOf } from '../ci/related-tests.mjs';
import { findGitleaks } from '../ci/secret-scan.mjs';

export const TIERS_FILE = 'scripts/ci/test-tiers.json';
const CODE = /\.(ts|tsx|mts|cts|js|mjs|cjs|jsx|css|json)$/;
const TEST = /\.test\.(ts|tsx|mts|mjs|js|jsx)$/;
/** Root files every package reads: a change types-checks everything (tests: daily). */
const ROOT_WIDE = new Set(['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.base.json']);
const KEY = /\b([A-Z][A-Z0-9]+-\d+)\b/;

/** Pure: a tiers path pattern -> RegExp. "dir/" = everything under it, "*" = inside one folder, "**" = across folders, else exact. */
export function patternRe(p) {
  if (p.endsWith('/')) return new RegExp(`^${esc(p)}`);
  let re = '';
  for (let i = 0; i < p.length; i++) {
    if (p[i] === '*' && p[i + 1] === '*') { re += '.*'; i++; if (p[i + 1] === '/') i++; }
    else if (p[i] === '*') re += '[^/]*';
    else re += esc(p[i]);
  }
  return new RegExp(`^${re}$`);
}
const esc = (s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');

/** Pure: safety entries a set of changed paths touches. */
export function safetyFor(files, tiers) {
  return tiers.safety.filter((e) => e.paths.some((p) => { const re = patternRe(p); return files.some((f) => re.test(f)); }));
}

/** Pure: the package dir and package-relative path of a repo path, or null outside the packages. */
const inPackage = (f) => { const dir = packageOfPath(f); return dir ? { dir, rel: f.slice(dir.length + 1) } : null; };

/** Pure: package names (typecheck set) for changed paths. */
export function typecheckSet(files, deps) {
  if (files.some((f) => ROOT_WIDE.has(f))) return Object.keys(deps).sort();
  // A changelog fragment sits in packages/protocol but is not code: it does not make the change a protocol change.
  const changed = [...new Set(files.filter((f) => !f.includes('/changelog.d/')).map((f) => LIGHT_PACKAGES.find(([p]) => f.startsWith(p))?.[1]).filter(Boolean))];
  return withDependents(changed, deps);
}

/** Pure: "src/a/B.tsx" / "./B.js" / "src/a/index.ts" -> "src/a/B" / "src/a". Used to compare an import with a changed file. */
export function stem(p) {
  return p.replace(/\.(d\.ts|ts|tsx|mts|cts|js|jsx|mjs|cjs)$/, '').replace(/\/index$/, '');
}

const SPEC = /\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)|\bimport\s+['"]([^'"]+)['"]|\bvi\.mock\(\s*['"]([^'"]+)['"]/g;

/** Pure: package-relative module stems a test file imports (relative paths and the package's own "#alias" imports). */
export function importsOf(testRel, text, aliases = {}) {
  const dir = testRel.split('/').slice(0, -1);
  const out = new Set();
  for (const m of String(text).matchAll(SPEC)) {
    let s = m[1] ?? m[2] ?? m[3] ?? m[4];
    if (aliases[s]) s = aliases[s].replace(/^\.\//, '');
    else if (s.startsWith('.')) {
      const parts = [...dir];
      for (const seg of s.split('/')) { if (seg === '..') parts.pop(); else if (seg !== '.') parts.push(seg); }
      s = parts.join('/');
    } else continue;
    out.add(stem(s));
  }
  return out;
}

/**
 * Pure. One hop: the test files of one package that import a changed file directly, the test named after it (B.tsx -> B.test.tsx,
 * B.anything.test.tsx), and changed test files themselves. changed / tests: package-relative.
 */
export function directTests(changed, tests, aliases = {}) {
  const want = new Set(changed.map(stem));
  const names = new Set(changed.map((c) => stem(c).split('/').pop()));
  const out = new Set(changed.filter((c) => /\.test\.(ts|tsx|mts|mjs|js|jsx)$/.test(c)));
  for (const [t, text] of Object.entries(tests)) {
    const base = t.split('/').pop().replace(/\.test\.[a-z]+$/, '');
    if (names.has(base.split('.')[0]) && changed.some((c) => c.split('/').slice(0, -1).join('/') === t.split('/').slice(0, -1).join('/'))) { out.add(t); continue; }
    for (const s of importsOf(t, text, aliases)) if (want.has(s)) { out.add(t); break; }
  }
  return [...out].sort();
}

/**
 * Pure. The test groups for a change: one per package dir.
 *   files: changed repo paths that exist; tests: { repoPath: text } of every test file; tiers; safety: entries to run;
 *   aliases: (dir) => the package's "#name" imports; deep: true = vitest `related` (the whole import graph) instead of one hop.
 * One hop (the default): the tests that import a changed file directly or are named after it. `vitest related` follows every import,
 * so 7 changed renderer files selected 392 of 613 renderer test files (PR 1195, about 3 minutes); one hop selected 6.
 * Result: [{ dir, targets: [package-relative paths], exclude: [package-relative daily tests], deep, why: [...] }]
 */
export function planTests({ files, tests, tiers, safety, aliases = () => ({}), deep = false, always = [] }) {
  const daily = new Set(tiers.daily.flatMap((g) => g.tests));
  const changedSet = new Set(files);
  const groups = new Map();
  const get = (dir) => { if (!groups.has(dir)) groups.set(dir, { dir, targets: new Set(), sources: [], why: new Set() }); return groups.get(dir); };
  for (const f of files) {
    const p = inPackage(f);
    if (!p || f.includes('/changelog.d/') || !CODE.test(f)) continue;
    if (!/^(src|test|tests|__tests__|lab)\//.test(p.rel) && !TEST.test(p.rel)) { get(p.dir).why.add(`config or manifest changed (${p.rel}): no related tests, the daily run covers the suite`); continue; }
    get(p.dir).sources.push(p.rel);
  }
  for (const g of groups.values()) {
    if (!g.sources.length) continue;
    if (deep) { for (const r of g.sources) g.targets.add(r); g.why.add('related to changed files (whole import graph)'); continue; }
    const own = {};
    for (const [t, text] of Object.entries(tests)) if (t.startsWith(`${g.dir}/`) && (!daily.has(t) || changedSet.has(t))) own[t.slice(g.dir.length + 1)] = text;
    const hit = directTests(g.sources, own, aliases(g.dir));
    for (const t of hit) g.targets.add(t);
    g.why.add(`${hit.length} test(s) import or are named after the ${g.sources.length} changed file(s)`);
  }
  // A fragment is not a code change: its shape is not checked per change (open question), so 'changelog.d' pulls in nothing.
  const needles = [...new Set(files.map(outsideNeedle).filter((n) => n && n !== 'changelog.d'))];
  for (const [t, text] of Object.entries(tests)) {
    const p = inPackage(t);
    if (!p || daily.has(t)) continue;
    const hit = needles.filter((n) => text.includes(n));
    if (hit.length) { get(p.dir).targets.add(p.rel); get(p.dir).why.add(`names ${hit.join(', ')}`); }
  }
  for (const e of safety) for (const t of e.tests) {
    const p = inPackage(t);
    if (!p) continue;
    get(p.dir).targets.add(p.rel);
    get(p.dir).why.add(`safety: ${e.name}`);
  }
  // The ALWAYS set: tree-reading tests run on every change, daily-only or not.
  for (const t of always) {
    const p = inPackage(t);
    if (!p) continue;
    get(p.dir).targets.add(p.rel);
    get(p.dir).why.add('always: tree guards');
  }
  return [...groups.values()].filter((g) => g.targets.size).map((g) => ({
    dir: g.dir,
    targets: [...g.targets].sort(),
    // Daily-only tests never run per change, unless the change edits that test file itself.
    exclude: [...daily].filter((t) => t.startsWith(`${g.dir}/`) && !changedSet.has(t)).map((t) => t.slice(g.dir.length + 1)).sort(),
    deep,
    why: [...g.why],
  })).sort((a, b) => b.targets.length - a.targets.length);
}

/** Pure: the command for one test group. One hop names test files; deep mode asks the runner for everything that imports the targets. */
export function testCommand(g, kind) {
  if (!g.deep) {
    if (kind === 'jest') return ['pnpm', ['exec', 'jest', '--ci', '--passWithNoTests', '--runTestsByPath', ...g.targets]];
    return ['pnpm', ['exec', 'vitest', 'run', '--passWithNoTests', ...g.targets]];
  }
  if (kind === 'jest') return ['pnpm', ['exec', 'jest', '--ci', '--passWithNoTests', ...g.exclude.flatMap((e) => ['--testPathIgnorePatterns', esc(e)]), '--findRelatedTests', ...g.targets]];
  return ['pnpm', ['exec', 'vitest', 'related', '--run', '--passWithNoTests', ...g.exclude.flatMap((e) => ['--exclude', e]), ...g.targets]];
}

/** Pure (ticket 1384): the ALWAYS tests that sit in no package (scripts/**): they run with `node --test` from the repo root. */
export function outsidePackages(paths) { return paths.filter((t) => !inPackage(t)); }

/** Pure: the repo paths of the ALWAYS tests (tiers.always.tests: [{ path, why }]). */
export function alwaysTests(tiers) { return (tiers.always?.tests ?? []).map((t) => t.path); }

export function loadTiers(root) { return JSON.parse(readFileSync(join(root, TIERS_FILE), 'utf8')); }

function workspaceDeps(root) {
  const manifests = [];
  for (const [prefix, fallback] of LIGHT_PACKAGES) {
    try { const j = JSON.parse(readFileSync(join(root, prefix, 'package.json'), 'utf8')); manifests.push({ name: j.name || fallback, dependencies: j.dependencies, devDependencies: j.devDependencies }); } catch { /* not in this checkout */ }
  }
  return depsFromManifests(manifests);
}

function sh(cmd, args, cwd) {
  return new Promise((done) => {
    const out = [];
    const child = spawn(cmd, args, { cwd, env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' } });
    child.stdout.on('data', (d) => out.push(String(d)));
    child.stderr.on('data', (d) => out.push(String(d)));
    child.on('error', (e) => out.push(`${e.message}\n`));
    child.on('close', (code) => done({ ok: code === 0, out: out.join('') }));
  });
}

async function pool(items, limit, fn) {
  const res = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (next < items.length) { const i = next++; res[i] = await fn(items[i]); } }));
  return res;
}

function arg(argv, name) { const i = argv.indexOf(name); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : ''; }

async function main(argv) {
  const root = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
  const tiers = loadTiers(root);
  const dryRun = argv.includes('--plan');
  const steps = [];
  const logs = [];
  const step = async (name, fn) => {
    const t0 = Date.now();
    const r = dryRun ? { ok: true, out: '' } : await fn();
    const line = `${dryRun ? 'PLAN' : r.ok ? 'PASS' : 'FAIL'} ${String(Math.round((Date.now() - t0) / 1000)).padStart(4)}s  ${name}`;
    console.log(line);
    steps.push({ name, ok: r.ok });
    if (r.out) logs.push(`----- ${name} -----\n${r.out.trimEnd()}\n`);
  };

  const only = arg(argv, '--safety');
  let files;
  let safety;
  if (only) {
    safety = only === 'all' ? tiers.safety : tiers.safety.filter((e) => e.name === only);
    if (!safety.length) { console.error(`no safety entry "${only}"; names: ${tiers.safety.map((e) => e.name).join(', ')}`); return 2; }
    files = [];
  } else {
    const base = arg(argv, '--base') || 'origin/dev';
    const title = arg(argv, '--title');
    const branch = arg(argv, '--branch') || execFileSync('git', ['-C', root, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' }).trim();
    const ns = arg(argv, '--files') ? readFileSync(arg(argv, '--files'), 'utf8') : execFileSync('git', ['-C', root, 'diff', '--name-status', '--no-renames', `${base}...HEAD`], { encoding: 'utf8' }) // what the branch brings, not what dev gained since;
    files = existingFromNameStatus(ns);
    const all = ns.split('\n').map((l) => l.split('\t')[1]).filter(Boolean); // deleted ones too: typecheck and safety paths see them
    safety = safetyFor(all, tiers);
    console.log(`gate: ${all.length} changed file(s) against ${base}`);
    if (title) await step('PR title has a ticket key', async () => ({ ok: KEY.test(title), out: KEY.test(title) ? '' : `no key like IDX-12 in: ${title}` }));
    // IDX-1416: no key or token in what the branch brings (gitleaks over base..HEAD, under a second; skips with one line where gitleaks is missing).
    // The step name says so when gitleaks is missing: local-gate.sh keeps only the step lines in its summary.
    await step(`secret scan (gitleaks): the branch commits${findGitleaks() ? '' : ' (SKIPPED: gitleaks is not installed on this Mac)'}`, () => sh('node', [join(root, 'scripts/ci/secret-scan.mjs'), '--base', base], root));
    // Not a refusal: the merge script (local-gate.sh) checks a local merge of the PR head onto the current dev, so a branch behind dev is fine.
    try { execFileSync('git', ['-C', root, 'merge-base', '--is-ancestor', base, 'HEAD']); console.log('note: the branch contains the dev tip'); }
    catch { console.log(`note: the branch is behind ${base}; these checks see the branch alone (local-gate.sh checks the merge with the current dev)`); }
    const tc = typecheckSet(all, workspaceDeps(root));
    console.log(`typecheck: ${tc.join(',') || '-'}`);
    if (tc.length) await step(`typecheck (incremental, no test files): ${tc.length} package(s)`, () => sh('node', [join(root, 'scripts/dev/typecheck-fast.mjs'), ...tc], root));
    // Root and script PRs: the one static check of the old full lane that is not in the safety set (personal strings and the protocol
    // snapshot are). drift:fakes is daily.
    if (all.some((f) => f === 'README.md' || f === 'package.json' || f === 'apps/desktop/package.json')) await step('README version matches package.json', () => sh('node', [join(root, 'scripts/check-readme-version.mjs')], root));
  }
  const verdict = () => {
    if (logs.length) console.log(`\n${logs.join('\n')}`);
    const failed = steps.filter((s) => !s.ok);
    console.log(`\ngate: ${failed.length ? `FAILED (${failed.map((s) => s.name).join('; ')})` : 'PASSED'}`);
    return failed.length ? 1 : 0;
  };
  if (!only && process.env.GATE_TESTS !== '1') { console.log('tests: not run (IDX-1897: code sanity only; GATE_TESTS=1 runs them)'); return verdict(); }
  console.log(`safety: ${safety.map((e) => e.name).join(', ') || '-'}`);
  const aliases = (dir) => { try { return JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8')).imports ?? {}; } catch { return {}; } };
  // --safety <name> runs that entry alone; a change runs the ALWAYS set too.
  const always = only ? [] : alwaysTests(tiers);
  if (!only) console.log(`always: ${tiers.always?.name ?? '-'} (${always.length} test file(s), ${(tiers.always?.commands ?? []).length} lint rule(s))`);
  if (!only) for (const cmd of tiers.always?.commands ?? []) await step(`always ${cmd.slice(1).join(' ')}`, () => sh(cmd[0], cmd.slice(1), root));
  // Ticket 1384: an ALWAYS test outside every package (scripts/**/*.test.mjs) has no package runner, so planTests drops it; it runs here.
  const loose = outsidePackages(always);
  if (loose.length) await step(`always node --test: ${loose.length} script test(s)`, () => sh('node', ['--test', ...loose], root));
  const groups = planTests({ files, tests: only ? {} : readTests(root), tiers, safety, aliases, deep: process.env.GATE_RELATED === 'deep', always });
  for (const g of groups) console.log(`tests ${g.dir}: ${g.targets.length} target(s), ${g.exclude.length} daily-only excluded (${g.why.join('; ')})`);
  if (dryRun) for (const g of groups) { const [c, a] = testCommand(g, runnerOf(root, g.dir)); console.log(`   (cd ${g.dir} && ${c} ${a.join(' ')})`); }
  const limit = Math.max(1, Number(process.env.RELATED_JOBS) || 2);
  await pool(groups, limit, async (g) => {
    const [c, a] = testCommand(g, runnerOf(root, g.dir));
    await step(`tests ${g.dir}`, async () => {
      const r1 = await sh(c, a, join(root, g.dir));
      if (r1.ok) return r1;
      const r2 = await sh(c, a, join(root, g.dir));
      return { ok: r2.ok, out: `attempt 1 failed:\n${r1.out}\n${r2.ok ? 'attempt 2 passed (attempt 1 was a flake)' : 'attempt 2 failed too:'}\n${r2.ok ? '' : r2.out}` };
    });
  });
  for (const e of safety) for (const cmd of e.commands ?? []) await step(`safety ${e.name}: ${cmd.join(' ')}`, () => sh(cmd[0], cmd.slice(1), root));
  return verdict();
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) process.exit(await main(process.argv.slice(2)));
