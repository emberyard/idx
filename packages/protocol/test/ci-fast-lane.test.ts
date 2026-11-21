// IDX-1207: the dev fast lane. Merging into dev waits for fast checks only (scripts/ci/related-tests.mjs, scripts/ci/fragment-check.mjs);
// the full suites run after the merge (ci.yml on push to dev) and `dev-health` reports them (scripts/dev/dev-health.mjs).
// The fast lane must still fail on a broken related test, a scanner, a missing fragment; main keeps the full gate.
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('../../../', import.meta.url).pathname;
const rel = (await import(new URL('../../../scripts/ci/related-tests.mjs', import.meta.url).href)) as any;
const frag = (await import(new URL('../../../scripts/ci/fragment-check.mjs', import.meta.url).href)) as any;
const health = (await import(new URL('../../../scripts/dev/dev-health-lib.mjs', import.meta.url).href)) as any;
const guardMap = (await import(new URL('../../../scripts/ci/guard-map.mjs', import.meta.url).href) as any).loadGuardMap(ROOT);
const workflow = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8');
const job = (name: string) => {
  const at = workflow.indexOf(`\n  ${name}:\n`);
  const next = workflow.slice(at + 3).search(/\n  [a-z][a-z0-9-]*:\n/);
  return next < 0 ? workflow.slice(at) : workflow.slice(at, at + 3 + next);
};

describe('related tests plan (IDX-1207)', () => {
  const tests = {
    'apps/renderer/src/chat/Row.test.tsx': "import { Row } from './Row';",
    'apps/renderer/src/lib/tokenGuard.test.ts': "import { readFileSync } from 'node:fs';",
    'apps/renderer/src/guide/InAppGuide.test.tsx': "const ktPath = join(root, 'docs/KT.md'); readFileSync(ktPath)",
    'apps/renderer/src/ui/kitGuard.test.ts': 'scan()',
    'apps/host/test/push.test.ts': "import { x } from '../../../scripts/live/fake-push.mjs';",
    'apps/host/test/plain.test.ts': "import { y } from '../src/y';",
    'packages/protocol/test/changelog-fragments.test.ts': "const dir = 'packages/protocol/changelog.d';",
  };
  const runner = (d: string) => (d === 'apps/mobile' ? 'jest' : 'vitest');
  const plan = (files: string[], packages: string[], extra = {}) => rel.planRelated({ files, packages, tests, runner, guardTests: ['apps/renderer/src/ui/kitGuard.test.ts'], ...extra });

  it('a renderer change: related to the file, plus every file-reading test and the guard-map tests of the renderer', () => {
    const [p] = plan(['apps/renderer/src/chat/Row.tsx'], ['@idx/renderer']);
    expect(p).toMatchObject({ dir: 'apps/renderer', mode: 'related', changed: ['src/chat/Row.tsx'] });
    expect(p.always).toEqual(['src/guide/InAppGuide.test.tsx', 'src/lib/tokenGuard.test.ts', 'src/ui/kitGuard.test.ts']);
    expect(rel.commandFor(p, 'vitest', '2/4')[1]).toEqual(['exec', 'vitest', 'related', '--run', '--passWithNoTests', '--shard=2/4', 'src/chat/Row.tsx', ...p.always]);
  });

  it('a config or manifest change, or a package tested only as a reader, runs that package whole', () => {
    expect(plan(['apps/renderer/vite.config.ts'], ['@idx/renderer'])[0]).toMatchObject({ mode: 'all' });
    expect(plan(['apps/host/package.json'], ['@idx/host'])[0]).toMatchObject({ mode: 'all' });
    expect(plan(['apps/renderer/lab/stories/a.tsx'], ['@idx/renderer'])[0]).toMatchObject({ mode: 'related', changed: ['lab/stories/a.tsx'] });
    const phone = plan(['packages/protocol/src/config.ts'], ['@idx/protocol', '@idx/phone']).find((x: any) => x.dir === 'apps/phone');
    expect(phone.mode).toBe('all');
    expect(rel.commandFor(phone, 'vitest')[1]).toEqual(['exec', 'vitest', 'run', '--passWithNoTests']);
    expect(rel.commandFor({ mode: 'all' }, 'jest')[1]).toEqual(['run', 'test']);
  });

  it('a changed doc, fragment or live script runs the tests that name it, wherever they live', () => {
    const got = plan(['docs/KT.md', 'packages/protocol/changelog.d/IDX-9.json', 'scripts/live/fake-push.mjs'], []);
    expect(got.map((x: any) => [x.dir, x.always])).toEqual([
      ['apps/host', ['test/push.test.ts']],
      ['apps/renderer', ['src/guide/InAppGuide.test.tsx']],
      ['packages/protocol', ['test/changelog-fragments.test.ts']],
    ]);
    expect(plan(['docs/OTHER.md'], [])).toEqual([]);
  });

  it('--only and --skip split the renderer from the rest; jest uses findRelatedTests', () => {
    const files = ['apps/renderer/src/chat/Row.tsx', 'apps/host/src/y.ts', 'apps/mobile/src/a.ts'];
    const pk = ['@idx/renderer', '@idx/host', '@idx/mobile'];
    expect(plan(files, pk, { only: '@idx/renderer' }).map((x: any) => x.dir)).toEqual(['apps/renderer']);
    expect(plan(files, pk, { skip: '@idx/renderer' }).map((x: any) => x.dir)).toEqual(['apps/host', 'apps/mobile']);
    const mobile = plan(files, pk).find((x: any) => x.dir === 'apps/mobile');
    expect(rel.commandFor(mobile, 'jest')[1].slice(0, 5)).toEqual(['exec', 'jest', '--ci', '--passWithNoTests', '--findRelatedTests']);
  });

  it('deleted files are left to the typecheck', () => {
    expect(rel.existingFromNameStatus('M\ta.ts\nD\tb.ts\nA\tc.ts\n')).toEqual(['a.ts', 'c.ts']);
  });

  it('the real repo: a renderer change picks up the scanners that broke dev tonight (tokenGuard, constantsLint, kitGuard)', () => {
    const real = rel.readTests(ROOT.replace(/\/$/, ''));
    const [p] = rel.planRelated({ files: ['apps/renderer/src/shell/TopBar.tsx'], packages: ['@idx/renderer'], tests: real, runner: (d: string) => rel.runnerOf(ROOT, d) });
    for (const t of ['src/lib/tokenGuard.test.ts', 'src/lib/constantsLint.test.ts', 'src/ui/kitGuard.test.ts', 'src/store/needsYouSites.test.ts']) expect(p.always).toContain(t);
  });
});

describe('changelog fragment rule (IDX-1207)', () => {
  const v = (o: any) => frag.fragmentVerdict({ base: 'dev', title: 'IDX-77 Thing', branch: 'feat/IDX-77-thing', names: [], ...o });
  it('a dev pull request needs KEY.json or KEY-suffix.json for the title key', () => {
    expect(v({}).ok).toBe(false);
    expect(v({ names: ['IDX-77.json'] }).ok).toBe(true);
    expect(v({ names: ['IDX-77-fast.json'] }).ok).toBe(true);
    expect(v({ names: ['IDX-770.json', 'IDX-7.json', 'IDX-77-Fast.json'] }).ok).toBe(false);
    expect(v({ title: 'no key', branch: 'fix/IDX-77-x', names: ['IDX-77.json'] }).ok).toBe(true);
    expect(v({ title: 'no key', branch: 'nokey' }).ok).toBe(false);
  });
  it('main pull requests and release bumps are not asked', () => {
    expect(v({ base: 'main' }).ok).toBe(true);
    expect(v({ branch: 'feat/IDX-900-release-v0.1.90', title: 'IDX-900 Release v0.1.90: version bump' }).ok).toBe(true);
  });
});

describe('dev health helpers (IDX-1207)', () => {
  it('state from the jobs: skipped PR-only jobs and the report job do not count', () => {
    const j = (name: string, conclusion: string | null, status = 'completed') => ({ name, status, conclusion });
    expect(health.summarizeJobs([j('check', 'success'), j('ticket-key', 'skipped'), j('dev-health', null, 'in_progress')]).state).toBe('green');
    const red = health.summarizeJobs([j('check', 'success'), j('renderer-test (2)', 'failure'), j('appearance', 'cancelled')]);
    expect(red).toMatchObject({ state: 'red', failed: ['renderer-test (2)', 'appearance'] });
    expect(health.summarizeJobs([j('check', null, 'in_progress')]).state).toBe('running');
    expect(health.summarizeJobs([]).state).toBe('unknown');
  });
  it('failing tests from a real vitest log line, colour codes and timestamps removed', () => {
    const log = '2026-11-20T22:27:27.6382245Z \u001b[41m\u001b[1m FAIL \u001b[22m\u001b[49m src/lib/tokenGuard.test.ts\u001b[2m > \u001b[22mtoken guard\u001b[2m > \u001b[22m../shell/TopBar.tsx uses tokens only\n'
      + '2026-11-20T22:27:27.6Z  FAIL  src/lib/tokenGuard.test.ts > token guard > ../shell/TopBar.tsx uses tokens only\n2026-11-20T22:27:27.8Z   × "pnpm recursive exec" failed in /x\n';
    expect(health.failingTests(log)).toEqual(['src/lib/tokenGuard.test.ts > token guard > ../shell/TopBar.tsx uses tokens only']);
  });
  it('suspect PRs are the squash merges after the last green head, newest first', () => {
    expect(health.suspectPrs(['IDX-3 c (#1203)\n\nbody (#1)', 'IDX-2 b (#1201)', 'Merge branch x', 'IDX-2 b (#1201)'])).toEqual([1203, 1201]);
  });
  it('the issue gets a comment when dev turns red, an edit while it stays red, one when it is green again', () => {
    expect([health.issueAction(false, 'red'), health.issueAction(true, 'red'), health.issueAction(true, 'green'), health.issueAction(false, 'green')])
      .toEqual(['new-red-comment', 'edit-red-comment', 'new-green-comment', 'none']);
  });
  it('the report names the suspects and the failing tests; the status text fits 140 characters', () => {
    const r = health.renderReport({ repo: 'o/r', sha: 'abcdef1234567', state: 'red', failed: ['check'], tests: ['src/a.test.ts > x'], lastGreen: '1234567890', suspects: [12, 11] });
    expect(r).toContain('RED at abcdef123');
    expect(r).toContain('#12 #11');
    expect(r).toContain('`src/a.test.ts > x`');
    expect(health.statusDescription({ state: 'red', failed: Array(40).fill('renderer-test (1)'), suspects: [1] }).length).toBeLessThanOrEqual(140);
  });
});

describe('ci.yml fast lane wiring (IDX-1207)', () => {
  it('a push to dev runs the full lane, never cancelled mid-run; main and pull requests keep cancelling', () => {
    expect(workflow).toMatch(/\non:\n  push:\n(?:    #.*\n)*    branches: \[main, dev\]\n/);
    expect(workflow).toContain("cancel-in-progress: ${{ github.ref != 'refs/heads/dev' }}");
  });
  it('the changelog-fragment job runs on pull requests into dev, without an install, and gate needs it', () => {
    const j = job('changelog-fragment');
    expect(j).toContain("if: github.event_name == 'pull_request' && github.event.pull_request.base.ref == 'dev'");
    expect(j).toContain('node scripts/ci/fragment-check.mjs');
    expect(j).toContain('node scripts/release-notes.ts --check');
    expect(j).not.toContain('pnpm install');
    expect(job('gate')).toContain('changelog-fragment]');
  });
  it('the light lane runs lint, live:stale and the related tests; no whole-suite run', () => {
    const j = job('light');
    for (const s of ['pnpm live:stale', 'node scripts/lint/raw-controls.mjs', 'node scripts/ci/related-tests.mjs', 'node --check "$f"']) expect(j).toContain(s);
    expect(j).not.toMatch(/pnpm -r [^\n]* test\b/);
    expect(job('renderer-test-light')).not.toContain('vitest run');
  });
  it('dev-health runs only after a push to dev, after the full jobs, with only the rights it needs', () => {
    const j = job('dev-health');
    expect(j).toContain('needs: [check, check-build, renderer-test, appearance, gate]');
    expect(j).toContain("if: always() && !cancelled() && github.event_name == 'push' && github.ref == 'refs/heads/dev'");
    expect(j).toContain('node scripts/dev/dev-health.mjs --report');
    expect(j).toMatch(/permissions:\n      contents: read\n      actions: read\n      issues: write\n      statuses: write\n/);
    expect(job('gate')).not.toMatch(/needs: \[[^\]]*dev-health/);
  });
  it('a pull request into main still takes the full lane (classifier), so the promotion gate is unchanged', async () => {
    const lib = (await import(new URL('../../../scripts/ci/classify-changes.mjs', import.meta.url).href)) as any;
    const r = lib.classify({ branch: 'dev', title: 'IDX-1 Promote dev to main', base: 'main', sameRepo: true, nameStatus: 'M\tapps/renderer/src/App.tsx\nM\tdocs/KT.md\n', diff: '' });
    expect(r).toMatchObject({ lane: 'full', heavy: true, regression: true, light: false });
  });
});

describe('changed files against the base the PR lands on (IDX-1207)', () => {
  const sh = (cwd: string, ...a: string[]) => {
    const r = spawnSync(a[0]!, a.slice(1), { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
    if (r.status !== 0) throw new Error(`${a.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const write = (dir: string, f: string, t: string) => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), t); };
  const lib = async () => (await import(new URL('../../../scripts/ci/classify-changes.mjs', import.meta.url).href)) as any;
  const repo = () => {
    const d = mkdtempSync(join(tmpdir(), 'idx-changed-'));
    sh(d, 'git', 'init', '-q', '-b', 'dev');
    write(d, 'apps/renderer/src/a.tsx', 'a\n'); write(d, '.github/workflows/ci.yml', 'x\n'); write(d, 'scripts/ci/classify-changes.mjs', 'c\n');
    sh(d, 'git', 'add', '.'); sh(d, 'git', 'commit', '-qm', 'base');
    sh(d, 'git', 'checkout', '-qb', 'feat/IDX-1-x');
    write(d, 'apps/renderer/src/a.tsx', 'a2\n'); write(d, 'packages/protocol/changelog.d/IDX-1.json', '{}\n');
    sh(d, 'git', 'add', '.'); sh(d, 'git', 'commit', '-qm', 'IDX-1 renderer');
    sh(d, 'git', 'checkout', '-q', 'dev');
    write(d, '.github/workflows/ci.yml', 'y\n'); write(d, 'scripts/ci/classify-changes.mjs', 'c2\n');
    sh(d, 'git', 'add', '.'); sh(d, 'git', 'commit', '-qm', 'IDX-2 ci (#2)');
    return d;
  };
  const run = (d: string, env: Record<string, string> = {}) => {
    const out = join(d, '..', `${d.split('/').pop()}-files.txt`);
    const r = spawnSync('bash', [join(ROOT, 'scripts/ci/changed-files.sh'), out], { cwd: d, encoding: 'utf8', env: { ...process.env, ...env } });
    if (r.status !== 0) throw new Error(r.stderr);
    return readFileSync(out, 'utf8');
  };

  it('a branch behind dev that changed only renderer files: only its files, and the fast lane', async () => {
    const d = repo();
    // GitHub's test merge commit: first parent = dev tip, second parent = the PR head.
    sh(d, 'git', 'checkout', '-q', '--detach', 'dev'); sh(d, 'git', 'merge', '-q', '--no-ff', '-m', 'merge', 'feat/IDX-1-x');
    const files = run(d);
    expect(files).toBe('M\tapps/renderer/src/a.tsx\nA\tpackages/protocol/changelog.d/IDX-1.json\n');
    // What the old two-dot diff (dev tip against the PR head) saw: dev's own CI edits, as if the branch had changed them.
    expect(sh(d, 'git', 'diff', '--name-status', '--no-renames', 'dev', 'feat/IDX-1-x')).toContain('.github/workflows/ci.yml');
    const r = (await lib()).classify({ branch: 'feat/IDX-1-x', title: 'IDX-1 x', base: 'dev', sameRepo: true, nameStatus: files, diff: '', guardMap });
    expect(r).toMatchObject({ lane: 'light', renderer: true, packages: '@idx/renderer' });
  });

  it('when HEAD is not a merge commit it diffs against the event base sha', () => {
    const d = repo();
    sh(d, 'git', 'checkout', '-q', 'feat/IDX-1-x');
    const base = sh(d, 'git', 'rev-parse', 'HEAD~1');
    expect(run(d, { PR_BASE_SHA: base })).toBe('M\tapps/renderer/src/a.tsx\nA\tpackages/protocol/changelog.d/IDX-1.json\n');
    expect(() => run(d, { PR_BASE_SHA: '' })).toThrow();
  });

  it('every job that lists changed files uses the script with both parents fetched; no tip-to-head diff is left', () => {
    for (const name of ['changes', 'light', 'renderer-test-light']) {
      expect(job(name)).toContain('bash scripts/ci/changed-files.sh "$RUNNER_TEMP/ci-files.txt"');
      expect(job(name)).toMatch(/uses: actions\/checkout@v7\n        with:\n          fetch-depth: 2\n/);
    }
    expect(workflow).not.toContain('"$BASE" "$HEAD"');
  });
});

describe('related test groups run in parallel (IDX-1207)', () => {
  it('at most `limit` at once, results in plan order, a failing group is reported', async () => {
    let live = 0; let peak = 0;
    const fake = (_cmd: string, args: string[]) => {
      const c: any = new EventEmitter(); c.stdout = new EventEmitter(); c.stderr = new EventEmitter();
      live++; peak = Math.max(peak, live);
      setTimeout(() => { c.stdout.emit('data', `ran ${args[0]}\n`); live--; c.emit('close', args[0] === 'bad' ? 1 : 0); }, 30);
      return c;
    };
    const items = ['a', 'bad', 'c', 'd', 'e'].map((x) => ({ p: { dir: x }, cmd: 'x', args: [x], title: x }));
    const log = console.log; console.log = () => {};
    const t0 = Date.now();
    const out = await rel.runAll(items, 3, false, '/', fake).finally(() => { console.log = log; });
    expect(peak).toBe(3);
    expect(Date.now() - t0).toBeLessThan(150); // 5 groups of 30 ms, 3 at a time: two rounds, not five
    expect(out.map((r: any) => [r.dir, r.ok])).toEqual([['a', true], ['bad', false], ['c', true], ['d', true], ['e', true]]);
  });
});
