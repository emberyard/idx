// IDX-1207: the dev fast lane. Merging into dev waits for fast checks only (scripts/ci/related-tests.mjs, scripts/ci/fragment-check.mjs);
// the full suites run after the merge (ci.yml on push to dev) and `dev-health` reports them (scripts/dev/dev-health.mjs).
// The fast lane must still fail on a broken related test, a scanner, a missing fragment; main keeps the full gate.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('../../../', import.meta.url).pathname;
const rel = (await import(new URL('../../../scripts/ci/related-tests.mjs', import.meta.url).href)) as any;
const frag = (await import(new URL('../../../scripts/ci/fragment-check.mjs', import.meta.url).href)) as any;
const health = (await import(new URL('../../../scripts/dev/dev-health-lib.mjs', import.meta.url).href)) as any;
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
