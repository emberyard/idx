import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import { runBatch, unionSuites, ownersOf, bisectVerdict, selectionFor, formatText } from './batch-affected.mjs';

const REAL = join(import.meta.dirname, '..', '..');

function git(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@t',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@t',
    },
  });
}

function initRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'idx-batch-repo-'));
  git(dir, ['init', '-b', 'dev']);
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    scripts: {
      'live:archive': 'node scripts/live/archive-check.mjs',
      'live:outside': 'node scripts/live/outside-check.mjs',
      'live:layout': 'node scripts/live/layout-check.mjs',
      'live:batch': 'node scripts/live/batch-affected.mjs',
    },
  }));
  mkdirSync(join(dir, 'apps/renderer/src/archive'), { recursive: true });
  mkdirSync(join(dir, 'apps/host/src/outside'), { recursive: true });
  writeFileSync(join(dir, 'apps/renderer/src/archive/Page.tsx'), 'export const a = 1;\n');
  writeFileSync(join(dir, 'apps/host/src/outside/read.ts'), 'export const o = 1;\n');
  git(dir, ['add', '.']);
  git(dir, ['commit', '-m', 'base']);
  const base = git(dir, ['rev-parse', 'HEAD']).trim();
  return { dir, base };
}

function branch(repo, name, file, text) {
  git(repo, ['checkout', '-b', name, 'dev']);
  writeFileSync(join(repo, file), text);
  git(repo, ['add', file]);
  git(repo, ['commit', '-m', name]);
  git(repo, ['checkout', 'dev']);
}

test('union keeps selector order', () => {
  assert.deepEqual(unionSuites([['layout', 'archive'], ['outside', 'archive']], ['archive', 'outside', 'layout']), ['archive', 'outside', 'layout']);
});

test('owners are the inputs whose diff selects the suite', () => {
  const inputs = [
    { input: 'a', included: true, suites: ['archive', 'layout'] },
    { input: 'b', included: true, suites: ['outside'] },
    { input: 'c', included: false, suites: ['archive'] },
  ];
  assert.deepEqual(ownersOf('archive', inputs), ['a']);
  assert.deepEqual(ownersOf('outside', inputs), ['b']);
});

test('bisect names the removal that passes and does not waive the failure', () => {
  const rows = bisectVerdict([
    { suite: 'archive', removed: 'a', rc: 0, status: 'pass' },
    { suite: 'archive', removed: 'b', rc: 1, status: 'fail' },
  ]);
  assert.equal(rows[0].culprit, true);
  assert.equal(rows[1].culprit, false);
  assert.match(formatText({
    base: 'dev', baseCommit: 'c', baseTree: 't', integration: null, inputs: [], excluded: [], results: [
      { suite: 'archive', status: 'fail', owners: ['a'], waived: false },
    ], bisect: rows,
  }), /waived: no/);
});

test('selectionFor is the shared select()', () => {
  const r = selectionFor(['docs/DEVELOPING.md'], REAL, { coverage: false });
  assert.deepEqual(r.suites, []);
});

test('merge, conflict left out, attribution, result hashes, bisect', async () => {
  const { dir } = initRepo();
  const archive = 'apps/renderer/src/archive/Page.tsx';
  const outside = 'apps/host/src/outside/read.ts';
  branch(dir, 'branch-a', archive, 'export const a = 2;\n');
  branch(dir, 'branch-b', outside, 'export const o = 2;\n');
  branch(dir, 'branch-c', archive, 'export const a = 3;\n');
  const calls = [];
  const out = join(dir, 'result.json');
  const result = await runBatch({
    root: dir,
    base: 'dev',
    inputs: ['branch-a', 'branch-b', 'branch-c'],
    bisect: true,
    out,
    fetch: false,
    coverage: false,
    stamp: 'test',
    build: async () => 0,
    runSuite: async (name, cwd) => {
      calls.push(name);
      if (name !== 'archive') return 0;
      const text = readFileSync(join(cwd, archive), 'utf8');
      return text.includes('a = 2') ? 1 : 0;
    },
  });
  try {
    assert.deepEqual(result.excluded.map((r) => r.input), ['branch-c']);
    assert.match(result.excluded[0].reason, /conflict/);
    assert.ok(result.suites.includes('archive'));
    assert.ok(result.suites.includes('outside'));
    assert.ok(result.suites.includes('layout'));
    const archiveRow = result.results.find((r) => r.suite === 'archive');
    assert.equal(archiveRow.status, 'fail');
    assert.deepEqual(archiveRow.owners, ['branch-a']);
    assert.equal(archiveRow.waived, false);
    const outsideRow = result.results.find((r) => r.suite === 'outside');
    assert.equal(outsideRow.status, 'pass');
    assert.deepEqual(outsideRow.owners, ['branch-b']);
    assert.equal(calls.filter((n) => n === 'archive').length >= 1, true);
    assert.deepEqual(result.bisect.map((r) => r.removed), ['branch-a']);
    const culprit = result.bisect[0];
    assert.equal(culprit.culprit, true);
    assert.equal(culprit.rc, 0);
    assert.equal(result.integration.commit.length, 40);
    assert.equal(result.integration.tree.length, 40);
    const a = result.inputs.find((r) => r.input === 'branch-a');
    assert.equal(a.commit, git(dir, ['rev-parse', 'branch-a']).trim());
    assert.equal(a.tree, git(dir, ['rev-parse', 'branch-a^{tree}']).trim());
    const saved = JSON.parse(readFileSync(out, 'utf8'));
    assert.equal(saved.integration.commit, result.integration.commit);
    assert.match(readFileSync(out.replace(/\.json$/, '.txt'), 'utf8'), /FAIL archive owners: branch-a/);
    const trees = git(dir, ['worktree', 'list']);
    assert.equal(trees.includes('idx-batch-live'), false);
    assert.equal(trees.includes('idx-batch-bisect'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
