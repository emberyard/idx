// IDX-843: pure helpers for `pnpm check:pr` (changed-file mapping, branch key, fragment name check). No I/O here, so the node:test file can use fixtures.

/** Workspace package dirs that have their own tests/typecheck. */
export const PACKAGE_DIRS = [
  'apps/desktop', 'apps/host', 'apps/mobile', 'apps/phone', 'apps/renderer',
  'packages/acp', 'packages/adapter-claude', 'packages/adapter-cursor', 'packages/adapter-gemini', 'packages/adapter-grok', 'packages/adapter-opencode',
  'packages/mcp', 'packages/phone-core', 'packages/protocol', 'packages/tokens',
  'services/relay',
];

/** Packages that import each other (a change in the key can break the values). Keep in step with the workspace dependencies. */
export const DEPENDENTS = {
  'packages/protocol': PACKAGE_DIRS.filter((p) => p !== 'packages/protocol'),
  'packages/tokens': ['apps/renderer', 'apps/desktop', 'apps/phone'],
  'packages/acp': ['apps/host', 'apps/desktop', 'packages/adapter-claude', 'packages/adapter-cursor', 'packages/adapter-gemini', 'packages/adapter-grok', 'packages/adapter-opencode'],
};

export function ticketFromBranch(branch) {
  const m = /\b([A-Z][A-Z0-9]+-\d+)\b/.exec(branch ?? '');
  return m ? m[1] : null;
}

export function packageOf(file) {
  let best = null;
  for (const dir of PACKAGE_DIRS) if (file.startsWith(`${dir}/`) && (!best || dir.length > best.length)) best = dir;
  return best;
}

/** A fragment for ticket KEY is KEY.json or KEY-<lowercase suffix>.json (IDX-755-a). */
export function isFragmentFor(file, key) {
  if (!key) return false;
  const m = /^packages\/protocol\/changelog\.d\/([^/]+)\.json$/.exec(file);
  if (!m) return false;
  return m[1] === key || new RegExp(`^${key}-[a-z0-9]+$`).test(m[1]);
}

const isTest = (f) => /\.test\.(ts|tsx|mjs)$/.test(f);

/**
 * Which checks a set of changed files needs. Pure.
 * - packages: per-package dirs with changed files, mapped to {files (relative to the package)}.
 * - typecheck: those packages plus their dependents.
 * - flags: which guard groups to run.
 */
export function plan(files) {
  const byPackage = new Map();
  for (const f of files) {
    const pkg = packageOf(f);
    if (!pkg || f.includes('/changelog.d/') || /\.md$/.test(f)) continue;
    if (!byPackage.has(pkg)) byPackage.set(pkg, []);
    byPackage.get(pkg).push(f.slice(pkg.length + 1));
  }
  const typecheck = new Set();
  for (const pkg of byPackage.keys()) {
    if (!byPackage.get(pkg).some((r) => /\.tsx?$/.test(r))) continue;
    typecheck.add(pkg);
    // Dependents only see a change in shipped source, not in the package's own tests.
    if (byPackage.get(pkg).some((r) => r.startsWith('src/') && !isTest(r))) for (const d of DEPENDENTS[pkg] ?? []) typecheck.add(d);
  }
  const code = (f) => /^(apps|packages)\//.test(f) && !/\.(md|json)$/.test(f) && !f.includes('/changelog.d/');
  const rendererOrShared = files.some((f) => /^(apps\/renderer|packages\/(protocol|tokens))\//.test(f) && !f.includes('/changelog.d/'));
  const flags = {
    anySource: files.some(code),
    renderer: files.some((f) => f.startsWith('apps/renderer/')),
    // IDX-1175: the spacing / radius / icon lint scans renderer and phone source (and the tokens it reads).
    styleScan: files.some((f) => /^(apps\/(renderer|phone)\/src|packages\/tokens\/src|scripts\/lint)\//.test(f)),
    // KT.md lists Labs and the Settings navs: protocol config, renderer settings/guide, or the doc itself.
    kt: files.some((f) => f === 'docs/KT.md' || /^apps\/renderer\/src\//.test(f) || f === 'packages/protocol/src/config.ts'),
    notices: files.some((f) => f === 'pnpm-lock.yaml' || /(^|\/)package\.json$/.test(f) || /^apps\/desktop\/src\/notices\//.test(f)),
    rendererGuards: rendererOrShared,
    versionBump: files.includes('package.json'),
    host: files.some((f) => /^(apps\/host|packages\/(acp|adapter-[a-z]+|protocol))\//.test(f) && !isTest(f) && !f.includes("/changelog.d/")),
    scripts: files.some((f) => /^scripts\/(release-notes|check-)/.test(f) || f === 'scripts/personal-strings.allow.json'),
  };
  return { byPackage, typecheck: [...typecheck].sort(), flags };
}

/** Wrap-up line for a finished step. */
export function line(name, ok, ms, fix) {
  const secs = (ms / 1000).toFixed(1).padStart(5);
  return `${ok === 'skip' ? 'SKIP' : ok ? 'PASS' : 'FAIL'}  ${secs}s  ${name}${ok === false && fix ? `\n          fix: ${fix}` : ''}`;
}

/**
 * IDX-1207: every job of .github/workflows/ci.yml and the local step that reproduces it. A test keeps the keys equal to the jobs in ci.yml,
 * so a new CI job cannot be added without deciding what `check:pr` does about it. `local` is a plain-words pointer into check-pr.mjs.
 */
export const CI_JOBS = {
  'ticket-key': 'step "PR title has a Jira key" (reads the open PR title with gh; skipped when there is no PR yet)',
  'changelog-fragment': 'step "changelog fragment for the ticket" and "changelog has entry for version" (release-notes --check also checks every fragment)',
  changes: 'the lane line (scripts/ci/classify-changes.mjs run on your diff) and the "product docs pack" step',
  'release-bump-fast': 'the release-notes, README version, personal-strings, rollback, protocol compat and notices steps (they run on any change that can break them)',
  light: 'steps "tests related to <package>" (scripts/ci/related-tests.mjs, the same plan), "lint: raw controls" and "stale live selectors"',
  'light-build': 'typecheck steps; add --build to also build the changed packages and their dependents',
  guards: 'the "guard tests" step (scripts/ci/guard-map.json: tests in another package that read the files you changed)',
  'renderer-test-light': 'step "renderer tests" (the related-tests plan for the renderer; --full runs the whole suite as the post-merge run does)',
  'promotion-regression': 'not run here: only for dev to main promotion PRs',
  check: 'the changelog, README, personal-strings, rollback, drift-fakes, compat and live:stale steps, plus related tests (full suites: after the merge into dev, or a PR into main)',
  'check-build': 'typecheck steps (--build adds the build); the headless smoke is not run here',
  'renderer-test': 'step "renderer tests" with --full (on dev it runs after the merge; on a PR into main it is required)',
  appearance: 'step "appearance" (tokens build first when tokens or a consumer changed, then pnpm test:appearance)',
  gate: 'all of the above together: check:pr PASSED means the same jobs would be green',
  'dev-health': 'not run here: after a merge into dev it reports the full run; read it with node scripts/dev/dev-health.mjs',
};

/** Pure: `--base x`, `--base=x`, `--rebase`, `--no-fetch`, `--build`, `--full`. Unknown flags are reported, not ignored. */
export function parseArgs(argv, env = {}) {
  const o = { base: '', rebase: false, fetch: !env.CHECK_PR_NO_FETCH, build: false, full: false, unknown: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--base') o.base = argv[++i] ?? '';
    else if (a.startsWith('--base=')) o.base = a.slice(7);
    else if (a === '--rebase') o.rebase = true;
    else if (a === '--no-fetch') o.fetch = false;
    else if (a === '--build') o.build = true;
    else if (a === '--full') o.full = true;
    else o.unknown.push(a);
  }
  return o;
}
