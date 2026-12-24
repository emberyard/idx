#!/usr/bin/env node
// IDX-843: `pnpm check:pr`. Run before every push. Reproduces locally, offline, the rules CI enforces so the first CI round passes.
// IDX-1207: the base branch is a parameter. Order: `--base <branch>`, env CHECK_PR_BASE, the open PR's base (gh), the nearer of origin/dev and
// origin/main, default origin/dev. The first line prints the base and why. Reads `git diff origin/<base>...HEAD` (+ uncommitted/untracked files),
// runs the same checks the CI jobs run (see CI_JOBS in check-pr-lib.mjs) but only the ones those files can break, in parallel (bounded by CPU count),
// prints one PASS/FAIL/SKIP line per check with the exact fix command, then the total time. Exit 1 on any FAIL.
// IDX-867: it first fetches that one base (the only network step) and, if the branch is behind, STOPS with the exact `git merge origin/<base>` line.
// It never rebases unless `--rebase` is given (clean, never-pushed branch only). CI tests the PR merged into the newest base, so a pass on an old base proves nothing.
// Flags: --base <branch>  --rebase  --no-fetch (or CHECK_PR_NO_FETCH=1)  --build (also build changed packages)  --full (whole renderer suite, as CI runs it).
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cpus } from 'node:os';
import { line, PACKAGE_DIRS, parseArgs, plan, ticketFromBranch } from './check-pr-lib.mjs';
import { resolveBase, syncBase } from './check-pr-sync.mjs';
import { classify, depsFromManifests, LIGHT_PACKAGES } from '../ci/classify-changes.mjs';
import { loadGuardMap } from '../ci/guard-map.mjs';
import { commandFor, planRelated, readTests, runnerOf } from '../ci/related-tests.mjs';
import { findGitleaks } from '../ci/secret-scan.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 64 << 20 }).split('\n').filter(Boolean);
const t0 = Date.now();

const opts = parseArgs(process.argv.slice(2), process.env);
if (opts.unknown.length) {
  console.error(`check:pr: unknown argument(s): ${opts.unknown.join(' ')}. Known: --base <branch> --rebase --no-fetch --build --full`);
  process.exit(2);
}
const resolved = resolveBase(root, { baseArg: opts.base });
const base = resolved.base;
const baseRef = `origin/${base}`;
console.log(`check:pr  base: ${baseRef} (${resolved.reason})`);
const sync = syncBase(root, { base, fetch: opts.fetch, rebase: opts.rebase });
console.log(`check:pr  sync: ${sync.ok ? '' : 'STOP: '}${sync.message}`);
if (!sync.ok) process.exit(1);

let branch = '';
let files = [];
let committed = [];
try {
  branch = git('rev-parse', '--abbrev-ref', 'HEAD')[0] ?? '';
  committed = git('diff', '--name-only', `${baseRef}...HEAD`);
  files = [...new Set([
    ...committed,
    ...git('diff', '--name-only', 'HEAD'),
    ...git('ls-files', '-o', '--exclude-standard'),
  ])].sort();
} catch (e) {
  console.error(`check:pr: cannot read the diff against ${baseRef} (${e instanceof Error ? e.message.split('\n')[0] : e}). Run: git -C ${root} fetch origin ${base}`);
  process.exit(2);
}
const key = ticketFromBranch(branch);
const { byPackage, typecheck, flags } = plan(files);
console.log(`check:pr  branch=${branch}  ticket=${key ?? '(none)'}  changed=${files.length} file(s)  packages=${[...byPackage.keys()].join(', ') || '-'}`);

// The CI lane (scripts/ci/classify-changes.mjs, the same code the `changes` job runs). Light lane: a PR into dev whose files sit inside workspace packages.
const deps = depsFromManifests(LIGHT_PACKAGES.map(([prefix, fallback]) => {
  try { const j = JSON.parse(readFileSync(join(root, prefix, 'package.json'), 'utf8')); return { name: j.name || fallback, dependencies: j.dependencies, devDependencies: j.devDependencies }; } catch { return { name: fallback }; }
}));
let guardMap = null;
try { guardMap = loadGuardMap(root); } catch { /* unreadable guard map: the classifier then says full lane */ }
const lane = classify({ branch, base, sameRepo: true, nameStatus: files.map((f) => `M\t${f}`).join('\n'), diff: '', deps, guardMap });
const guardTests = (lane.guards ?? '').split(',').filter(Boolean);
console.log(`check:pr  CI lane: ${lane.lane}  (${lane.reason})${guardTests.length ? `  guard tests: ${guardTests.length}` : ''}`);

const pkgBin = (dir, bin) => join(root, dir, 'node_modules/.bin', bin);
const vitest = (dir, args) => ({ cmd: pkgBin(dir, 'vitest'), args, cwd: join(root, dir) });
const node = (args) => ({ cmd: process.execPath, args, cwd: root });
const hasVitest = (dir) => { try { return /vitest/.test(JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8')).scripts?.test ?? ''); } catch { return false; } };

/** steps: { name, run: () => {cmd,args,cwd} | 'skip' | {fail: msg} , fix } */
const steps = [];
const add = (name, spec, fix) => steps.push({ name, spec, fix });
const skip = (cond) => (cond ? null : 'skip');

// 1. Fragments that exist stay well formed (a PR needs no fragment: IDX-1275).
add('changelog fragments valid', vitest('packages/protocol', ['run', 'test/changelog-fragments.test.ts']), 'fix the named fragment in packages/protocol/changelog.d/ (see the failure below)');
add('changelog has entry for version', node(['scripts/release-notes.ts', '--check']), 'add the version entry in packages/protocol/src/changelog.ts');
add('README version matches package.json', node(['scripts/check-readme-version.mjs']), 'update the version in README.md header line');
add('no personal strings in shipped source', node(['scripts/check-personal-strings.mjs']), 'remove the string, or add a reason in scripts/personal-strings.allow.json');
// IDX-1416: the gate's secret scan, plus staged, unstaged and untracked files. SKIP (not FAIL) where gitleaks is not installed.
add(`secret scan (gitleaks)${findGitleaks() ? '' : ': gitleaks not installed'}`, findGitleaks() ? node(['scripts/ci/secret-scan.mjs', '--base', baseRef, '--worktree']) : 'skip', 'remove the value (rotate it if it was ever real); a checked fake goes in .gitleaks.toml: one file, its rule, the exact value');
if (flags.versionBump) add('rollback schema table', node(['scripts/check-rollback-schemas.mjs']), 'add the previous release to ROLLBACK.knownSchemas in packages/protocol/src/config.ts');

// IDX-1207: CI job `ticket-key`: the PR title carries a Jira key. Read from the open PR (gh); nothing to check before the PR exists.
{
  const t = resolved.pr?.title;
  if (t === undefined || t === null) add('PR title has a Jira key (CI ticket-key)', 'skip');
  else add('PR title has a Jira key (CI ticket-key)', /\b[A-Z][A-Z0-9]+-\d+\b/.test(t) ? 'skip-pass' : { fail: `PR title has no key like IDX-83: ${t}` }, `gh pr edit ${resolved.pr.number ?? ''} --title "IDX-<n> ${t}"`);
}
add('stale live selectors (CI check, light)', files.some((f) => /^(apps|packages)\//.test(f) || f.startsWith('scripts/live/')) ? { cmd: 'pnpm', args: ['--dir', root, 'run', 'live:stale'], cwd: root } : 'skip', 'a live suite names a test id that no longer exists: update scripts/live/*, see the output below');
add('product docs pack (CI changes job)', files.some((f) => f.startsWith('docs/') || f.startsWith('scripts/ci/')) ? node(['--test', 'scripts/ci/product-docs.test.mjs']) : 'skip', 'the docs pack rulings (safety rules, names) are pinned by scripts/ci/product-docs.test.mjs: fix the doc or the ruling');
// IDX-1207: the control lint, as CI's `light` job runs it. The type half of scripts/lint.mjs is the typecheck steps below (changed packages and dependents).
add('lint: raw controls (CI light)', flags.anySource ? node(['scripts/lint/raw-controls.mjs']) : 'skip', 'node scripts/lint/raw-controls.mjs shows the control; use the kit part');
if (guardTests.length) {
  // CI job `guards`: tests in another package that read the files this PR changed (scripts/ci/guard-map.json), one vitest run per package.
  const byDir = new Map();
  for (const t of guardTests) {
    const dir = PACKAGE_DIRS.filter((d) => t.startsWith(`${d}/`)).sort((a, b) => b.length - a.length)[0];
    if (dir) byDir.set(dir, [...(byDir.get(dir) ?? []), t.slice(dir.length + 1)]);
  }
  for (const [dir, tests] of byDir) add(`guard tests ${dir} (CI guards)`, vitest(dir, ['run', ...tests]), `pnpm --dir ${dir} exec vitest run ${tests.join(' ')}`);
}

// Renderer guards.
const rv = (name, tests, fix, when) => add(name, when ? vitest('apps/renderer', ['run', ...tests]) : 'skip', fix);
rv('product name + tokens guard (renderer)', ['src/lib/tokenGuard.test.ts'], 'use PRODUCT_NAME / tokens; the literal product name is banned even in comments', flags.rendererGuards);
rv('wording guards: glossary + plain words (renderer)', ['src/glossary.test.ts', 'src/uxWriting.test.ts'], 'use the GLOSSARY word (see GLOSSARY.banned in packages/protocol/src/config.ts) and the plain wording the failure names; edit the text, not the test', flags.wording);
rv('one definition of waiting for you (renderer)', ['src/store/needsYouSites.test.ts'], 'count through store/needsYou.ts, or add the file to NOT_A_COUNT with the reason', flags.renderer);
rv('docs/KT.md in sync', ['src/settings/knowledgeTransfer.test.tsx'], 'UPDATE_KT=1 pnpm --filter @idx/renderer exec vitest run src/settings/knowledgeTransfer.test.tsx', flags.kt);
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
// IDX-1635: the journeys. Real CLI sentences (packages/protocol/fixtures/real-cli) through the host, chat<->terminal handoff at every timing, and a
// Claude terminal launch against slow login shells on the chat's own account. Runs whenever host code, the protocol or the journeys change. About 25 s.
add('journeys: real CLI shapes + host flows (IDX-1635)', flags.host || files.some((f) => /^(apps\/host\/(src|test\/journeys)\/|packages\/salvage-pty\/|packages\/protocol\/(fixtures\/real-cli|test\/real-shapes))/.test(f))
  ? { seq: [vitest('packages/protocol', ['run', 'test/real-shapes.test.ts']), vitest('apps/host', ['run', 'test/journeys'])] } : 'skip',
  'pnpm check:journeys; a fake printed a sentence the real CLI never did (fix the fake, or add the real line with its source to packages/protocol/fixtures/real-cli), or a flow broke under a slow shell / a late Back to chat');
// IDX-1635 step 2: the renderer journeys. The real host in-process, the real client and store boot, the real picker and account menu. About 6 s warm, 18 s cold.
add('journeys: renderer on the real host (IDX-1635)', flags.host || files.some((f) => /^(apps\/renderer\/(journeys\/|vitest\.journeys|src\/(composer|accounts|usage|host|store\/(hydrate|actions|profiles))\b)|apps\/host\/src\/(accounts|sessions)\/|packages\/protocol\/src\/(limit|config-limit))/.test(f))
  ? vitest('apps/renderer', ['run', '-c', 'vitest.journeys.config.ts']) : 'skip',
  'pnpm --dir apps/renderer exec vitest run -c vitest.journeys.config.ts; a chip, picker row or account figure disagrees with what the real host holds (fix the component, not the journey)');
add('fake CLIs match captures', flags.host ? node(['scripts/drift-fakes.mjs']) : 'skip', 'pnpm drift:fakes shows the drift; update the fake or record again');
add('phone protocol compatible', flags.host ? node(['scripts/compat/snapshot.mjs', '--check']) : 'skip', 'a method/event/field a phone uses was removed or renamed: restore it');
// IDX-1365: every iPhone app build that is out still pairs with and connects to a Mac from this tree, as a caller on the Wi-Fi (each app's own
// code, from the commit it shipped; scripts/compat/shipped-phones.json). Runs when the Mac's phone side, or code a phone bundles, changes.
const phoneSide = (f) => /^apps\/host\/src\/(phone\/|start-host\.ts|index\.ts)/.test(f) || /^packages\/(phone-relay|phone-core|link)\//.test(f)
  || /^packages\/protocol\/src\/(config(-phone[^/]*|-compat)?\.ts|phone-ways\.ts|schemas\/)/.test(f) || f.startsWith('scripts/compat/shipped-phone') || f === 'apps/host/test/phone-shipped-compat.harness.test.ts';
add('shipped iPhone apps still pair (Wi-Fi caller)', files.some(phoneSide) ? node(['scripts/compat/shipped-phones.mjs']) : 'skip', 'a host change broke a phone that is out: node scripts/compat/shipped-phones.mjs prints each request and answer; fix the host (a phone gets new JS only after it pairs)');
add('check:pr script tests', files.some((f) => f.startsWith('scripts/dev/check-pr')) ? node(['--test', 'scripts/dev/check-pr.test.mjs', 'scripts/dev/check-pr-sync.test.mjs']) : 'skip', 'node --test scripts/dev/check-pr.test.mjs scripts/dev/check-pr-sync.test.mjs');

// Related tests, the same plan as CI's fast lane (scripts/ci/related-tests.mjs, jobs `light` / `renderer-test-light`): tests that import the
// changed files, every file-reading test of those packages, and the tests that name a changed doc, fragment or live script. --full runs the
// whole renderer suite as the post-merge run does.
{
  const pkgNames = lane.light ? (lane.packages ?? '').split(',').filter(Boolean)
    : [...byPackage.keys()].map((d) => LIGHT_PACKAGES.find(([prefix]) => prefix === `${d}/`)?.[1]).filter(Boolean);
  let guardList = [];
  try { guardList = (guardMap?.guards ?? []).map((g) => g.test); } catch { /* none */ }
  const existingFiles = files.filter((f) => existsSync(join(root, f)));
  const plans = planRelated({ files: existingFiles, packages: pkgNames, tests: readTests(root), runner: (d) => runnerOf(root, d), guardTests: guardList });
  for (const p of plans) {
    const kind = runnerOf(root, p.dir);
    const isRenderer = p.dir === 'apps/renderer';
    const name = isRenderer ? 'renderer tests (CI renderer-test-light; --full: the post-merge renderer-test)' : `tests related to ${p.dir} (CI light)`;
    if (isRenderer && opts.full) { add(name, vitest(p.dir, ['run']), 'pnpm --filter @idx/renderer exec vitest run'); continue; }
    const [cmd, args] = commandFor(p, kind);
    add(name, { cmd, args, cwd: join(root, p.dir) }, `pnpm --dir ${p.dir} ${args.join(' ').slice(0, 160)}${args.join(' ').length > 160 ? ' ...' : ''}`);
  }
  if (opts.full && !plans.some((p) => p.dir === 'apps/renderer') && flags.rendererGuards) add('renderer tests (CI renderer-test-light; --full: the post-merge renderer-test)', vitest('apps/renderer', ['run']), 'pnpm --filter @idx/renderer exec vitest run');
}
// Types only where something changed (plus packages that import it).
for (const dir of typecheck) {
  add(`typecheck ${dir}`, { cmd: 'pnpm', args: ['--dir', join(root, dir), 'run', 'typecheck'], cwd: root }, `pnpm --dir ${dir} run typecheck`);
}
// CI light-build / check-build: build the changed packages with what they depend on ("name..."), and their dependents. Heavy, so opt-in.
if (opts.build && typecheck.length) {
  const names = typecheck.map((d) => { try { return JSON.parse(readFileSync(join(root, d, 'package.json'), 'utf8')).name; } catch { return null; } }).filter(Boolean);
  add('build changed packages (CI light-build / check-build)', { cmd: 'pnpm', args: ['--dir', root, '-r', '--if-present', ...names.map((n) => `--filter=${n}...`), 'build'], cwd: root }, 'pnpm --dir ' + root + ' -r --if-present --filter "<package>..." build');
}
// IDX-1275: the `appearance` list and job are deleted; look and wording checks run in the daily report (scripts/dev/daily.sh).

const TIMEOUT_MS = 10 * 60 * 1000;
const run = (spec) => new Promise((resolve) => {
  const chunks = [];
  const child = spawn(spec.cmd, spec.args, { cwd: spec.cwd, env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', CI: '1', VITEST_MAX_WORKERS: process.env.VITEST_MAX_WORKERS ?? '6', JEST_WORKERS: process.env.JEST_WORKERS ?? '6' } });
  const timer = setTimeout(() => { child.kill('SIGTERM'); chunks.push('\n[check:pr] timed out after 10 min\n'); }, TIMEOUT_MS);
  child.stdout.on('data', (d) => chunks.push(String(d)));
  child.stderr.on('data', (d) => chunks.push(String(d)));
  child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, out: `${e.message}\n` }); });
  child.on('close', (code) => { clearTimeout(timer); resolve({ ok: code === 0, out: chunks.join('') }); });
});

const results = new Array(steps.length);
// Never oversubscribe the machine: at most 3 heavy checks at once (and never more than a third of the cores); CHECK_PR_JOBS overrides.
const limit = Number(process.env.CHECK_PR_JOBS) || Math.max(1, Math.min(3, Math.floor(cpus().length / 3)));
let next = 0;
async function worker() {
  while (next < steps.length) {
    const i = next++;
    const s = steps[i];
    const start = Date.now();
    if (s.spec === 'skip') results[i] = { ok: 'skip', ms: 0, out: '' };
    else if (s.spec === 'skip-pass') results[i] = { ok: true, ms: 0, out: '' };
    else if (s.spec.fail) results[i] = { ok: false, ms: 0, out: s.spec.fail };
    else if (s.spec.seq) {
      // Steps that must follow each other (tokens build, then the tests that read it); stops at the first failure.
      let out = '';
      let ok = true;
      for (const part of s.spec.seq) { const r = await run(part); out += r.out; if (!r.ok) { ok = false; break; } }
      results[i] = { ok, ms: Date.now() - start, out };
    } else { const r = await run(s.spec); results[i] = { ...r, ms: Date.now() - start }; }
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
const ran = steps.map((s, i) => ({ s, r: results[i] })).filter((x) => x.r.ok !== 'skip' && x.r.ms > 0).sort((a, b) => b.r.ms - a.r.ms);
console.log(`\nran ${ran.length} check(s), at most ${limit} at once, VITEST_MAX_WORKERS=${process.env.VITEST_MAX_WORKERS ?? '6'}; slowest first:`);
for (const x of ran) console.log(`  ${(x.r.ms / 1000).toFixed(1).padStart(6)}s  ${x.r.ok ? 'PASS' : 'FAIL'}  ${x.s.name}`);
const total = ((Date.now() - t0) / 1000).toFixed(1);
console.log(`\ncheck:pr ${failed ? `FAILED (${failed})` : 'PASSED'}  total ${total}s  (${steps.filter((_, i) => results[i].ok === true).length} passed, ${steps.filter((_, i) => results[i].ok === 'skip').length} skipped)`);
process.exit(failed ? 1 : 0);
