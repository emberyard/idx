#!/usr/bin/env node
// IDX-844: decides which CI lane a pull request needs. Called by the `changes` job in .github/workflows/ci.yml.
//   node scripts/ci/classify-changes.mjs --branch <head ref> --title <PR title> --same-repo <true|false> --name-status <file> --diff <file>
// Lanes:
//   notes         every changed file is a doc, a design note, a changelog fragment or a script CI never runs (IDX-784). Heavy jobs skipped.
//   release-bump  a release version-bump PR (scripts/release/release.mjs) and NOTHING else. Heavy jobs skipped, the small
//                 `release-bump-fast` job runs the tests that guard what a bump touches.
//   full          everything else. Any doubt (bad input, an unknown file, an unexpected status, a diff line we do not recognise) is full.
// Output: lane=, heavy=, fast=, light=, renderer=, regression=, packages=, dependents=, reason=.
//   guards= (IDX-1188): tests that live in a package this PR does not test but read files of one it changed (scripts/ci/guard-map.json); job `guards` runs them.
//   renderer=true only on the light lane when @idx/renderer is among the packages to test: its suite (about 450 files) is too slow for one runner,
//   so the light lane runs it in the same 4 shards as the full lane (job `renderer-test-light`) and the light job tests the other packages.
//   heavy=true only for `full`. fast=true only for `release-bump`. light=true only for a pull request into `dev`
//   whose files all sit inside workspace packages (IDX-1113). regression=true when the pull request promotes `dev` into `main`.
// The release-bump check is deliberately strict because a mistake lets untested code merge: branch AND title AND same repo AND exact file set AND
// per-file change status AND the changed lines of the version-bearing files must be the bump lines and nothing else.
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { guardsFor, loadGuardMap } from './guard-map.mjs';

const KEY = '[A-Z][A-Z0-9]+-\\d+';
const SEMVER = '\\d+\\.\\d+\\.\\d+';
export const BRANCH_RE = new RegExp(`^feat/(${KEY})-release-v(${SEMVER})$`);
export const TITLE_RE = new RegExp(`^(${KEY}) Release v(${SEMVER}): version bump$`);

/** The 12 package.json files scripts/release/release.mjs RELEASE.bumped bumps (a test keeps this list equal to it). */
export const BUMPED_PACKAGE_JSON = [
  'package.json', 'apps/desktop/package.json', 'apps/host/package.json', 'apps/phone/package.json', 'apps/renderer/package.json',
  'packages/acp/package.json', 'packages/adapter-claude/package.json', 'packages/adapter-cursor/package.json', 'packages/adapter-gemini/package.json',
  'packages/adapter-grok/package.json', 'packages/adapter-opencode/package.json', 'packages/protocol/package.json', 'packages/tokens/package.json',
];
const README = 'README.md';
const CONFIG = 'packages/protocol/src/config.ts';
const CHANGELOG = 'packages/protocol/src/changelog.ts';
/**
 * A blocking test reads the file. The notes lane must not skip it.
 * On a pull request into dev, that package's own tests run and dependents are not rebuilt:
 * a markdown edit does not change their types.
 */
export const DOC_READS = [
  ['docs/design/design-language.md', '@idx/tokens'],
];
const FRAGMENT_RE = /^packages\/protocol\/changelog\.d\/[A-Za-z0-9._-]+\.json$/;
const FIXTURE_RE = new RegExp(`^packages/protocol/fixtures/host/${SEMVER}\\.json$`);
/** A real bump always touches these; a "bump" without them is something else. */
const REQUIRED = ['package.json', 'apps/desktop/package.json', README, CONFIG, CHANGELOG];

const full = (reason, extra = {}) => ({ lane: 'full', heavy: true, fast: false, light: false, regression: false, packages: '', dependents: '', guards: '', ...extra, reason });

/** Workspace package directories the light lane knows how to test. A file outside these, on a dev PR, is the full lane. */
export const LIGHT_PACKAGES = [
  ['apps/desktop/', '@idx/desktop'],
  ['apps/host/', '@idx/host'],
  ['apps/phone/', '@idx/phone'],
  ['apps/renderer/', '@idx/renderer'],
  ['apps/mobile/', '@idx/mobile'],
  ['packages/acp/', '@idx/acp'],
  ['packages/adapter-claude/', '@idx/adapter-claude'],
  ['packages/adapter-codex/', '@idx/adapter-codex'],
  ['packages/adapter-cursor/', '@idx/adapter-cursor'],
  ['packages/adapter-dsh/', '@idx/adapter-dsh'],
  ['packages/adapter-gemini/', '@idx/adapter-gemini'],
  ['packages/adapter-grok/', '@idx/adapter-grok'],
  ['packages/adapter-kimi/', '@idx/adapter-kimi'],
  ['packages/adapter-opencode/', '@idx/adapter-opencode'],
  ['packages/link/', '@idx/link'],
  ['packages/mcp/', '@idx/mcp'],
  ['packages/phone-core/', '@idx/phone-core'],
  ['packages/phone-relay/', '@idx/phone-relay'],
  ['packages/protocol/', '@idx/protocol'],
  ['packages/tokens/', '@idx/tokens'],
  // Nested workspace (packages/salvage/*, not packages/*). Left out, a salvage-only
  // pull request into dev took the full lane and re-ran every package.
  ['packages/salvage/pty/', '@idx/salvage-pty'],
  ['services/relay/', '@idx/relay'],
];

/**
 * Pure: add workspace packages that depend on a changed one (one hop).
 * `deps` maps a package name to the @idx/* names it depends on.
 * Testing only the edited package misses the app that imports it (Nx/Turborepo affected, one hop).
 */
export const SHARED_WITH_PHONES = ['@idx/protocol', '@idx/phone-core'];
export const PHONE_APPS = ['@idx/phone', '@idx/mobile', '@idx/phone-core'];

export function withDependents(changed, deps) {
  const out = new Set(changed);
  // IDX-1188: repeat until nothing is added, so a dependent of a dependent (protocol -> phone-core -> mobile) is found whatever the order.
  for (let grew = true; grew;) {
    grew = false;
    for (const [pkg, needs] of Object.entries(deps ?? {})) {
      if (!out.has(pkg) && (needs ?? []).some((n) => out.has(n))) { out.add(pkg); grew = true; }
    }
  }
  return [...out].sort();
}

/**
 * IDX-1207: files outside the packages that a pull request into dev may carry and stay on the fast lane. They add no package; the
 * fast lane runs every test that names them instead (scripts/ci/related-tests.mjs): a doc (docs/KT.md is read by the in-app guide test),
 * a changelog fragment (the fragment tests, plus the `changelog-fragment` job), a live suite script (the host and protocol tests that
 * import scripts/live, plus `live:stale` and a syntax check). Returns the text such a test contains, or '' for any other file.
 */
export function outsideNeedle(path) {
  if (/^scripts\/live\/[A-Za-z0-9._/-]+$/.test(path)) return 'scripts/live/';
  if (FRAGMENT_RE.test(path)) return 'changelog.d';
  if (/^docs\/[A-Za-z0-9._/-]+$/.test(path)) return path;
  return '';
}

/** Pure: package names for a dev PR, or null when any file is outside a known package (that PR stays full). */
export function changedPackages(files) {
  const names = new Set();
  for (const f of files) {
    const doc = DOC_READS.find(([path]) => path === f);
    if (doc) { names.add(doc[1]); continue; }
    if (outsideNeedle(f)) continue;
    const hit = LIGHT_PACKAGES.find(([prefix]) => f.startsWith(prefix));
    if (!hit) return null;
    names.add(hit[1]);
  }
  return [...names].sort();
}

/** Pure: a pull request that carries `dev` onto `main` (the promotion PR). */
export function isPromotion({ base = '', branch = '', title = '' } = {}) {
  if (base !== 'main') return false;
  if (branch === 'dev') return true;
  return /^[A-Z][A-Z0-9]+-\d+\s+Promote dev to main\b/.test(String(title));
}

/** Pure: true when every path is something the heavy jobs never exercise (the IDX-784 rule, unchanged). */
export function isNotesOnly(files) {
  if (files.length === 0) return false;
  for (const f of files) {
    if (/^scripts\/(release-notes\.ts|check-readme-version\.mjs|check-personal-strings\.mjs|check-rollback-schemas\.mjs|personal-strings\.allow\.json|drift-fakes\.mjs|drift-fakes-lib\.mjs)$/.test(f)) return false;
    if (f.startsWith('scripts/compat/') || f.startsWith('scripts/headless/')) return false;
    // meaning.test.ts reads this file. Treating it as notes skipped that test (a green merge with a broken meaning map).
    if (DOC_READS.some(([path]) => path === f)) return false;
    if (f.startsWith('docs/design/') || f.startsWith('packages/protocol/changelog.d/')) continue;
    if (/^docs\/[^/]+\.md$/.test(f)) continue;
    return false;
  }
  return true;
}

/** Pure: "A\tpath" lines (git diff --name-status) -> [{status, path}]. Returns null on anything unparsable, including renames and copies. */
export function parseNameStatus(text) {
  const rows = [];
  for (const line of text.split('\n')) {
    if (line === '') continue;
    const parts = line.split('\t');
    if (parts.length !== 2 || !/^[AMD]$/.test(parts[0]) || parts[1] === '') return null;
    rows.push({ status: parts[0], path: parts[1] });
  }
  return rows;
}

/** Pure: a `git diff -U0` text -> Map<path, string[] of changed lines with their +/- sign>. Null when it does not look like a diff. */
export function parseDiff(text) {
  const out = new Map();
  let cur = null;
  // Two file headers (`--- a/…`, `+++ b/…`) come before the hunk. A changed line whose text
  // itself starts with `++` or `--` is also `+++…` / `---…`. Skipping every such line let a
  // release-bump diff hide an extra edit and take the fast lane.
  let headers = 0;
  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) {
      const m = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
      if (!m || m[1] !== m[2]) return null;
      cur = [];
      out.set(m[2], cur);
      headers = 2;
    } else if (cur === null) {
      if (line !== '') return null;
    } else if (line.startsWith('@@')) {
      headers = 0;
    } else if (headers > 0 && (line.startsWith('--- ') || line.startsWith('+++ '))) {
      headers -= 1;
    } else if (line.startsWith('+') || line.startsWith('-')) {
      headers = 0;
      cur.push(line);
    } else if (line.startsWith('\\')) {
      return null; // "\ No newline at end of file": the bump never changes line endings, so treat as doubt
    }
  }
  return out;
}

const KNOWN_ROW = new RegExp(`^\\s*('${SEMVER}':\\s*\\d+,?\\s*)+$`);

/** Pure: do the changed lines of `file` consist of nothing but bump lines for `version`? */
export function bumpLinesOnly(file, lines, version) {
  if (lines.length === 0) return false;
  const v = version.replace(/\./g, '\\.');
  if (BUMPED_PACKAGE_JSON.includes(file)) {
    const old = new RegExp(`^-\\s*"version":\\s*"${SEMVER}",?$`);
    const next = new RegExp(`^\\+\\s*"version":\\s*"${v}",?$`);
    const minus = lines.filter((l) => l[0] === '-');
    const plus = lines.filter((l) => l[0] === '+');
    return minus.length === 1 && plus.length === 1 && old.test(minus[0]) && next.test(plus[0]);
  }
  if (file === README) {
    const old = new RegExp(`^-.*macOS, Apple Silicon.*\\bv${SEMVER}\\b`);
    const next = new RegExp(`^\\+.*macOS, Apple Silicon.*\\bv${v}\\b`);
    const minus = lines.filter((l) => l[0] === '-');
    const plus = lines.filter((l) => l[0] === '+');
    return minus.length === 1 && plus.length === 1 && old.test(minus[0]) && next.test(plus[0]);
  }
  if (file === CONFIG) {
    // ROLLBACK.knownSchemas gains a row at the end of its last line: one line replaced by itself plus one row.
    const minus = lines.filter((l) => l[0] === '-');
    const plus = lines.filter((l) => l[0] === '+');
    if (minus.length !== 1 || plus.length !== 1) return false;
    const a = minus[0].slice(1);
    const b = plus[0].slice(1);
    return KNOWN_ROW.test(a) && KNOWN_ROW.test(b) && b.startsWith(a.replace(/\s+$/, '')) && b.length > a.length;
  }
  return false;
}

/**
 * Pure: the lane for one pull request.
 * input: { branch, title, sameRepo (boolean), nameStatus (text), diff (text of `git diff -U0` limited to the version-bearing files) }
 */
export function classify({ branch = '', title = '', sameRepo = false, nameStatus = '', diff = '', base = '', deps = {}, guardMap = null } = {}) {
  const asFull = (reason) => full(reason, { regression: isPromotion({ base: String(base), branch, title }) });
  const rows = parseNameStatus(String(nameStatus));
  if (rows === null) return asFull('could not read the changed-file list');
  if (rows.length === 0) return asFull('no changed files');
  const files = rows.map((r) => r.path);
  if (isNotesOnly(files)) return { lane: 'notes', heavy: false, fast: false, light: false, regression: false, packages: '', dependents: '', reason: 'only docs, design notes, changelog fragments or scripts CI does not run' };

  const baseName = String(base);
  const b = BRANCH_RE.exec(String(branch));
  // IDX-1113: a pull request into dev runs typecheck, build and the tests of the packages it touches.
  // A release-bump branch keeps the strict bump rules even if someone opens it against dev.
  if (!b && baseName === 'dev') {
    const changed = changedPackages(files);
    if (changed === null) return asFull('pull request into dev touches a file outside a workspace package');
    const affected = withDependents(changed, deps);
    // IDX-1188: the phone apps read the wording and rules of protocol and phone-core, and their suites take seconds, so when one of
    // those changes the phone apps are tested, not only typechecked (#909 reworded protocol, merged green, broke the phone tests).
    const phoneRead = changed.some((p) => SHARED_WITH_PHONES.includes(p));
    const packages = phoneRead ? affected.filter((p) => changed.includes(p) || PHONE_APPS.includes(p)) : changed;
    // A doc a test reads does not change dependent types, so the world is not typechecked for that edit alone.
    const docOnly = files.every((f) => DOC_READS.some(([path]) => path === f));
    const dependents = docOnly ? [] : affected.filter((p) => !packages.includes(p));
    // IDX-1188: a test in another package that reads what this PR changed must run too. No map = doubt = full lane.
    if (guardMap === null) return asFull('guard map not available');
    const testedDirs = LIGHT_PACKAGES.filter(([, name]) => packages.includes(name)).map(([prefix]) => prefix.replace(/\/$/, ''));
    const guards = guardsFor(files, testedDirs, guardMap);
    // Tests run for the packages that changed. Dependents are typechecked and built only:
    // a protocol change would otherwise re-run every app suite and the light lane would not be light.
    const typecheck = [...new Set([...packages, ...dependents])].sort();
    return { lane: 'light', heavy: false, fast: false, light: true, renderer: packages.includes('@idx/renderer'), regression: false, packages: packages.join(','), dependents: dependents.join(','), guards: guards.join(','), reason: `pull request into dev: test ${packages.join(',')} typecheck ${typecheck.join(',')}` };
  }
  if (!b) return asFull('branch is not a release bump branch');
  const t = TITLE_RE.exec(String(title));
  if (!t) return asFull('title is not a release bump title');
  if (b[1] !== t[1] || b[2] !== t[2]) return asFull('branch and title name different keys or versions');
  if (sameRepo !== true) return asFull('pull request is from a fork');
  const version = b[2];

  if (new Set(files).size !== files.length) return asFull('a file is listed twice');
  const needsDiff = new Set([...BUMPED_PACKAGE_JSON, README, CONFIG]);
  for (const { status, path } of rows) {
    if (needsDiff.has(path) || path === CHANGELOG) { if (status !== 'M') return asFull(`${path} is not a plain modification`); continue; }
    if (FRAGMENT_RE.test(path)) { if (status !== 'D') return asFull(`${path} is not deleted`); continue; }
    if (FIXTURE_RE.test(path)) { if (status !== 'A') return asFull(`${path} is not a new file`); continue; }
    return asFull(`${path} is outside the release bump file set`);
  }
  for (const r of REQUIRED) if (!files.includes(r)) return asFull(`a bump always changes ${r}`);

  const parsed = parseDiff(String(diff));
  if (parsed === null) return asFull('could not read the diff');
  for (const f of files) {
    if (!needsDiff.has(f)) continue;
    if (!parsed.has(f)) return asFull(`no diff for ${f}`);
    if (!bumpLinesOnly(f, parsed.get(f), version)) return asFull(`${f} changes more than the bump lines`);
  }
  for (const f of parsed.keys()) if (!needsDiff.has(f)) return asFull(`unexpected diff section for ${f}`);
  return { lane: 'release-bump', heavy: false, fast: true, light: false, regression: false, packages: '', dependents: '', reason: `release v${version} version bump, only bump lines changed` };
}

/** Pure: the GITHUB_OUTPUT text for a result. */
export function formatOutput(r) {
  return `lane=${r.lane}\nheavy=${r.heavy}\nfast=${r.fast}\nlight=${r.light === true}\nrenderer=${r.renderer === true}\nregression=${r.regression === true}\npackages=${r.packages ?? ''}\ndependents=${r.dependents ?? ''}\nguards=${r.guards ?? ''}\nreason=${String(r.reason).replace(/[\r\n]+/g, ' ')}\n`;
}

export function depsFromManifests(manifests) {
  const deps = {};
  for (const m of manifests) {
    const needs = Object.keys({ ...(m.dependencies ?? {}), ...(m.devDependencies ?? {}) }).filter((n) => n.startsWith('@idx/'));
    deps[m.name] = needs;
  }
  return deps;
}

function workspaceDeps(root) {
  const manifests = [];
  for (const [prefix, fallback] of LIGHT_PACKAGES) {
    try {
      const j = JSON.parse(readFileSync(`${root}/${prefix}package.json`, 'utf8'));
      manifests.push({ name: j.name || fallback, dependencies: j.dependencies, devDependencies: j.devDependencies });
    } catch { /* that package is not in this checkout */ }
  }
  return depsFromManifests(manifests);
}

function loadDeps(file) {
  if (!file) return {};
  const text = readFileSync(file, 'utf8');
  const parsed = JSON.parse(text);
  return parsed && typeof parsed === 'object' ? parsed : {};
}

function arg(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : '';
}

function main(argv) {
  let result;
  try {
    const read = (name) => { const p = arg(argv, name); return p ? readFileSync(p, 'utf8') : ''; };
    result = classify({
      branch: arg(argv, '--branch'),
      title: arg(argv, '--title'),
      base: arg(argv, '--base'),
      sameRepo: arg(argv, '--same-repo') === 'true',
      nameStatus: read('--name-status'),
      diff: read('--diff'),
      deps: arg(argv, '--deps') ? loadDeps(arg(argv, '--deps')) : workspaceDeps(arg(argv, '--root') || '.'),
      guardMap: (() => { try { return loadGuardMap(arg(argv, '--root') || fileURLToPath(new URL('../..', import.meta.url))); } catch { return null; } })(), // unreadable = doubt, and only the dev lane needs it
    });
  } catch (e) {
    result = full(`classifier error: ${e.message}`);
  }
  process.stdout.write(formatOutput(result));
  return 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) process.exit(main(process.argv.slice(2)));
