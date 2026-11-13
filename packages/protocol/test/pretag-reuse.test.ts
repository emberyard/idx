// IDX-1195: pre-tag result reuse (match, mismatch, partial, stale) and the fetch the release script runs before that check.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const reuse = (await import(new URL('../../../scripts/release/pretag-reuse.mjs', import.meta.url).href)) as any;

const COMMIT = 'a'.repeat(40);
const TREE = 'b'.repeat(40);
const OTHER = 'c'.repeat(40);
const AT = '2026-11-13T18:00:00.000Z';

function record(over: Record<string, unknown> = {}) {
  return {
    version: 1,
    commit: COMMIT,
    tree: TREE,
    at: AT,
    suites: [
      { name: 'dock', result: 'pass', seconds: 40 },
      { name: 'phone', result: 'pass', seconds: 90 },
    ],
    ...over,
  };
}

describe('pretag reuse', () => {
  const plan = (rec: unknown, over: Record<string, unknown> = {}) => reuse.reusePlan({
    record: rec, commit: COMMIT, tree: TREE, tag: COMMIT, suites: 'dock,phone,layout', ...over,
  });

  it('matches: every recorded pass on the same commit, tree and tag is reused, and the log names the run', () => {
    const p = plan(record({ suites: [
      { name: 'dock', result: 'pass', seconds: 40 },
      { name: 'phone', result: 'pass', seconds: 90 },
      { name: 'layout', result: 'pass', seconds: 12 },
    ] }));
    expect(p.kind).toBe('match');
    expect(p.reuse).toEqual(['dock', 'phone', 'layout']);
    expect(p.run).toEqual([]);
    expect(p.line).toContain('reused live:dock, live:phone, live:layout');
    expect(p.line).toContain(`from pretag run ${AT}`);
    expect(p.line).toContain(COMMIT.slice(0, 8));
    expect(p.line).toContain(TREE.slice(0, 8));
  });

  it('mismatches: a different commit, tree or tag runs every suite', () => {
    for (const over of [{ commit: OTHER }, { tree: OTHER }, { tag: OTHER }, { tag: '' }]) {
      const p = plan(record(), over);
      expect(p.kind).toBe('mismatch');
      expect(p.reuse).toEqual([]);
      expect(p.run).toEqual(['dock', 'phone', 'layout']);
      expect(p.line).toBe('');
    }
  });

  it('partial: only suites recorded as passed are reused', () => {
    const p = plan(record({ suites: [
      { name: 'dock', result: 'pass', seconds: 40 },
      { name: 'phone', result: 'fail', seconds: 3 },
    ] }));
    expect(p.kind).toBe('partial');
    expect(p.reuse).toEqual(['dock']);
    expect(p.run).toEqual(['phone', 'layout']);
    expect(p.line).toBe(`reused live:dock from pretag run ${AT} on ${COMMIT.slice(0, 8)} (tree ${TREE.slice(0, 8)})`);
  });

  it('stale: a missing, old-shaped or unreadable record runs every suite', () => {
    const cases = [
      null,
      { version: 0, commit: COMMIT, tree: TREE, at: AT, suites: [] },
      { version: 1, commit: 'abc', tree: TREE, at: AT, suites: [] },
      { version: 1, commit: COMMIT, tree: TREE, at: 'yesterday', suites: [] },
      { version: 1, commit: COMMIT, tree: TREE, at: AT, suites: 'dock' },
      { version: 1, commit: COMMIT, tree: TREE, at: AT, suites: [{ name: 'dock', result: 'skipped', seconds: 1 }] },
    ];
    for (const rec of cases) {
      const p = plan(rec);
      expect(p.kind).toBe('stale');
      expect(p.reuse).toEqual([]);
      expect(p.run).toEqual(['dock', 'phone', 'layout']);
    }
  });

  it('parses per-suite lines and records an unmentioned suite as absent', () => {
    const output = '  ok   live:dock  40s\n  FAIL live:phone  3s\n  ok   live:dock  41s\n';
    expect(reuse.parseSuiteResults(output)).toEqual([
      { name: 'dock', result: 'pass', seconds: 41 },
      { name: 'phone', result: 'fail', seconds: 3 },
    ]);
    const built = reuse.buildRecord({ commit: COMMIT, tree: TREE, listed: ['dock', 'phone', 'layout'], output, at: AT });
    expect(built.suites).toEqual([
      { name: 'dock', result: 'pass', seconds: 41 },
      { name: 'phone', result: 'fail', seconds: 3 },
      { name: 'layout', result: 'absent', seconds: null },
    ]);
    const hyphen = '  ok   live:context-changes  12s\n  FAIL live:context-review  4s\n';
    expect(reuse.parseSuiteResults(hyphen)).toEqual([
      { name: 'context-changes', result: 'pass', seconds: 12 },
      { name: 'context-review', result: 'fail', seconds: 4 },
    ]);
    const recorded = reuse.buildRecord({ commit: COMMIT, tree: TREE, listed: ['context-changes'], output: hyphen, at: AT });
    expect(reuse.staleReason(recorded)).toBe('');
    expect(reuse.reusePlan({ record: recorded, commit: COMMIT, tree: TREE, tag: COMMIT, suites: 'context-changes' }).reuse).toEqual(['context-changes']);
  });

  it('the plan command reads the file the regression reads', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-pretag-'));
    const file = join(dir, 'result.json');
    try {
      reuse.writeRecord(file, record());
      const r = spawnSync('node', [
        'scripts/release/pretag-reuse.mjs', 'plan',
        '--commit', COMMIT, '--tree', TREE, '--tag', COMMIT, '--suites', 'dock,phone', '--file', file,
      ], { cwd: new URL('../../..', import.meta.url).pathname, encoding: 'utf8' });
      expect(r.status).toBe(0);
      expect(r.stdout).toContain('REUSE=dock,phone');
      expect(r.stdout).toContain('RUN=');
      expect(r.stdout).toContain('KIND=match');
      expect(r.stdout).toContain(`LINE=reused live:dock, live:phone from pretag run ${AT}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('release.mjs fetches the merge commit before the pre-tag check', () => {
  it('asks git to fetch origin with tags, then proves the commit is local', () => {
    const sha = 'd'.repeat(40);
    expect(reuse.pretagFetchCommands(sha)).toEqual([
      ['fetch', 'origin', '--tags'],
      ['cat-file', '-e', `${sha}^{commit}`],
    ]);
  });

  it('step 7c fetches and verifies before it starts pretag-check', () => {
    const src = readFileSync(new URL('../../../scripts/release/release.mjs', import.meta.url), 'utf8');
    const step = src.slice(src.indexOf("step('7c'"), src.indexOf('step(8,'));
    const fetchAt = step.indexOf("git('fetch', 'origin', '--tags')");
    const verifyAt = step.indexOf("git('cat-file', '-e'");
    const runAt = step.indexOf("spawnSync('node', ['scripts/release/pretag-check.mjs'");
    expect(fetchAt).toBeGreaterThan(0);
    expect(verifyAt).toBeGreaterThan(fetchAt);
    expect(runAt).toBeGreaterThan(verifyAt);
  });
});
