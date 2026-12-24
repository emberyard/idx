#!/usr/bin/env node
// IDX-544: the whole release in one command. Bump PR -> merge -> tag -> watch, no hand-edited files.
//   node scripts/release/release.mjs <version> --ticket IDX-n [--dry-run] [--local-tests] [--serial] [--no-phone] [--no-regression] [--skip-pretag] [--skip-gate] [--override-proof "<reason>"] [--date YYYY-MM-DD] [--interval 20]
// IDX-1634: GitHub Actions is off, so no `gate` check can appear. When Actions is off (scripts/release/local-proof.mjs `mode`; IDX_RELEASE_GATE=local|github forces it)
//   step 6 proves the PR head with the local full gate instead (a record in the user's cache folder, written only by the real run on that exact commit, clean tree), step 7c
//   runs on the merge commit checked out, step 8 serial needs the pretag record, and the watch verifies the published feed without a GitHub run. --override-proof prints a loud banner and is written into the record.
// Steps (the same ones docs/DEVELOPING.md "Release" lists, in order):
//   1 preflight   clean tree, origin/main fetched with tags, version is newer than package.json, tag not taken
//   2 branch      feat/IDX-n-release-v<version> off origin/main
//   3 bump        the 12 package.json files the release flow bumps (BUMPED), README header line, changelog NEXT -> <version>, previous version into ROLLBACK.knownSchemas
//   4 check       check-readme-version, check-rollback-schemas, release-notes --check, phone protocol snapshot. pnpm typecheck / test / build only with --local-tests (CI runs them on the PR). --skip-gate forces those three off.
//   5 pull request  one commit "IDX-n Release v<version>: version bump", push, `gh pr create`
//   6 wait        the PR's required checks green (RELEASE.requiredChecks: `gate` and `ticket-key`; `gate` already needs every other job). IDX-844: a version-bump PR takes
//                 the CI fast lane (scripts/ci/classify-changes.mjs), so `check` and the renderer shards show SKIPPED and `release-bump-fast` runs instead. Any failed or cancelled check stops the script.
//                 IDX-845: the PR's checks ran the same code main will have, so nothing waits for a CI run on main before this step.
//   7 merge       `gh pr merge --squash --delete-branch --match-head-commit <sha>` (never --admin, never a bypass). The SHA is the commit the checks just passed on. If the head moved, the checks are polled again and nothing is tagged. IDX-921: if that call errors (for example a 404 because GitHub already deleted the branch), the PR state is read; merged means go on, anything else stops.
//   7b phone      IDX-866: right after the merge, if phone code changed since the last release (scripts/release/phone-policy.mjs), start the TestFlight build
//                 in the background (scripts/release/phone-build.sh). Log path is printed. --no-phone or IDX_RELEASE_PHONE=off skips it. A failed phone build never fails the release.
//   8b regression IDX-961: in the parallel order, right after the tag push, start scripts/release/regression.sh <version> in the background (scripts/release/regression-start.sh,
//                 its own worktree at the merge commit). Log path printed; its one-line result is printed at the end. It never waives. --no-regression or IDX_RELEASE_REGRESSION=off skips it.
//   8 tag         IDX-865 default: tag and push immediately. The build uploads a DRAFT while the post-merge `gate` runs. The live feed stays put until the gate is green.
//                 --serial (or IDX_RELEASE_SERIAL=1): wait for `gate` on the merge commit (scripts/release-gate-status.sh), then tag.
//                 IDX-1136: serial still starts the regression. Nothing publishes until release/regression is success.
//   9 watch       scripts/release/release-watch.sh <version> [--parallel]. Parallel (default) promotes only after the gate is green, then the same feed checks.
// IDX-845: at the end (also after a failure) it prints one `phase-time <phase> <seconds>s (<m>m<ss>s)` line per finished phase: checks-wait, merge, tag, build (the watch).
//   The time ledger (IDX-847) reads those lines.
// `--dry-run` prints every step and changes nothing: it reads (git, tags) and runs the pure rewrites in memory, never writes a file, branch, PR or tag.
// Only when Rahul says release (CLAUDE.md). Needs: git, gh (authenticated), pnpm, node 22+.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { readFragments } from '../changelog-fragments.mjs';
import { formatTimelines, localCheckCommands, regressionStartDecision, resolveParallel, watchArguments } from './parallel-policy.mjs';
import { currentGateMode, requireProof } from './local-proof.mjs';
import { phoneBuildDecision } from './phone-policy.mjs';
import { pretagFetchCommands } from './pretag-reuse.mjs';
import { liveSuitesRequired, LIVE_OFF_LINE } from '../live-switch.mjs';
import { register } from 'node:module';
import { entryFromFragments, foldNextEntry } from '../../packages/protocol/src/changelog.ts';

// config.ts imports ./config-bypass.js. Register the sibling-.ts hook before that graph loads.
register(new URL('./resolve-ts.mjs', import.meta.url));
const { CHANGELOG_LIMITS } = await import('../../packages/protocol/src/config.ts');

export const RELEASE = {
  /** The package.json files the release flow bumps (from the v0.1.59 bump commit). apps/mobile, packages/phone-core and packages/salvage/pty are not part of it. */
  bumped: [
    'package.json', 'apps/desktop/package.json', 'apps/host/package.json', 'apps/phone/package.json', 'apps/renderer/package.json',
    'packages/acp/package.json', 'packages/adapter-claude/package.json', 'packages/adapter-cursor/package.json', 'packages/adapter-gemini/package.json',
    'packages/adapter-grok/package.json', 'packages/adapter-opencode/package.json', 'packages/protocol/package.json', 'packages/tokens/package.json',
  ],
  /**
   * The CI checks a PR must have green: `gate` (the branch-protection check; it needs check + renderer-test, or release-bump-fast on the fast lane,
   * and fails on any other skip) and `ticket-key`. check, renderer-test 1-4 and release-bump-fast are not named here because a bump PR skips some of
   * them by design (IDX-844); a failed or cancelled check of ANY name still stops the release (see waitForChecks).
   */
  requiredChecks: ['gate', 'ticket-key'],
  nextMarker: /^[ \t]*\/\/ NEXT \(not yet released\)[ \t]*$/m,
  changelog: 'packages/protocol/src/changelog.ts',
  /** IDX-751: one JSON file per PR. The release commit folds these into the version entry and deletes them. */
  fragmentDir: 'packages/protocol/changelog.d',
  config: 'packages/protocol/src/config.ts',
  migrations: 'apps/host/src/db/migrations.ts',
  repo: 'emberyard/idx',
};

const SEMVER_RE = /^\d+\.\d+\.\d+$/;
/** X.Y.Z and nothing else. `$` alone also matches before a trailing newline, which would write a broken version. */
export function isReleaseVersion(v) {
  return typeof v === 'string' && SEMVER_RE.exec(v)?.[0] === v;
}
function versionPart(raw) {
  if (raw === undefined) return 0;
  return /^\d+$/.test(raw) ? Number(raw) : NaN;
}
/** Pure: <0, 0, >0 for X.Y.Z. A missing component is 0. A component that is not all digits is NaN, which is not "newer". */
export function compareVersions(a, b) {
  const x = String(a).split('.');
  const y = String(b).split('.');
  const xp = [0, 1, 2].map((i) => versionPart(x[i]));
  const yp = [0, 1, 2].map((i) => versionPart(y[i]));
  for (let i = 0; i < 3; i++) {
    if (Number.isNaN(xp[i]) || Number.isNaN(yp[i])) return NaN;
    if (xp[i] !== yp[i]) return xp[i] - yp[i];
  }
  return 0;
}
/** True only when `next` is strictly newer. Equal, older, or not comparable (NaN) is false. */
export function releaseIsNewer(next, previous) {
  return compareVersions(next, previous) > 0;
}

/** Pure: the package.json text with its top-level version changed. Keeps every other byte. Throws when the file is not at `from`. */
export function bumpPackageJson(text, from, to) {
  const re = /^(\s*"version":\s*")([^"]+)(")/m;
  const m = re.exec(text);
  if (!m) throw new Error('no "version" field');
  if (m[2] !== from) throw new Error(`version is ${m[2]}, expected ${from}`);
  return text.replace(re, `$1${to}$3`);
}

/** Pure: README's header line "macOS, Apple Silicon · vX.Y.Z · ..." with the new version (the line scripts/check-readme-version.mjs reads). */
export function bumpReadme(text, from, to) {
  const lines = text.split('\n');
  const i = lines.findIndex((l) => /macOS, Apple Silicon/.test(l) && /\bv\d+\.\d+\.\d+\b/.test(l));
  if (i < 0) throw new Error('README.md has no header line with "macOS, Apple Silicon ... vX.Y.Z"');
  const found = lines[i].match(/\bv(\d+\.\d+\.\d+)\b/)[1];
  if (found !== from) throw new Error(`README header says v${found}, expected v${from}`);
  lines[i] = lines[i].replace(`v${from}`, `v${to}`);
  return lines.join('\n');
}

/**
 * Pure: turns the changelog's NEXT entry into `version`. The entry is the `{` right after a `// NEXT (not yet released)` comment line; its
 * `version: '...', date: '...'` line gets the real version and day and the comment line goes. Throws when there is more than one marker, the entry does not follow the marker, or the version already has an entry. With no fragments, everything
 * else is kept byte for byte. With fragments, those lines are folded in (headlines capped, extras become New). No NEXT marker: the entry is built from the
 * fragments (or, with none, one behind-the-scenes line) and inserted at the top of the array.
 */
function quoteLine(s) {
  return `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

/** The changelog object as source, in the same shape the file already uses. */
export function renderChangelogEntry(entry) {
  const indent = '  ';
  const list = (key, lines) => {
    if (!lines || lines.length === 0) {
      // Headlines are always present on an entry. An internal-only release has none; write the empty
      // array so a reader gets [] rather than a missing field (those two are not the same value).
      if (key === 'headlines') return `${indent}  headlines: [],\n`;
      return '';
    }
    return `${indent}  ${key}: [\n${lines.map((l) => `${indent}    ${quoteLine(l)},`).join('\n')}\n${indent}  ],\n`;
  };
  return `${indent}{\n${indent}  version: '${entry.version}', date: '${entry.date}',\n${list('headlines', entry.headlines)}${list('new', entry.new)}${list('improved', entry.improved)}${list('fixed', entry.fixed)}${list('removed', entry.removed)}${list('behind', entry.behind)}${list('switches', entry.switches)}${indent}},\n`;
}

function matchBrace(text, open) {
  let depth = 0;
  let quote = '';
  let esc = false;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (esc) { esc = false; continue; }
      if (c === '\\') { esc = true; continue; }
      if (c === quote) quote = '';
      continue;
    }
    if (c === "'" || c === '"' || c === '`') { quote = c; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return i + 1; }
  }
  throw new Error('the NEXT entry is not closed');
}

export function rewriteChangelogNext(text, version, date, fragments = []) {
  if (!isReleaseVersion(version)) throw new Error(`bad version ${version}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`bad date ${date}`);
  const markers = text.match(new RegExp(RELEASE.nextMarker.source, 'gm')) ?? [];
  if (markers.length > 1) throw new Error('changelog has more than one NEXT marker');
  if (markers.length === 0) {
    // No fragments is fine (a PR need not add one): the release lists one plain behind-the-scenes line.
    const folded = fragments.length === 0
      ? { version, date, headlines: [], behind: ['Internal changes only.'] }
      : entryFromFragments(fragments, version, date, CHANGELOG_LIMITS.maxHeadlines);
    const marker = text.match(/^export const CHANGELOG\b[^=\n]*=\s*\[/m); // the array literal after `=`, not the `[]` of the type annotation
    if (!marker) throw new Error('changelog array not found');
    const bracket = marker.index + marker[0].length;
    const nl = text[bracket] === '\n' ? 1 : 0;
    const out = text.slice(0, bracket + nl) + renderChangelogEntry(folded) + text.slice(bracket + nl);
    if ((out.match(new RegExp(`version:\\s*'${version.replace(/\./g, '\\.')}'`, 'g')) ?? []).length !== 1) throw new Error(`changelog already has an entry for ${version}`);
    return out;
  }
  const lines = text.split('\n');
  const at = lines.findIndex((l) => RELEASE.nextMarker.test(l));
  if (!/^\s*\{\s*$/.test(lines[at + 1] ?? '')) throw new Error('the NEXT marker must be followed by the entry\'s "{" line');
  const v = lines[at + 2] ?? '';
  const m = /^(\s*)version:\s*'[^']*',\s*date:\s*'[^']*',?(.*)$/.exec(v);
  if (!m) throw new Error('the NEXT entry must start with a "version: \'x\', date: \'y\'," line');
  let out;
  if (fragments.length === 0) {
    lines[at + 2] = `${m[1]}version: '${version}', date: '${date}',${m[2]}`;
    lines.splice(at, 1);
    out = lines.join('\n');
  } else {
    const lineStart = lines.slice(0, at).join('\n').length + (at > 0 ? 1 : 0);
    const brace = text.indexOf('{', lineStart);
    const end = matchBrace(text, brace);
    const entry = runInNewContext(`(${text.slice(brace, end)})`);
    const folded = foldNextEntry({ ...entry, version, date }, fragments, CHANGELOG_LIMITS.maxHeadlines);
    let cut = end;
    if (text[cut] === ',') cut++;
    if (text[cut] === '\n') cut++;
    out = text.slice(0, lineStart) + renderChangelogEntry(folded) + text.slice(cut);
  }
  if ((out.match(new RegExp(`version:\\s*'${version.replace(/\./g, '\\.')}'`, 'g')) ?? []).length !== 1) throw new Error(`changelog already has an entry for ${version}`);
  return out;
}

/** The changelog text for the release commit, and the fragment paths that commit deletes. */
export function releaseChangelog(text, version, date, fragments = []) {
  return {
    text: rewriteChangelogNext(text, version, date, fragments),
    delete: fragments.map((f) => `${RELEASE.fragmentDir}/${f.key}.json`),
  };
}

/** Index of the `}` that closes the `{` at `open`, skipping strings and comments. -1 when it never closes. */
function closingBrace(text, open) {
  let depth = 0;
  let quote = '';
  let esc = false;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (esc) { esc = false; continue; }
      if (c === '\\') { esc = true; continue; }
      if (c === quote) quote = '';
      continue;
    }
    if (c === '/' && text[i + 1] === '/') {
      const nl = text.indexOf('\n', i);
      i = nl < 0 ? text.length : nl;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 1;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') { quote = c; continue; }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Pure: adds `'<version>': <schema>` to ROLLBACK.knownSchemas (last row), once. Throws on a wrong existing number. */
export function addKnownSchema(text, version, schema) {
  const marker = 'knownSchemas: {';
  const start = text.indexOf(marker);
  if (start < 0) throw new Error('ROLLBACK.knownSchemas not found in config.ts');
  const end = closingBrace(text, start + marker.length - 1);
  if (end < 0) throw new Error('ROLLBACK.knownSchemas not found in config.ts');
  const body = text.slice(start, end);
  const have = new RegExp(`'${version.replace(/\./g, '\\.')}':\\s*(\\d+)`).exec(body);
  if (have) {
    if (Number(have[1]) !== schema) throw new Error(`knownSchemas already says ${version}: ${have[1]}, the tag has ${schema}`);
    return text;
  }
  const before = text.slice(0, end).replace(/\s+$/, '');
  if (!before.endsWith(',')) throw new Error('ROLLBACK.knownSchemas: last row has no trailing comma');
  return `${before} '${version}': ${schema},${text.slice(before.length)}`;
}

/** Pure: the conventional names. */
export const names = (version, ticket) => ({
  branch: `feat/${ticket}-release-v${version}`,
  title: `${ticket} Release v${version}: version bump`,
  tag: `v${version}`,
});

/** Pure: the PR body. */
export function prBody({ version, previous, schema, ticket, sessionUrl }) {
  return [
    '## Built', `Version bump ${previous} -> ${version} by scripts/release/release.mjs (${ticket}): ${RELEASE.bumped.length} package.json files, README header line, changelog NEXT entry turned into ${version}, ROLLBACK.knownSchemas gains ${previous}: ${schema}.`,
    '', '## Tested (CI)', 'gate and ticket-key (the CI fast lane for version bumps: release-bump-fast runs the bump guard tests). The script waits for both, and stops on any failed check, before it merges.',
    '', '## Left', `The script squash-merges this PR, tags the merge commit v${version} and starts scripts/release/release-watch.sh ${version}.`,
    ...(sessionUrl ? ['', sessionUrl] : []),
  ].join('\n');
}

/** Pure: a phase timer. `start(name)` ends the open phase; `end()` closes it. `list()` returns [{ name, seconds }] of finished phases (whole seconds, rounded). */
export function createPhaseTimer(now = Date.now) {
  const done = [];
  let open = null;
  const end = () => { if (open) { done.push({ name: open.name, seconds: Math.round((now() - open.at) / 1000) }); open = null; } };
  return { start(name) { end(); open = { name, at: now() }; }, end, list: () => done.map((d) => ({ ...d })) };
}

/** Pure: the lines the time ledger (IDX-847) reads: `phase-time <phase> <seconds>s (<m>m<ss>s)`, one per phase, in order. Empty list -> a line saying so. */
export function formatPhaseTimes(phases) {
  if (phases.length === 0) return ['phase-time none (no phase finished)'];
  return phases.map(({ name, seconds }) => `phase-time ${name} ${seconds}s (${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, '0')}s)`);
}

// ---------------------------------------------------------------- impure part

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function parseArgs(argv) {
  const o = { dry: false, skipGate: false, localTests: false, parallel: true, serial: false, pretag: true, phone: !['off', '0', 'false'].includes(String(process.env.IDX_RELEASE_PHONE ?? '').toLowerCase()), regression: !['off', '0', 'false'].includes(String(process.env.IDX_RELEASE_REGRESSION ?? '').toLowerCase()), interval: 20, date: new Date().toISOString().slice(0, 10) };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') o.dry = true;
    else if (a === '--skip-gate') o.skipGate = true;
    else if (a === '--local-tests') o.localTests = true;
    else if (a === '--parallel') o.parallel = true; // default since IDX-865; kept so old commands still work
    else if (a === '--serial') o.serial = true;
    else if (a === '--no-phone') o.phone = false;
    else if (a === '--no-regression') o.regression = false;
    else if (a === '--skip-pretag') o.pretag = false;
    else if (a === '--override-proof') o.override = argv[++i] ?? '';
    else if (a === '--ticket') o.ticket = argv[++i];
    else if (a === '--date') o.date = argv[++i];
    else if (a === '--interval') o.interval = Number(argv[++i]);
    else if (a === '-h' || a === '--help') o.help = true;
    else if (a.startsWith('-')) throw new Error(`unknown option ${a}`);
    else o.version = a.replace(/^v/, '');
  }
  o.parallel = resolveParallel({ serial: o.serial, env: process.env });
  return o;
}

export async function main(argv) {
  let o;
  try { o = parseArgs(argv); } catch (e) { console.error(`release: ${e.message}`); return 2; }
  if (o.help || !o.version || !o.ticket) {
    console.error('usage: release.mjs <version> --ticket IDX-n [--dry-run] [--local-tests] [--serial] [--no-phone] [--no-regression] [--skip-pretag] [--skip-gate] [--override-proof "<reason>"] [--date YYYY-MM-DD] [--interval 20]');
    return o.help ? 0 : 2;
  }
  if (!isReleaseVersion(o.version)) { console.error(`release: "${o.version}" is not X.Y.Z`); return 2; }
  if (!/^[A-Z][A-Z0-9]+-\d+$/.test(o.ticket)) { console.error(`release: "${o.ticket}" is not a Jira key like IDX-544`); return 2; }

  const say = (s) => console.log(o.dry ? `[dry-run] ${s}` : s);
  if (o.dry) {
    console.log(formatTimelines());
    const planned = localCheckCommands({ localTests: o.localTests, skipGate: o.skipGate });
    if (!planned.some(([, args]) => args[0] === 'test')) console.log('[dry-run] skipping local pnpm typecheck, pnpm test and pnpm build (CI runs them on the release PR; --local-tests runs them here)');
    console.log(o.parallel
      ? `[dry-run] tag immediately, then ${watchArguments(o.version, { parallel: true }).join(' ')}`
      : '[dry-run] --serial: wait for the post-merge gate, then tag');
  }
  const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 * 1024 * 1024, ...opts }).trim();
  const git = (...a) => sh('git', a);
  const step = (n, title) => console.log(`\n== ${n}. ${title}`);
  const nm = names(o.version, o.ticket);
  const timer = createPhaseTimer();
  const printTimes = () => { if (!o.dry) { timer.end(); console.log('\n== phase times'); for (const l of formatPhaseTimes(timer.list())) console.log(l); } };
  const rd = (f) => readFileSync(join(root, f), 'utf8');
  const wr = (f, t) => { if (o.dry) say(`would write ${f}`); else writeFileSync(join(root, f), t); };

  try {
    step(1, 'preflight');
    const previous = JSON.parse(rd('package.json')).version;
    if (!releaseIsNewer(o.version, previous)) throw new Error(`${o.version} is not newer than package.json (${previous})`);
    if (git('status', '--porcelain') !== '') throw new Error('the working tree is not clean');
    say('git fetch origin main --tags');
    if (!o.dry) git('fetch', 'origin', 'main', '--tags');
    if (git('tag', '--list', nm.tag) !== '') throw new Error(`tag ${nm.tag} already exists`);
    // IDX-1634: the release commit is proven (and its tests run this dry run) BEFORE its own tag exists, so a dry run notes a missing tag and goes on.
    const previousTagged = git('tag', '--list', `v${previous}`) !== '';
    if (!previousTagged && !o.dry) throw new Error(`tag v${previous} is not here: git fetch --tags (its migration count goes into ROLLBACK.knownSchemas)`);
    if (!previousTagged) say(`tag v${previous} is not here (a real run stops here: git fetch --tags); the dry run skips the ROLLBACK.knownSchemas row`);
    const base = o.dry ? 'HEAD' : 'origin/main';
    const show = (f, ref = base) => git('show', `${ref}:${f}`);

    step(2, `branch ${nm.branch} off origin/main`);
    say(`git checkout -b ${nm.branch} origin/main`);
    if (!o.dry) git('checkout', '-b', nm.branch, 'origin/main');

    step(3, `bump ${previous} -> ${o.version}`);
    for (const f of RELEASE.bumped) { const next = bumpPackageJson(o.dry ? show(f) : rd(f), previous, o.version); wr(f, next); }
    wr('README.md', bumpReadme(o.dry ? show('README.md') : rd('README.md'), previous, o.version));
    const fragments = readFragments(join(root, RELEASE.fragmentDir));
    const changelogText = o.dry ? show(RELEASE.changelog) : rd(RELEASE.changelog);
    const hadNext = RELEASE.nextMarker.test(changelogText);
    const folded = releaseChangelog(changelogText, o.version, o.date, fragments);
    const built = folded.text.match(/version: '([^']+)', date: '([^']+)'/);
    say(`changelog ${built[1]} (${built[2]}) ${hadNext ? 'from the NEXT entry' : 'built from fragments'} (${fragments.length} fragment${fragments.length === 1 ? '' : 's'})`);
    wr(RELEASE.changelog, folded.text);
    for (const f of folded.delete) { say(`delete ${f}`); if (!o.dry) rmSync(join(root, f)); }
    let schema;
    if (previousTagged) {
      const tmp = mkdtempSync(join(tmpdir(), 'idx-release-'));
      try {
        const file = join(tmp, `migrations-${previous}.ts`);
        writeFileSync(file, git('show', `v${previous}:${RELEASE.migrations}`));
        schema = (await import(pathToFileURL(file).href)).migrations.length;
      } finally { rmSync(tmp, { recursive: true, force: true }); }
      say(`ROLLBACK.knownSchemas gains '${previous}': ${schema} (read from the v${previous} tag)`);
      wr(RELEASE.config, addKnownSchema(o.dry ? show(RELEASE.config) : rd(RELEASE.config), previous, schema));
    }
    // IDX-746 P2: the phone-facing protocol of the release that just shipped becomes the baseline the next releases are checked against.
    say(`phone protocol snapshot for v${previous}: packages/protocol/fixtures/host/${previous}.json (read from the v${previous} tag)`);
    if (!o.dry) {
      const rec = spawnSync('node', ['scripts/compat/snapshot.mjs', '--record', previous], { cwd: root, stdio: 'inherit' });
      if (rec.status !== 0) throw new Error(`could not record the v${previous} phone protocol snapshot (node scripts/compat/snapshot.mjs --record ${previous})`);
    }

    step(4, 'checks');
    const checks = localCheckCommands({ localTests: o.localTests, skipGate: o.skipGate });
    if (!checks.some(([, args]) => args[0] === 'test')) say('skipping local pnpm typecheck, pnpm test and pnpm build (CI runs them on the release PR; --local-tests runs them here)');
    for (const [c, a] of checks) {
      say(`${c} ${a.join(' ')}`);
      if (!o.dry) { const r = spawnSync(c, a, { cwd: root, stdio: 'inherit' }); if (r.status !== 0) throw new Error(`${c} ${a.join(' ')} failed (the bump is left uncommitted on ${nm.branch})`); }
    }

    // IDX-1985: a new or changed model price shows here. It never stops a release (a page that moved would).
    say('node scripts/check-prices.mjs');
    if (!o.dry) spawnSync('node', ['scripts/check-prices.mjs'], { cwd: root, stdio: 'inherit' });

    step(5, 'commit, push, pull request');
    const message = `${nm.title}\n\nVersion bump ${previous} -> ${o.version} by scripts/release/release.mjs.\n`;
    say(`git add -A && git commit -m "${nm.title}"`);
    say(`git push -u origin ${nm.branch}`);
    say(`gh pr create --title "${nm.title}" --base main --head ${nm.branch}`);
    let pr = '<new PR>';
    if (!o.dry) {
      git('add', '-A'); git('commit', '-m', message);
      git('push', '-u', 'origin', nm.branch);
      const url = sh('gh', ['pr', 'create', '--repo', RELEASE.repo, '--base', 'main', '--head', nm.branch, '--title', nm.title, '--body', prBody({ version: o.version, previous, schema, ticket: o.ticket })]);
      pr = url.split('/').pop();
      console.log(url);
    }

    const local = currentGateMode() === 'local';
    say(local ? 'gate: GitHub Actions is off (or IDX_RELEASE_GATE=local): the proof is the local record (scripts/release/local-proof.mjs)' : 'gate: GitHub Actions is on: the proof is the GitHub checks');
    step(6, local ? 'prove the PR head locally (full gate record)' : `wait for ${RELEASE.requiredChecks.length} checks: ${RELEASE.requiredChecks.join(', ')}`);
    timer.start('checks-wait');
    let checkedSha = null;
    if (local) {
      say(`node scripts/release/local-proof.mjs check <PR head sha> --need full-gate; if there is no record: node scripts/release/local-proof.mjs gate (typecheck, test, build; a failure stops the script; nothing is merged)`);
      if (!o.dry) checkedSha = proveLocally(pr, sh, o.override);
    } else {
      say(`poll gh pr checks ${pr} every ${o.interval}s until all pass on one commit (a failure stops the script; nothing is merged)`);
      if (!o.dry) checkedSha = await waitForChecks(pr, o.interval, sh);
    }

    step(7, 'squash-merge');
    timer.start('merge');
    say(`gh pr merge ${pr} --squash --delete-branch --match-head-commit <sha the checks passed on>   (never --admin)`);
    let sha = '<merge commit>';
    if (!o.dry) {
      let head = checkedSha;
      for (;;) {
        const outcome = mergePr(pr, sh, head);
        if (outcome !== 'mismatch') break;
        if (local) throw new Error(`PR ${pr} moved after the local proof on ${head}; nothing is tagged. Run the release again.`);
        console.log(`PR ${pr} moved after checks on ${head}. Polling checks on the new commit before any tag.`);
        head = await waitForChecks(pr, o.interval, sh);
      }
      sha = sh('gh', ['pr', 'view', pr, '--repo', RELEASE.repo, '--json', 'mergeCommit', '--jq', '.mergeCommit.oid']);
      if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`could not read the merge commit of PR ${pr}`);
    }

    step('7b', 'phone build (TestFlight) when phone code changed');
    {
      if (!o.dry && o.phone) git('fetch', 'origin', 'main', '--tags');
      const decision = phoneBuildDecision({ enabled: o.phone, files: o.dry || !o.phone ? [] : git('diff', '--name-only', `v${previous}`, `${sha}^`).split('\n').filter(Boolean) });
      say(o.dry ? `would start scripts/release/phone-build.sh ${sha} in the background if phone code changed since v${previous} (${decision.reason})` : `phone build: ${decision.start ? 'starting' : 'not starting'} (${decision.reason})`);
      if (!o.dry && decision.start) {
        try {
          const ph = spawnSync('bash', ['scripts/release/phone-build.sh', sha, '--background'], { cwd: root, encoding: 'utf8' });
          console.log(`${ph.stdout}${ph.stderr}`.trim());
        } catch (e) { console.error(`phone build did not start: ${e.message} (the release goes on)`); }
      }
    }

    step('7c', 'pre-tag live check on main (IDX-1136)');
    timer.start('pretag');
    if (!liveSuitesRequired()) {
      // IDX-1638: switched off (scripts/live-switch.mjs). The tag needs the full-gate proof only; say what is skipped.
      say(`${LIVE_OFF_LINE}: skipped the pre-tag live check; the tag needs the full-gate proof only`);
      if (local) {
        say(`git checkout --detach ${sha}   then   node scripts/release/local-proof.mjs gate   (typecheck, test, build on the merge commit itself, unless its record exists)`);
        if (!o.dry) {
          git('checkout', '--detach', sha);
          const have = spawnSync('node', ['scripts/release/local-proof.mjs', 'check', sha, '--need', 'full-gate'], { cwd: root, stdio: 'inherit' });
          if (have.status !== 0) {
            const g = spawnSync('node', ['scripts/release/local-proof.mjs', 'gate'], { cwd: root, stdio: 'inherit' });
            if (g.status !== 0) throw new Error(`the full gate is red on ${sha}; merged but NOT tagged. Fix forward.`);
          }
        }
      }
    } else if (o.pretag) {
      const head = o.dry ? 'origin/main' : sha;
      // The squash merge lives on origin. A checkout that has not fetched it makes `git tag --merged <sha>` fail and the pre-tag step dies.
      for (const args of pretagFetchCommands(head)) say(`git ${args.join(' ')}`);
      if (!o.dry) {
        git('fetch', 'origin', '--tags');
        try { git('cat-file', '-e', `${sha}^{commit}`); }
        catch { throw new Error(`pre-tag: merge commit ${sha} is not in this checkout after git fetch origin --tags`); }
      }
      if (local) say(`git checkout --detach ${head}   (local gate: the live suites must run on the merge commit itself, so its record is for the commit that gets the tag)`);
      say(`node scripts/release/pretag-check.mjs --head ${head}   (affected live suites since the last published release; red = merged but NOT tagged)`);
      if (!o.dry) {
        if (local) git('checkout', '--detach', sha);
        const pt = spawnSync('node', ['scripts/release/pretag-check.mjs', '--head', sha], { cwd: root, stdio: 'inherit' });
        if (pt.status !== 0) throw new Error(`pre-tag live check is red on ${sha}; merged but NOT tagged. Fix forward, or (only if you accept the risk): node scripts/release/release.mjs ... --skip-pretag`);
      }
    } else {
      console.warn('\n!!! WARNING: --skip-pretag: the affected live suites are NOT run on main before the tag. Three green PRs broke the release twice this way. !!!\n');
    }

    step(8, `tag ${nm.tag}`);
    timer.start('tag');
    if (o.parallel) {
      say(`git tag ${nm.tag} ${sha} && git push origin ${nm.tag}   (parallel: tag immediately, do not wait for the post-merge gate; the build stays a draft)`);
      if (!o.dry) { git('tag', nm.tag, sha); git('push', 'origin', nm.tag); }
    } else {
      say(local ? `node scripts/release/local-proof.mjs check ${sha} --need ${liveSuitesRequired() ? 'pretag' : 'full-gate'}   (must be proven)` : `git fetch origin main; scripts/release-gate-status.sh ${sha}   (must print green)`);
      say(`git tag ${nm.tag} ${sha} && git push origin ${nm.tag}`);
      if (local && !o.dry) {
        if (!requireProof({ sha, need: [liveSuitesRequired() ? 'pretag' : 'full-gate'], override: o.override }).proven) throw new Error(`${sha} is not proven; merged but NOT tagged. Prove it, then: git tag ${nm.tag} ${sha} && git push origin ${nm.tag}`);
        git('tag', nm.tag, sha); git('push', 'origin', nm.tag);
      } else if (!o.dry) {
        git('fetch', 'origin', 'main');
        const verdict = sh('bash', ['scripts/release-gate-status.sh', sha, '900'], { stdio: ['ignore', 'pipe', 'inherit'] }).split('\n').pop();
        if (verdict !== 'green') throw new Error(`gate is not green on ${sha}; merged but NOT tagged. Fix it, then: git tag ${nm.tag} ${sha} && git push origin ${nm.tag}`);
        git('tag', nm.tag, sha); git('push', 'origin', nm.tag);
      }
    }

    step('8b', 'release regression in the background (draft-then-publish)');
    const reg = regressionStartDecision({ enabled: o.regression, parallel: o.parallel });
    const regLog = `${process.env.IDX_REGRESSION_LOG_DIR || '/tmp'}/idx-regression-${o.version}.log`;
    say(o.dry ? `would ${reg.start ? '' : 'NOT '}start scripts/release/regression-start.sh ${o.version} ${sha} --background: ${reg.reason}` : `regression: ${reg.start ? 'starting' : 'not starting'} (${reg.reason})`);
    if (!o.dry && reg.start) {
      try {
        const rg = spawnSync('bash', ['scripts/release/regression-start.sh', o.version, sha, '--background'], { cwd: root, encoding: 'utf8' });
        console.log(`${rg.stdout}${rg.stderr}`.trim());
      } catch (e) { console.error(`regression did not start: ${e.message} (start it by hand: scripts/release/regression.sh ${o.version})`); }
    }
    const printRegression = () => {
      if (o.dry || !reg.start) return;
      try { console.log(`regression result: ${readFileSync(`${regLog}.result`, 'utf8').trim()} (log ${regLog})`); } catch { console.log(`regression result: still running or not written yet (log ${regLog}); the watch above reads the release/regression status`); }
    };

    step(9, 'watch');
    timer.start('build');
    const watch = [...watchArguments(o.version, { parallel: o.parallel }), ...(o.override ? ['--override-proof', o.override] : [])];
    say(watch.join(' '));
    if (o.dry) {
      console.log(formatTimelines());
      console.log('\n[dry-run] nothing was changed.');
      return 0;
    }
    const status = spawnSync('bash', watch, { cwd: root, stdio: 'inherit' }).status ?? 1;
    printTimes();
    printRegression();
    return status;
  } catch (e) {
    console.error(`\nrelease: ${e.message}`);
    printTimes();
    return 1;
  }
}

/**
 * IDX-1634: local gate for the bump PR. The checkout is the release branch and the bump is committed and pushed, so HEAD must be the PR head.
 * A record for exactly that commit (written by the real full gate on a clean tree) proves it; without one the gate runs here, now.
 * Returns the proven sha. Throws with the plain line when it is still not proven (nothing is merged).
 */
export function proveLocally(pr, sh, override, { cwd = root, run = spawnSync } = {}) {
  const head = headOid(pr, sh);
  const here = sh('git', ['rev-parse', 'HEAD']);
  if (!/^[0-9a-f]{40}$/.test(head) || head !== here) throw new Error(`PR ${pr} head (${head || 'unreadable'}) is not this checkout (${here}); nothing merged.`);
  let v = requireProof({ sha: head, need: ['full-gate'], override, cwd });
  if (!v.proven && !override) {
    console.log('gate: no usable record, running the full gate on this commit now');
    run('node', ['scripts/release/local-proof.mjs', 'gate'], { cwd, stdio: 'inherit' });
    v = requireProof({ sha: head, need: ['full-gate'], cwd });
  }
  if (!v.proven) throw new Error(`${v.line} Nothing was merged.`);
  return head;
}

/**
 * Pure: what the PR's check rows say. `failed` = any row (of any name) that failed or was cancelled; `waiting` = required names not yet passed.
 * Rows are { name, bucket } as `gh pr checks --json name,bucket` prints them. A skipped row (bucket `skipping`) is neither: the fast lane skips check and renderer-test.
 */
export function checkVerdict(rows, required = RELEASE.requiredChecks) {
  const by = new Map(rows.map((r) => [r.name, r.bucket]));
  const failed = rows.filter((r) => ['fail', 'cancel'].includes(r.bucket)).map((r) => r.name);
  const waiting = required.filter((n) => by.get(n) !== 'pass');
  return { failed, waiting };
}

/**
 * Checks are verified only on one commit that did not move during the poll.
 * `ready` is that SHA. `wait` means keep polling (required checks still open, or the head moved). `fail` means stop.
 */
export function pollDecision({ before, after, verdict }) {
  if (verdict.failed.length > 0) return { action: 'fail' };
  if (verdict.waiting.length > 0) return { action: 'wait' };
  if (typeof before === 'string' && before === after && /^[0-9a-f]{40}$/.test(before)) return { action: 'ready', sha: before };
  return { action: 'wait', reason: 'head-moved' };
}

/** GitHub refuses --match-head-commit when the PR head is no longer the SHA whose checks passed. */
export function isStaleHeadMerge(message) {
  const m = String(message);
  return /Head branch was modified/i.test(m) || /match-head-commit/i.test(m) || /does not match/i.test(m);
}

/**
 * IDX-921: squash-merges the PR. `gh pr merge --delete-branch` can fail AFTER the merge went through (a 404 on the branch delete when GitHub already removed it),
 * so a failed call is not the verdict: the PR state is. Merged -> carry on; not merged (or unreadable) -> throw the original error.
 * IDX-992: when `headSha` is set, the merge is refused unless that commit is still the head. A mismatch returns 'mismatch' so the caller polls checks again.
 */
export function mergePr(pr, sh, headSha) {
  const args = ['pr', 'merge', pr, '--repo', RELEASE.repo, '--squash', '--delete-branch'];
  if (headSha) args.push('--match-head-commit', headSha);
  try { sh('gh', args); return headSha ? 'merged' : undefined; } catch (e) {
    if (headSha && isStaleHeadMerge(e.message)) return 'mismatch';
    let merged = false;
    try { const v = JSON.parse(sh('gh', ['pr', 'view', pr, '--repo', RELEASE.repo, '--json', 'state,mergedAt'])); merged = v.state === 'MERGED' && Boolean(v.mergedAt); } catch { /* unreadable: treat as not merged */ }
    if (!merged) throw e;
    console.log(`PR ${pr} is merged; the merge command still errored (${String(e.message).split('\n')[0]}), most likely the branch delete. Going on.`);
    return headSha ? 'merged' : undefined;
  }
}

function headOid(pr, sh) {
  try { return JSON.parse(sh('gh', ['pr', 'view', pr, '--repo', RELEASE.repo, '--json', 'headRefOid'])).headRefOid; } catch { return ''; }
}

/** Polls the PR's checks until every required one passed on one unchanged commit. Returns that SHA. Throws on a failure or after 90 minutes. */
async function waitForChecks(pr, intervalS, sh) {
  const deadline = Date.now() + 90 * 60_000;
  for (;;) {
    const before = headOid(pr, sh);
    let rows = [];
    try { rows = JSON.parse(sh('gh', ['pr', 'checks', pr, '--repo', RELEASE.repo, '--json', 'name,bucket'])); } catch { /* none yet, or gh exits non-zero while pending */ }
    const after = headOid(pr, sh);
    const verdict = checkVerdict(rows);
    const decision = pollDecision({ before, after, verdict });
    if (decision.action === 'fail') throw new Error(`checks failed on PR ${pr}: ${verdict.failed.join(', ')} (nothing merged)`);
    const waiting = verdict.waiting;
    console.log(`checks: ${RELEASE.requiredChecks.length - waiting.length}/${RELEASE.requiredChecks.length} passed${waiting.length ? `, waiting for ${waiting.join(', ')}` : ''}${decision.reason === 'head-moved' ? ' (head moved; polling again)' : ''}`);
    if (decision.action === 'ready') return decision.sha;
    if (Date.now() > deadline) throw new Error(`timed out waiting for checks on PR ${pr}`);
    await new Promise((r) => setTimeout(r, intervalS * 1000));
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) process.exit(await main(process.argv.slice(2)));
