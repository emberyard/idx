#!/usr/bin/env node
// IDX-843: `pnpm check:pr`. Run before opening a PR. Reproduces locally, offline, the rules CI enforces so the first CI round passes.
// Reads `git diff origin/main...HEAD` (+ uncommitted/untracked files), runs only what those files can break, in parallel,
// prints one PASS/FAIL/SKIP line per check with the exact fix command, then the total time. Exit 1 on any FAIL.
// IDX-867: it first fetches origin/main (the only network step) and, if the branch is behind, rebases it when that is safe or stops with the fix line;
// CI tests the PR merged into the newest main, so a pass on an old base proves nothing. `--no-fetch` (or CHECK_PR_NO_FETCH=1) skips the fetch for offline work.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cpus } from 'node:os';
import { isFragmentFor, line, plan, ticketFromBranch } from './check-pr-lib.mjs';
import { syncBase } from './check-pr-sync.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 64 << 20 }).split('\n').filter(Boolean);
const t0 = Date.now();

const sync = syncBase(root, { fetch: !(process.argv.includes('--no-fetch') || process.env.CHECK_PR_NO_FETCH) });
console.log(`check:pr  base: ${sync.ok ? '' : 'STOP: '}${sync.message}`);
if (!sync.ok) process.exit(1);

let branch = '';
let files = [];
try {
  branch = git('rev-parse', '--abbrev-ref', 'HEAD')[0] ?? '';
  files = [...new Set([
    ...git('diff', '--name-only', 'origin/main...HEAD'),
    ...git('diff', '--name-only', 'HEAD'),
    ...git('ls-files', '-o', '--exclude-standard'),
  ])].sort();
} catch (e) {
  console.error(`check:pr: cannot read the diff against origin/main (${e instanceof Error ? e.message.split('\n')[0] : e}). Run: git fetch origin main`);
  process.exit(2);
}
const key = ticketFromBranch(branch);
const { byPackage, typecheck, flags } = plan(files);
console.log(`check:pr  branch=${branch}  ticket=${key ?? '(none)'}  changed=${files.length} file(s)  packages=${[...byPackage.keys()].join(', ') || '-'}`);

const pkgBin = (dir, bin) => join(root, dir, 'node_modules/.bin', bin);
const vitest = (dir, args) => ({ cmd: pkgBin(dir, 'vitest'), args, cwd: join(root, dir) });
const node = (args) => ({ cmd: process.execPath, args, cwd: root });
const hasVitest = (dir) => { try { return /vitest/.test(JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8')).scripts?.test ?? ''); } catch { return false; } };

/** steps: { name, run: () => {cmd,args,cwd} | 'skip' | {fail: msg} , fix } */
const steps = [];
const add = (name, spec, fix) => steps.push({ name, spec, fix });
const skip = (cond) => (cond ? null : 'skip');

// 1. Changelog fragment for this branch's ticket (CI: packages/protocol test/changelog-fragments.test.ts + release-notes --check).
if (branch === 'main' || !files.length) add('changelog fragment for the ticket', 'skip');
else if (!key) add('changelog fragment for the ticket', { fail: 'branch name has no ticket key like feat/IDX-12-name' }, 'rename the branch: git branch -m feat/IDX-<n>-<name>');
else {
  const dir = 'packages/protocol/changelog.d';
  const has = (existsSync(join(root, dir)) ? readdirSync(join(root, dir)) : []).some((n) => isFragmentFor(`${dir}/${n}`, key));
  add('changelog fragment for the ticket', has ? 'skip-pass' : { fail: `no packages/protocol/changelog.d/${key}.json` }, `write packages/protocol/changelog.d/${key}.json, for tooling-only work {"behind":["one plain line"]} (docs/DEVELOPING.md "changelog")`);
}
add('changelog fragments valid', vitest('packages/protocol', ['run', 'test/changelog-fragments.test.ts']), 'fix the named fragment in packages/protocol/changelog.d/ (see the failure below)');
add('changelog has entry for version', node(['scripts/release-notes.ts', '--check']), 'add the version entry in packages/protocol/src/changelog.ts');
add('README version matches package.json', node(['scripts/check-readme-version.mjs']), 'update the version in README.md header line');
add('no personal strings in shipped source', node(['scripts/check-personal-strings.mjs']), 'remove the string, or add a reason in scripts/personal-strings.allow.json');
if (flags.versionBump) add('rollback schema table', node(['scripts/check-rollback-schemas.mjs']), 'add the previous release to ROLLBACK.knownSchemas in packages/protocol/src/config.ts');

// Renderer guards.
const rv = (name, tests, fix, when) => add(name, when ? vitest('apps/renderer', ['run', ...tests]) : 'skip', fix);
rv('product name + tokens guard (renderer)', ['src/lib/tokenGuard.test.ts'], 'use PRODUCT_NAME / tokens; the literal product name is banned even in comments', flags.rendererGuards);
rv('no bare numeric literals (renderer)', ['src/lib/constantsLint.test.ts'], 'move the number to packages/protocol/src/config.ts or tokens', flags.rendererGuards);
rv('one definition of waiting for you (renderer)', ['src/store/needsYouSites.test.ts'], 'count through store/needsYou.ts, or add the file to NOT_A_COUNT with the reason', flags.renderer);
rv('docs/KT.md in sync', ['src/guide/InAppGuide.test.tsx'], 'UPDATE_KT=1 pnpm --filter @idx/renderer exec vitest run src/guide/InAppGuide.test.tsx', flags.kt);
rv('transcript row-count budgets', ['src/chat/TranscriptPaging.test.tsx', 'src/app/perf-budgets.test.tsx'], 'keep rendered rows within the budgets in config.ts (see the failure below)', flags.renderer);
// ticket 1164 (wave 3 kit): the three ratchets on hand-built controls. Each runs when its own surface (or the scanner) changes; a count may only go down.
const kitScanner = files.some((f) => /^scripts\/lint\/kit-(scan|baseline)/.test(f));
const jest = (dir, args) => ({ cmd: pkgBin(dir, 'jest'), args, cwd: join(root, dir) });
add('kit guard: desktop controls (renderer)', files.some((f) => /^apps\/renderer\/src\/.*\.tsx$/.test(f)) || kitScanner ? vitest('apps/renderer', ['run', 'src/ui/kitGuard.test.ts']) : 'skip', 'use the kit (Button, Select, Dialog, Row, Meter...) instead of a hand-built control; the baselines only go down: node scripts/lint/kit-baseline.mjs desktop');
add('kit guard: phone web controls', files.some((f) => f.startsWith('apps/phone/')) || kitScanner ? vitest('apps/phone', ['run', 'src/kit/kitGuard.test.ts']) : 'skip', 'use the component from apps/phone/src/kit; lower the baseline with node scripts/lint/kit-baseline.mjs phone');
add('kit guard: native controls (mobile)', files.some((f) => f.startsWith('apps/mobile/')) || kitScanner ? jest('apps/mobile', ['--ci', 'kitGuard', 'kitContract']) : 'skip', 'use the component from apps/mobile/src/kit; lower the baseline with node scripts/lint/kit-baseline.mjs native');
add('spacing + radius scale (warns until every polish lane merged)', flags.styleScan ? node(['scripts/lint/spacing-radius.mjs']) : 'skip', 'use the spacing steps and radius names in docs (see scripts/lint/spacing-radius.mjs output); allow-list: scripts/lint/spacing-radius.allow.json');
add('icons + focus-ring rules', flags.styleScan ? node(['scripts/lint/icons.mjs']) : 'skip', 'use size-icon / size-icon-sm / size-icon-status / size-icon-lg; keep the svg.lucide stroke rule in styles.css');
add('third-party notices up to date', flags.notices ? vitest('apps/desktop', ['run', 'src/notices/notices.test.ts']) : 'skip', 'pnpm --filter @idx/desktop notices');

// Host-side cheap guards CI runs in `check`.
add('fake CLIs match captures', flags.host ? node(['scripts/drift-fakes.mjs']) : 'skip', 'pnpm drift:fakes shows the drift; update the fake or record again');
add('phone protocol compatible', flags.host ? node(['scripts/compat/snapshot.mjs', '--check']) : 'skip', 'a method/event/field a phone uses was removed or renamed: restore it');
add('check:pr script tests', files.some((f) => f.startsWith('scripts/dev/check-pr')) ? node(['--test', 'scripts/dev/check-pr.test.mjs', 'scripts/dev/check-pr-sync.test.mjs']) : 'skip', 'node --test scripts/dev/check-pr.test.mjs scripts/dev/check-pr-sync.test.mjs');

// Related tests: tests that are, or import, the changed files (vitest related; no network).
for (const [dir, rel] of [...byPackage].sort()) {
  const existing = rel.filter((r) => existsSync(join(root, dir, r)) && /\.(ts|tsx|js|mjs)$/.test(r));
  if (!hasVitest(dir) || !existing.length) continue;
  add(`tests related to ${dir}`, vitest(dir, ['related', '--run', ...existing]), `pnpm --dir ${dir} exec vitest related --run <file>`);
}
// Types only where something changed (plus packages that import it).
for (const dir of typecheck) {
  add(`typecheck ${dir}`, { cmd: 'pnpm', args: ['--dir', join(root, dir), 'run', 'typecheck'], cwd: root }, `pnpm --dir ${dir} run typecheck`);
}

const TIMEOUT_MS = 10 * 60 * 1000;
const run = (spec) => new Promise((resolve) => {
  const chunks = [];
  const child = spawn(spec.cmd, spec.args, { cwd: spec.cwd, env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', CI: '1' } });
  const timer = setTimeout(() => { child.kill('SIGTERM'); chunks.push('\n[check:pr] timed out after 10 min\n'); }, TIMEOUT_MS);
  child.stdout.on('data', (d) => chunks.push(String(d)));
  child.stderr.on('data', (d) => chunks.push(String(d)));
  child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, out: `${e.message}\n` }); });
  child.on('close', (code) => { clearTimeout(timer); resolve({ ok: code === 0, out: chunks.join('') }); });
});

const results = new Array(steps.length);
const limit = Math.max(2, Math.min(4, cpus().length - 2));
let next = 0;
async function worker() {
  while (next < steps.length) {
    const i = next++;
    const s = steps[i];
    const start = Date.now();
    if (s.spec === 'skip') results[i] = { ok: 'skip', ms: 0, out: '' };
    else if (s.spec === 'skip-pass') results[i] = { ok: true, ms: 0, out: '' };
    else if (s.spec.fail) results[i] = { ok: false, ms: 0, out: s.spec.fail };
    else { const r = await run(s.spec); results[i] = { ...r, ms: Date.now() - start }; }
  }
}
await Promise.all(Array.from({ length: limit }, worker));

let failed = 0;
for (const [i, s] of steps.entries()) {
  const r = results[i];
  if (r.ok === false) failed++;
  console.log(line(s.name, r.ok, r.ms, s.fix));
}
for (const [i, s] of steps.entries()) {
  if (results[i].ok !== false) continue;
  const tail = results[i].out.trim().split('\n').slice(-30).join('\n');
  console.log(`\n--- ${s.name} (last 30 lines) ---\n${tail}`);
}
const total = ((Date.now() - t0) / 1000).toFixed(1);
console.log(`\ncheck:pr ${failed ? `FAILED (${failed})` : 'PASSED'}  total ${total}s  (${steps.filter((_, i) => results[i].ok === true).length} passed, ${steps.filter((_, i) => results[i].ok === 'skip').length} skipped)`);
process.exit(failed ? 1 : 0);
