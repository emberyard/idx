// IDX-844: the CI lane classifier (scripts/ci/classify-changes.mjs) and the shipped `gate` script in .github/workflows/ci.yml.
// A mistake here lets untested code merge, so every "must stay full" shape is pinned.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('../../../', import.meta.url).pathname;
const lib = (await import(new URL('../../../scripts/ci/classify-changes.mjs', import.meta.url).href)) as any;
const guardMap = (await import(new URL('../../../scripts/ci/guard-map.mjs', import.meta.url).href) as any).loadGuardMap(new URL('../../../', import.meta.url).pathname);
const release = (await import(new URL('../../../scripts/release/release.mjs', import.meta.url).href)) as any;
const workflow = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8');

const V = '0.1.73';
const PREV = '0.1.72';
const BRANCH = `feat/IDX-900-release-v${V}`;
const TITLE = `IDX-900 Release v${V}: version bump`;

const pkgDiff = (f: string) => `diff --git a/${f} b/${f}\n--- a/${f}\n+++ b/${f}\n@@ -3 +3 @@\n-  "version": "${PREV}",\n+  "version": "${V}",\n`;
const readmeDiff = `diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n@@ -9 +9 @@\n-&nbsp;macOS, Apple Silicon&nbsp;·&nbsp;v${PREV}&nbsp;·&nbsp;private beta\n+&nbsp;macOS, Apple Silicon&nbsp;·&nbsp;v${V}&nbsp;·&nbsp;private beta\n`;
const configDiff = (extra = '') => `diff --git a/packages/protocol/src/config.ts b/packages/protocol/src/config.ts\n--- a/packages/protocol/src/config.ts\n+++ b/packages/protocol/src/config.ts\n@@ -11890 +11890 @@ export const ROLLBACK = {\n-    '0.1.70': 49,\n+    '0.1.70': 49, '${PREV}': 49,${extra}\n`;

function bump(overrides: { drop?: string[]; add?: { status: string; path: string }[]; diff?: string; branch?: string; title?: string; sameRepo?: boolean } = {}) {
  const rows = [
    ...lib.BUMPED_PACKAGE_JSON.map((path: string) => ({ status: 'M', path })),
    { status: 'M', path: 'README.md' },
    { status: 'M', path: 'packages/protocol/src/config.ts' },
    { status: 'M', path: 'packages/protocol/src/changelog.ts' },
    { status: 'D', path: 'packages/protocol/changelog.d/IDX-899.json' },
    { status: 'A', path: `packages/protocol/fixtures/host/${PREV}.json` },
  ].filter((r) => !(overrides.drop ?? []).includes(r.path)).concat(overrides.add ?? []);
  const diff = overrides.diff ?? [...lib.BUMPED_PACKAGE_JSON.map(pkgDiff), readmeDiff, configDiff()].join('');
  return {
    branch: overrides.branch ?? BRANCH,
    title: overrides.title ?? TITLE,
    sameRepo: overrides.sameRepo ?? true,
    nameStatus: rows.map((r) => `${r.status}\t${r.path}`).join('\n') + '\n',
    diff,
  };
}
const lane = (i: any) => lib.classify(i).lane;

describe('classify-changes lanes (IDX-844)', () => {
  it('bump only -> release-bump fast lane (heavy off, fast on)', () => {
    const r = lib.classify(bump());
    expect(r).toMatchObject({ lane: 'release-bump', heavy: false, fast: true });
  });

  it('bump plus one extra file -> full, whatever the file is', () => {
    for (const path of ['apps/host/src/index.ts', 'pnpm-lock.yaml', '.github/workflows/ci.yml', 'scripts/ci/classify-changes.mjs', 'docs/NOTES.md', 'packages/protocol/changelog.d/x/y.json', 'apps/desktop/package.json.bak']) {
      expect(lane(bump({ add: [{ status: 'M', path }] }))).toBe('full');
    }
  });

  it('notes-only -> notes lane, normal PR -> full, empty -> full', () => {
    const ns = (...p: string[]) => ({ branch: 'feat/IDX-1-x', title: 'IDX-1 x', sameRepo: true, nameStatus: p.map((f) => `M\t${f}`).join('\n'), diff: '' });
    expect(lib.classify(ns('docs/DEVELOPING.md', 'docs/design/a.html', 'packages/protocol/changelog.d/IDX-1.json'))).toMatchObject({ lane: 'notes', heavy: false, fast: false });
    expect(lib.classify(ns('docs/DEVELOPING.md', 'apps/host/src/a.ts'))).toMatchObject({ lane: 'full', heavy: true, fast: false });
    expect(lane(ns('docs/sub/dir.md'))).toBe('full');
    expect(lane(ns('scripts/check-readme-version.mjs'))).toBe('full');
    expect(lane(ns('scripts/compat/snapshot.mjs'))).toBe('full');
    expect(lane(ns('README.md'))).toBe('full');
    expect(lane(ns())).toBe('full');
    expect(lane({ ...ns('apps/host/src/a.ts'), nameStatus: '' })).toBe('full');
  });

  it('a notes-only PR on a release-looking branch is still notes, and never a fast lane', () => {
    expect(lib.classify({ ...bump(), nameStatus: 'M\tdocs/a.md\n' })).toMatchObject({ lane: 'notes', fast: false });
  });

  it('branch, title, repo must all match exactly', () => {
    expect(lane(bump({ branch: `feat/IDX-900-release-v${V}-x` }))).toBe('full');
    expect(lane(bump({ branch: `fix/IDX-900-release-v${V}` }))).toBe('full');
    expect(lane(bump({ branch: `feat/IDX-901-release-v${V}` }))).toBe('full'); // key differs from the title
    expect(lane(bump({ branch: 'feat/IDX-900-release-v0.1.74' }))).toBe('full'); // version differs from the title
    expect(lane(bump({ title: `IDX-900 Release v${V}: version bump (#1)` }))).toBe('full');
    expect(lane(bump({ title: `IDX-900 release v${V}: version bump` }))).toBe('full');
    expect(lane(bump({ title: `Release v${V}: version bump` }))).toBe('full');
    expect(lane(bump({ title: '' }))).toBe('full');
    expect(lane(bump({ branch: '' }))).toBe('full');
    expect(lane(bump({ sameRepo: false }))).toBe('full');
  });

  it('every file in the bump set must keep its expected status', () => {
    const rows = (mut: (r: string) => string) => ({ ...bump(), nameStatus: mut(bump().nameStatus) });
    expect(lane(rows((t) => t.replace('M\tapps/host/package.json', 'D\tapps/host/package.json')))).toBe('full');
    expect(lane(rows((t) => t.replace('D\tpackages/protocol/changelog.d/IDX-899.json', 'M\tpackages/protocol/changelog.d/IDX-899.json')))).toBe('full');
    expect(lane(rows((t) => t.replace(`A\tpackages/protocol/fixtures/host/${PREV}.json`, `M\tpackages/protocol/fixtures/host/${PREV}.json`)))).toBe('full');
    expect(lane(rows((t) => t.replace('M\tREADME.md', 'R100\tREADME.md')))).toBe('full');
    expect(lane(rows((t) => t + `A\tpackages/protocol/fixtures/host/${PREV}.json\n`))).toBe('full'); // duplicated path
    expect(lane(rows((t) => t.replace(/\n$/, '\ngarbage line\n')))).toBe('full');
  });

  it('a bump missing a file it always changes is not a bump', () => {
    for (const p of ['package.json', 'apps/desktop/package.json', 'README.md', 'packages/protocol/src/config.ts', 'packages/protocol/src/changelog.ts']) {
      expect(lane(bump({ drop: [p] }))).toBe('full');
    }
  });

  it('the changed lines of the version files must be the bump lines and nothing else', () => {
    const base = lib.BUMPED_PACKAGE_JSON.map(pkgDiff);
    const swap = (i: number, text: string) => [...base.slice(0, i), text, ...base.slice(i + 1)];
    // dependency or script edited in a package.json
    const sneaky = `diff --git a/apps/host/package.json b/apps/host/package.json\n--- a/apps/host/package.json\n+++ b/apps/host/package.json\n@@ -3 +3 @@\n-  "version": "${PREV}",\n+  "version": "${V}",\n@@ -9 +9 @@\n-    "test": "vitest run",\n+    "test": "true",\n`;
    const i = lib.BUMPED_PACKAGE_JSON.indexOf('apps/host/package.json');
    expect(lane(bump({ diff: [...swap(i, sneaky), readmeDiff, configDiff()].join('') }))).toBe('full');
    // wrong target version
    const wrong = pkgDiff('apps/host/package.json').replace(`+  "version": "${V}"`, '+  "version": "9.9.9"');
    expect(lane(bump({ diff: [...swap(i, wrong), readmeDiff, configDiff()].join('') }))).toBe('full');
    // a package.json section missing from the diff
    expect(lane(bump({ diff: [...base.slice(1), readmeDiff, configDiff()].join('') }))).toBe('full');
    // README: other text changed
    expect(lane(bump({ diff: [...base, readmeDiff + '@@ -20 +20 @@\n-old\n+new\n', configDiff()].join('') }))).toBe('full');
    // config.ts: anything but a knownSchemas row
    const cfg = configDiff() + '@@ -5 +5 @@\n-export const A = 1;\n+export const A = 2;\n';
    expect(lane(bump({ diff: [...base, readmeDiff, cfg].join('') }))).toBe('full');
    const cfg2 = configDiff().replace("+    '0.1.70': 49, '0.1.72': 49,", '+    process.exit(0), \'0.1.72\': 49,');
    expect(lane(bump({ diff: [...base, readmeDiff, cfg2].join('') }))).toBe('full');
    // a diff section for a file that is not version-bearing
    expect(lane(bump({ diff: [...base, readmeDiff, configDiff(), 'diff --git a/x.ts b/x.ts\n+++ b/x.ts\n+a\n'].join('') }))).toBe('full');
    // empty / garbled diff
    expect(lane(bump({ diff: '' }))).toBe('full');
    expect(lane(bump({ diff: 'not a diff' }))).toBe('full');
  });

  it('bad input never throws and never yields a fast lane', () => {
    expect(lib.classify()).toMatchObject({ lane: 'full', fast: false });
    expect(lib.classify({ nameStatus: null, diff: null, branch: null, title: null })).toMatchObject({ lane: 'full' });
  });

  it('the bump file list equals what release.mjs bumps', () => {
    expect(lib.BUMPED_PACKAGE_JSON).toEqual(release.RELEASE.bumped);
  });

  it('the CLI prints the four outputs and fails closed on a missing file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-classify-'));
    const i = bump();
    writeFileSync(join(dir, 'ns.txt'), i.nameStatus);
    writeFileSync(join(dir, 'd.txt'), i.diff);
    const run = (args: string[]) => spawnSync('node', [join(ROOT, 'scripts/ci/classify-changes.mjs'), ...args], { encoding: 'utf8' });
    const ok = run(['--branch', BRANCH, '--title', TITLE, '--same-repo', 'true', '--name-status', join(dir, 'ns.txt'), '--diff', join(dir, 'd.txt')]);
    expect(ok.status).toBe(0);
    expect(ok.stdout).toMatch(/^lane=release-bump\nheavy=false\nfast=true\nlight=false\nrenderer=false\nregression=false\npackages=\ndependents=\nguards=\nreason=.+\n$/);
    const bad = run(['--branch', BRANCH, '--title', TITLE, '--same-repo', 'true', '--name-status', join(dir, 'missing.txt'), '--diff', join(dir, 'd.txt')]);
    expect(bad.stdout).toMatch(/^lane=full\nheavy=true\nfast=false\n/);
    const none = run([]);
    expect(none.stdout).toMatch(/^lane=full\nheavy=true\nfast=false\nlight=false\nrenderer=false\nregression=false\n/);
  });
});

describe('classify-changes dev lane (IDX-1113)', () => {
  const devPr = (files: string[], extra: Record<string, unknown> = {}) => lib.classify({
    branch: 'feat/IDX-1113-something', title: 'IDX-1113 Something', base: 'dev', sameRepo: true,
    nameStatus: files.map((f) => `M\t${f}`).join('\n') + '\n', diff: '', guardMap, ...extra,
  });
  it('a package-only pull request into dev is the light lane', () => {
    const r = devPr(['packages/protocol/src/config.ts', 'apps/desktop/src/main/index.ts']);
    expect(r).toMatchObject({ lane: 'light', heavy: false, fast: false, light: true, regression: false });
    expect(r.packages).toBe('@idx/desktop,@idx/protocol');
    expect(r.dependents).toBe('');
  });
  it('renderer=true only when the renderer is in the test list, not when it is only a dependent (IDX-1169)', () => {
    expect(devPr(['apps/renderer/src/App.tsx', 'packages/tokens/src/index.ts']).renderer).toBe(true);
    expect(devPr(['apps/desktop/src/main/index.ts']).renderer).toBe(false);
    const dep = devPr(['packages/protocol/src/config.ts'], { deps: { '@idx/renderer': ['@idx/protocol'] } });
    expect(dep.dependents).toBe('@idx/renderer');
    expect(dep.renderer).toBe(false);
    expect(lib.formatOutput(devPr(['apps/renderer/src/App.tsx']))).toMatch(/\nlight=true\nrenderer=true\nregression=false\n/);
    expect(devPr(['pnpm-lock.yaml']).renderer ?? false).toBe(false);
  });
  it('a host-only change also runs the renderer guards that scan host source (IDX-1188: the IDX-1166 hole)', () => {
    const r = devPr(['apps/host/src/review/revert.ts']);
    expect(r.packages).toBe('@idx/host');
    expect(r.renderer).toBe(false);
    expect(r.guards.split(',')).toEqual(expect.arrayContaining(['apps/renderer/src/lib/constantsLint.test.ts', 'apps/renderer/src/accounts/capabilities.test.tsx']));
    expect(r.guards).not.toContain('apps/host/test/accounts.test.ts'); // host's own suite already runs
    expect(lib.formatOutput(r)).toMatch(/\nguards=apps\/[^\n]*constantsLint\.test\.ts[^\n]*\nreason=/);
  });
  it('a renderer change does not name the renderer guards again, but names the protocol ones that read it', () => {
    const r = devPr(['apps/renderer/src/App.tsx']);
    expect(r.renderer).toBe(true);
    expect(r.guards).not.toContain('apps/renderer/');
    expect(r.guards).toContain('packages/protocol/test/personal-strings.test.ts');
  });
  it('a change names only the guards that scan it, and no guard map is doubt: the full lane', () => {
    expect(devPr(['packages/adapter-kimi/src/index.ts']).guards.split(',')).not.toContain('apps/renderer/src/lib/constantsLint.test.ts');
    expect(devPr(['packages/adapter-kimi/src/index.ts']).guards.split(',')).toContain('packages/protocol/test/personal-strings.test.ts'); // it scans every package
    const noMap = devPr(['apps/host/src/a.ts'], { guardMap: null });
    expect(noMap).toMatchObject({ lane: 'full', heavy: true });
  });
  it('dependents are typechecked, not added to the test list', () => {
    const r = devPr(['packages/protocol/src/config.ts'], { deps: { '@idx/renderer': ['@idx/protocol'], '@idx/desktop': ['@idx/host'] } });
    expect(r.packages).toBe('@idx/protocol');
    expect(r.dependents).toBe('@idx/renderer');
  });
  it('a protocol or phone-core change also tests the phone apps that read it, not the other dependents (IDX-1188)', () => {
    const deps = { '@idx/phone': ['@idx/protocol'], '@idx/mobile': ['@idx/phone-core'], '@idx/phone-core': ['@idx/protocol'], '@idx/renderer': ['@idx/protocol'], '@idx/desktop': ['@idx/host'] };
    const r = devPr(['packages/protocol/src/config-review.ts'], { deps });
    expect(r.packages).toBe('@idx/mobile,@idx/phone,@idx/phone-core,@idx/protocol');
    expect(r.dependents).toBe('@idx/renderer');
    expect(devPr(['apps/host/src/a.ts'], { deps }).packages).toBe('@idx/host');
  });
  it('a salvage-only change into dev tests salvage, not every package', () => {
    const r = devPr(['packages/salvage/pty/src/env.ts'], { deps: { '@idx/host': ['@idx/salvage-pty'], '@idx/adapter-gemini': ['@idx/salvage-pty'] } });
    expect(r).toMatchObject({ lane: 'light', heavy: false, packages: '@idx/salvage-pty' });
    expect(r.dependents.split(',')).toEqual(['@idx/adapter-gemini', '@idx/host']);
  });
  it('the design-language doc is not notes: the token test that reads it runs, and dependents are not rebuilt', () => {
    expect(lane({ branch: 'feat/IDX-1-x', title: 'IDX-1 x', sameRepo: true, nameStatus: 'M\tdocs/design/design-language.md\n', diff: '' })).toBe('full');
    const r = devPr(['docs/design/design-language.md'], { deps: { '@idx/renderer': ['@idx/tokens'], '@idx/phone': ['@idx/tokens'] } });
    expect(r).toMatchObject({ lane: 'light', heavy: false, packages: '@idx/tokens', dependents: '', renderer: false });
    // IDX-1207: another doc next to it no longer forces the full lane; the tests that name that doc run instead.
    expect(devPr(['docs/design/design-language.md', 'docs/DEVELOPING.md'])).toMatchObject({ lane: 'light', packages: '@idx/tokens' });
    expect(lib.classify({ branch: 'feat/IDX-1-x', title: 'IDX-1 x', sameRepo: true, nameStatus: 'M\tdocs/design/a.html\n', diff: '' }).lane).toBe('notes');
  });
  it('a lockfile or a workflow file on a dev pull request stays full', () => {
    expect(devPr(['packages/protocol/src/config.ts', 'pnpm-lock.yaml']).lane).toBe('full');
    expect(devPr(['.github/workflows/ci.yml']).lane).toBe('full');
    expect(devPr(['apps/host/src/a.ts', 'scripts/ci/classify-changes.mjs']).lane).toBe('full');
    expect(devPr(['apps/host/src/a.ts', 'scripts/release/release.mjs']).lane).toBe('full');
    expect(devPr(['apps/host/src/a.ts', 'README.md']).lane).toBe('full');
  });
  it('IDX-1207: a doc, a fragment or a live script next to package files keeps the light lane and adds no package', () => {
    const r = devPr(['apps/renderer/src/App.tsx', 'docs/KT.md', 'packages/protocol/changelog.d/IDX-1113.json', 'scripts/live/menu-check.mjs']);
    expect(r).toMatchObject({ lane: 'light', heavy: false, renderer: true, packages: '@idx/renderer' });
    const only = devPr(['scripts/live/menu-check.mjs', 'packages/protocol/changelog.d/IDX-1113.json']);
    expect(only).toMatchObject({ lane: 'light', packages: '', dependents: '', renderer: false });
    expect(lib.outsideNeedle('scripts/live/a-check.mjs')).toBe('scripts/live/');
    expect(lib.outsideNeedle('packages/protocol/changelog.d/IDX-1.json')).toBe('changelog.d');
    expect(lib.outsideNeedle('docs/KT.md')).toBe('docs/KT.md');
    for (const f of ['scripts/lint.mjs', 'scripts/ci/x.mjs', 'README.md', 'package.json', '.github/workflows/ci.yml', 'packages/protocol/changelog.d/x/y.json']) expect(lib.outsideNeedle(f)).toBe('');
  });
  it('the same package change into main stays full', () => {
    expect(devPr(['packages/protocol/src/config.ts'], { base: 'main' }).lane).toBe('full');
  });
  it('promoting dev into main is full and asks for the regression', () => {
    const r = lib.classify({ branch: 'dev', title: 'IDX-1113 Promote dev to main', base: 'main', sameRepo: true, nameStatus: 'M\tapps/host/src/index.ts\n', diff: '' });
    expect(r).toMatchObject({ lane: 'full', heavy: true, regression: true, light: false });
  });
  it('a release bump is not the light lane even if the base is dev', () => {
    expect(lib.classify({ ...bump(), base: 'dev' }).lane).not.toBe('light');
  });
});

// The gate script as shipped in ci.yml, run for real with each combination of job results.
describe('ci.yml gate script (IDX-844)', () => {
  const gate = (() => {
    const at = workflow.indexOf('\n  gate:');
    const run = workflow.indexOf('        run: |\n', at);
    const body = workflow.slice(run + '        run: |\n'.length);
    return body.split('\n').map((l) => l.replace(/^ {10}/, '')).join('\n');
  })();
  const results = ['success', 'failure', 'cancelled', 'skipped'];
  const run = (env: Record<string, string>) => {
    const merged: Record<string, string> = { PATH: process.env.PATH ?? '', LIGHT: 'false', RLIGHT: 'false', GUARDS: '', REGRESSION: 'false', LIGHT_JOB: 'skipped', RLIGHT_JOB: 'skipped', GUARDS_JOB: 'skipped', PROMO: 'skipped', FRAG: 'skipped', BASE_REF: '', ...env };
    // The loop below varies CHECK and LIGHT_JOB. The build jobs must follow them unless a case sets them apart.
    if (!Object.prototype.hasOwnProperty.call(env, 'CHECK_BUILD')) merged.CHECK_BUILD = merged.CHECK ?? '';
    if (!Object.prototype.hasOwnProperty.call(env, 'LIGHT_BUILD')) merged.LIGHT_BUILD = merged.LIGHT_JOB ?? 'skipped';
    return spawnSync('bash', ['-ec', gate], { env: merged, encoding: 'utf8' }).status;
  };
  const pass = (e: Record<string, string>) => run(e) === 0;

  it('passes in exactly four shapes and fails every other combination', () => {
    const allowed = (e: any) => {
      if (e.CHANGES !== 'success') return e.CHECK === 'success' && e.RENDER === 'success' && e.FAST_JOB === 'skipped';
      if (e.HEAVY === 'true' && e.FAST === 'false') return e.CHECK === 'success' && e.RENDER === 'success' && e.FAST_JOB === 'skipped';
      if (e.HEAVY === 'false' && e.FAST === 'false') return e.CHECK === 'skipped' && e.RENDER === 'skipped' && e.FAST_JOB === 'skipped';
      if (e.HEAVY === 'false' && e.FAST === 'true') return e.CHECK === 'skipped' && e.RENDER === 'skipped' && e.FAST_JOB === 'success';
      return false;
    };
    let passes = 0;
    for (const CHANGES of ['success', 'failure', 'skipped'])
      for (const HEAVY of ['true', 'false', ''])
        for (const FAST of ['true', 'false', ''])
          for (const CHECK of results)
            for (const RENDER of results)
              for (const FAST_JOB of results) {
                const e = { CHANGES, HEAVY, FAST, CHECK, RENDER, FAST_JOB };
                const got = pass(e);
                if (got !== allowed(e)) throw new Error(`gate ${got ? 'passed' : 'failed'} for ${JSON.stringify(e)}`);
                if (got) passes++;
              }
    expect(passes).toBeGreaterThan(0);
  }, 120_000);

  it('the named dangerous cases', () => {
    const fastLane = { CHANGES: 'success', HEAVY: 'false', FAST: 'true', CHECK: 'skipped', RENDER: 'skipped' };
    expect(pass({ ...fastLane, FAST_JOB: 'success' })).toBe(true);
    expect(pass({ ...fastLane, FAST_JOB: 'failure' })).toBe(false);
    expect(pass({ ...fastLane, FAST_JOB: 'skipped' })).toBe(false); // fast job skipped by accident
    expect(pass({ ...fastLane, FAST_JOB: 'cancelled' })).toBe(false);
    expect(pass({ ...fastLane, FAST_JOB: '' })).toBe(false);
    expect(pass({ CHANGES: 'success', HEAVY: 'true', FAST: 'true', CHECK: 'success', RENDER: 'success', FAST_JOB: 'success' })).toBe(false); // contradictory outputs
    expect(pass({ CHANGES: 'failure', HEAVY: '', FAST: '', CHECK: 'skipped', RENDER: 'skipped', FAST_JOB: 'skipped' })).toBe(false);
    const light = { CHANGES: 'success', HEAVY: 'false', FAST: 'false', LIGHT: 'true', REGRESSION: 'false', CHECK: 'skipped', RENDER: 'skipped', FAST_JOB: 'skipped', PROMO: 'skipped' };
    expect(pass({ ...light, LIGHT_JOB: 'success' })).toBe(true);
    expect(pass({ ...light, LIGHT_JOB: 'failure' })).toBe(false);
    expect(pass({ ...light, LIGHT_JOB: 'skipped' })).toBe(false);
    // IDX-1169: with the renderer in the light test list, every shard job must have succeeded too.
    const lightR = { ...light, LIGHT_JOB: 'success', RLIGHT: 'true' };
    expect(pass({ ...lightR, RLIGHT_JOB: 'success' })).toBe(true);
    for (const r of ['failure', 'cancelled', 'skipped', '']) expect(pass({ ...lightR, RLIGHT_JOB: r })).toBe(false);
    expect(pass({ ...light, LIGHT_JOB: 'success', RLIGHT: 'false', RLIGHT_JOB: 'success' })).toBe(false); // ran when not asked for: contradictory
    expect(pass({ ...light, LIGHT_JOB: 'success', RLIGHT: 'false', RLIGHT_JOB: 'skipped' })).toBe(true);
    // IDX-1188: the cross-package guard job must succeed exactly when the classifier named guards
    const lightG = { ...light, LIGHT_JOB: 'success', RLIGHT: 'false', RLIGHT_JOB: 'skipped', GUARDS: 'apps/renderer/src/lib/constantsLint.test.ts' };
    expect(pass({ ...lightG, GUARDS_JOB: 'success' })).toBe(true);
    for (const r of ['failure', 'cancelled', 'skipped', '']) expect(pass({ ...lightG, GUARDS_JOB: r })).toBe(false);
    expect(pass({ ...lightG, GUARDS: '', GUARDS_JOB: 'success' })).toBe(false);
    expect(pass({ ...lightG, GUARDS: '', GUARDS_JOB: 'skipped' })).toBe(true);
    expect(pass({ CHANGES: 'success', HEAVY: 'true', FAST: 'false', CHECK: 'success', RENDER: 'success', FAST_JOB: 'skipped', GUARDS_JOB: 'success' })).toBe(false);
    // a renderer shard job that ran on any other lane is not a valid shape
    expect(pass({ CHANGES: 'success', HEAVY: 'true', FAST: 'false', CHECK: 'success', RENDER: 'success', FAST_JOB: 'skipped', RLIGHT_JOB: 'success' })).toBe(false);
    const promo = { CHANGES: 'success', HEAVY: 'true', FAST: 'false', LIGHT: 'false', REGRESSION: 'true', CHECK: 'success', RENDER: 'success', FAST_JOB: 'skipped', LIGHT_JOB: 'skipped' };
    expect(pass({ ...promo, PROMO: 'success' })).toBe(true);
    expect(pass({ ...promo, PROMO: 'skipped' })).toBe(false);
    expect(pass({ ...promo, PROMO: 'failure' })).toBe(false);
    // Typecheck and build are their own jobs. A red build must not ride through on a green test job.
    const full = { CHANGES: 'success', HEAVY: 'true', FAST: 'false', LIGHT: 'false', REGRESSION: 'false', CHECK: 'success', RENDER: 'success', FAST_JOB: 'skipped', LIGHT_JOB: 'skipped', PROMO: 'skipped' };
    expect(pass({ ...full, CHECK_BUILD: 'failure' })).toBe(false);
    expect(pass({ ...full, CHECK_BUILD: 'skipped' })).toBe(false);
    expect(pass({ ...full, CHECK_BUILD: 'success' })).toBe(true);
    expect(pass({ ...light, LIGHT_JOB: 'success', LIGHT_BUILD: 'failure' })).toBe(false);
    expect(pass({ ...light, LIGHT_JOB: 'success', LIGHT_BUILD: 'skipped' })).toBe(false);
    expect(pass({ ...light, LIGHT_JOB: 'success', LIGHT_BUILD: 'success' })).toBe(true);
    // IDX-1207: a pull request into dev needs the changelog-fragment job green; anywhere else that job must not have run.
    const lightDev = { ...light, LIGHT_JOB: 'success', LIGHT_BUILD: 'success', BASE_REF: 'dev' };
    expect(pass({ ...lightDev, FRAG: 'success' })).toBe(true);
    for (const r of ['failure', 'cancelled', 'skipped', '']) expect(pass({ ...lightDev, FRAG: r })).toBe(false);
    expect(pass({ ...full, CHECK_BUILD: 'success', BASE_REF: 'dev', FRAG: 'failure' })).toBe(false); // the full lane into dev too
    expect(pass({ ...full, CHECK_BUILD: 'success', BASE_REF: 'dev', FRAG: 'success' })).toBe(true);
    expect(pass({ ...full, CHECK_BUILD: 'success', BASE_REF: 'main', FRAG: 'success' })).toBe(false); // ran where it never should
    expect(pass({ ...full, CHECK_BUILD: 'success', BASE_REF: 'main', FRAG: 'skipped' })).toBe(true);
  });
});

describe('ci.yml wiring (IDX-844)', () => {
  it('the fast job needs changes, runs only on fast=true, and gate needs it', () => {
    expect(workflow).toMatch(/\n  release-bump-fast:\n    needs: \[changes\]\n    if: needs\.changes\.result == 'success' && needs\.changes\.outputs\.fast == 'true'\n/);
    expect(workflow).toMatch(/\n  gate:\n    needs: \[changes, check, check-build, renderer-test, release-bump-fast, light, light-build, renderer-test-light, guards, promotion-regression, changelog-fragment\]\n/);
    expect(workflow).toContain("needs.changes.outputs.light == 'true'");
    // IDX-1169: the light lane's renderer tests are sharded 4 ways like the full lane's, and run only when asked for.
    expect(workflow).toMatch(/\n  renderer-test-light:\n    needs: \[changes\]\n    if: needs\.changes\.result == 'success' && needs\.changes\.outputs\.light == 'true' && needs\.changes\.outputs\.renderer == 'true'\n/);
    expect(workflow).toMatch(/\n  guards:\n    needs: \[changes\]\n    if: needs\.changes\.result == 'success' && needs\.changes\.outputs\.light == 'true' && needs\.changes\.outputs\.guards != ''\n/);
    expect(workflow).toContain('node scripts/ci/run-guards.mjs "$GUARDS"');
    // IDX-1207: the full lane runs the whole renderer suite in 4 shards; the light lane runs the related renderer tests in 4 shards.
    expect(workflow.split('vitest run --shard=${{ matrix.shard }}/4').length - 1).toBe(1);
    expect(workflow).toContain('node scripts/ci/related-tests.mjs --files "$RUNNER_TEMP/ci-files.txt" --packages "$PACKAGES" --only @idx/renderer --shard ${{ matrix.shard }}/4');
    expect(workflow).toContain('node scripts/ci/promotion-check.mjs');
    expect(workflow).not.toContain('regression.sh');
  });

  it('typecheck and build are separate jobs from the tests (IDX-1174: the desktop build rewrites the notices file for Linux)', () => {
    const lightJob = workflow.slice(workflow.indexOf('\n  light:\n'), workflow.indexOf('\n  light-build:\n'));
    expect(lightJob).toContain('node scripts/ci/related-tests.mjs');
    expect(lightJob).not.toContain('"${with_deps[@]}" build');
    const lightBuild = workflow.slice(workflow.indexOf('\n  light-build:\n'), workflow.indexOf('\n  guards:\n'));
    expect(lightBuild).toContain('"${build_args[@]}" typecheck');
    expect(lightBuild).toContain('"${with_deps[@]}" build');
    expect(lightBuild.indexOf('typecheck')).toBeLessThan(lightBuild.indexOf('"${with_deps[@]}" build'));
    const checkJob = workflow.slice(workflow.indexOf('\n  check:\n'), workflow.indexOf('\n  check-build:\n'));
    expect(checkJob).toContain("--filter '!@idx/renderer' test");
    expect(checkJob).not.toContain('run: pnpm build');
    expect(checkJob).not.toContain('run: pnpm typecheck');
    const checkBuild = workflow.slice(workflow.indexOf('\n  check-build:\n'), workflow.indexOf('\n  renderer-test:\n'));
    expect(checkBuild.indexOf('run: pnpm typecheck')).toBeGreaterThan(0);
    expect(checkBuild.indexOf('run: pnpm build')).toBeGreaterThan(checkBuild.indexOf('run: pnpm typecheck'));
    expect(checkBuild.indexOf('scripts/headless/smoke.mjs')).toBeGreaterThan(checkBuild.indexOf('run: pnpm build'));
  });

  it('heavy jobs still run whenever changes did not succeed or said heavy', () => {
    const cond = "if: always() && (needs.changes.result != 'success' || needs.changes.outputs.heavy == 'true')";
    expect(workflow.split(cond).length - 1).toBe(4); // check, check-build, renderer-test, and the non-blocking appearance job (IDX-1154)
  });

  it('the changes job calls the classifier and exports heavy and fast', () => {
    expect(workflow).toContain('node scripts/ci/classify-changes.mjs');
    expect(workflow).toContain('fast: ${{ steps.paths.outputs.fast }}');
    expect(workflow).toContain('heavy: ${{ steps.paths.outputs.heavy }}');
  });

  it('the fast job runs the guard tests, and they exist', () => {
    const fast = workflow.slice(workflow.indexOf('\n  release-bump-fast:'), workflow.indexOf('\n  light:'));
    expect(fast).toContain('pnpm --filter @idx/protocol test');
    expect(fast).not.toContain('test/changelog.test.ts');
    // The phone ship test lives in the protocol suite. The fast lane used to name ten files and skip this one.
    expect(readFileSync(join(ROOT, 'packages/protocol/test/review-ship.test.ts'), 'utf8').length).toBeGreaterThan(0);
    for (const f of ['src/notices/notices.test.ts', 'src/main/packaging.test.ts']) {
      expect(workflow).toContain(f);
      expect(readFileSync(join(ROOT, 'apps/desktop', f), 'utf8').length).toBeGreaterThan(0);
    }
  });
});
