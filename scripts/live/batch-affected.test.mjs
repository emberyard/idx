import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import { runBatch, unionSuites, ownersOf, bisectVerdict, selectionFor, formatText, orderBatchSuites, previousFailed, rerunLabel, rerunDestination, parseArgs } from './batch-affected.mjs';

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
    liveBase: join(dir, 'live-state'),
    load: async () => 0,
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

test('order is previous failures, then each input\'s suites, then the rest', () => {
  assert.deepEqual(previousFailed({
    inputs: [{ input: 'b' }, { input: 'a' }],
    results: [{ suite: 'outside', status: 'fail' }, { suite: 'archive', status: 'pass' }],
  }, ['a', 'b']), ['outside']);
  assert.deepEqual(previousFailed({ inputs: [{ input: 'other' }], results: [{ suite: 'outside', status: 'fail' }] }, ['a']), []);
  assert.deepEqual(orderBatchSuites(['archive', 'outside', 'layout'], { failed: ['outside'], owned: ['archive'] }), ['outside', 'archive', 'layout']);
  assert.equal(rerunLabel(0, 0), 'pass/pass');
  assert.equal(rerunLabel(0, 1), 'pass/fail');
  assert.equal(rerunLabel(1, 1), 'fail/fail');
  assert.equal(rerunDestination('/tmp/result.json', '/tmp/result.json'), '/tmp/result.rerun.json');
  assert.equal(parseArgs(['--serial', '--also-base', '12']).serial, true);
  assert.equal(parseArgs(['--rerun-failed', 'old.json']).rerunFailed, 'old.json');
});

function quiet(dir, extra) {
  return { liveBase: join(dir, 'live-state'), load: async () => 0, log() {}, ...extra };
}

test('previous failures run first and a line is printed per suite', async () => {
  const { dir } = initRepo();
  const archive = 'apps/renderer/src/archive/Page.tsx';
  const outside = 'apps/host/src/outside/read.ts';
  branch(dir, 'branch-a', archive, 'export const a = 2;\n');
  branch(dir, 'branch-b', outside, 'export const o = 2;\n');
  const out = join(dir, 'result.json');
  writeFileSync(out, JSON.stringify({
    inputs: [{ input: 'branch-a' }, { input: 'branch-b' }],
    results: [{ suite: 'outside', status: 'fail' }, { suite: 'archive', status: 'pass' }],
  }));
  const calls = [];
  const lines = [];
  let active = 0;
  let max = 0;
  try {
    await runBatch({
      ...quiet(dir),
      root: dir, base: 'dev', inputs: ['branch-a', 'branch-b'], out, fetch: false, coverage: false, stamp: 'ord',
      slots: 2,
      log: (line) => lines.push(line),
      build: async () => 0,
      runSuite: async (name) => {
        active += 1; max = Math.max(max, active);
        await new Promise((r) => setTimeout(r, 40));
        active -= 1;
        calls.push(name);
        return name === 'archive' ? 1 : 0;
      },
    });
    assert.equal(calls[0], 'outside');
    assert.ok(max >= 2);
    assert.ok(lines.some((l) => /\[live:batch\] \d+\/\d+ done; failed: /.test(l)));
    const serial = [];
    let serialMax = 0;
    let serialActive = 0;
    await runBatch({
      ...quiet(dir),
      root: dir, base: 'dev', inputs: ['branch-a', 'branch-b'], fetch: false, coverage: false, stamp: 'ser', serial: true,
      build: async () => 0,
      runSuite: async (name) => {
        serialActive += 1; serialMax = Math.max(serialMax, serialActive);
        await new Promise((r) => setTimeout(r, 20));
        serialActive -= 1;
        serial.push(name);
        return 0;
      },
    });
    assert.equal(serialMax, 1);
    assert.ok(serial.length >= 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rerun-failed runs each failure alone twice and does not edit the old file', async () => {
  const { dir } = initRepo();
  const archive = 'apps/renderer/src/archive/Page.tsx';
  branch(dir, 'branch-a', archive, 'export const a = 2;\n');
  const out = join(dir, 'result.json');
  const first = await runBatch({
    ...quiet(dir),
    root: dir, base: 'dev', inputs: ['branch-a'], out, fetch: false, coverage: false, stamp: 'first',
    build: async () => 0,
    runSuite: async (name) => (name === 'archive' ? 1 : 0),
  });
  assert.equal(first.results.find((r) => r.suite === 'archive').status, 'fail');
  const before = readFileSync(out);
  git(dir, ['checkout', 'branch-a']);
  writeFileSync(join(dir, archive), 'export const a = 9;\n');
  git(dir, ['add', archive]);
  git(dir, ['commit', '-m', 'again']);
  git(dir, ['checkout', 'dev']);
  const head = git(dir, ['rev-parse', 'branch-a']).trim();
  const pattern = [];
  let active = 0;
  let max = 0;
  const flips = { archive: 0 };
  try {
    const again = await runBatch({
      ...quiet(dir),
      root: dir, base: 'dev', rerunFailed: out, fetch: false, coverage: false, stamp: 'rerun',
      build: async () => 0,
      runSuite: async (name) => {
        active += 1; max = Math.max(max, active);
        await new Promise((r) => setTimeout(r, 30));
        active -= 1;
        pattern.push(name);
        if (name !== 'archive') return 0;
        flips.archive += 1;
        return flips.archive === 1 ? 0 : 1;
      },
    });
    assert.equal(readFileSync(out).equals(before), true);
    assert.notEqual(again.wrote.json, out);
    const row = again.results.find((r) => r.suite === 'archive');
    assert.equal(row.label, 'pass/fail');
    assert.equal(row.status, 'fail');
    assert.deepEqual(row.attempts, [0, 1]);
    assert.equal(max, 1);
    assert.deepEqual(pattern.filter((n) => n === 'archive'), ['archive', 'archive']);
    assert.ok(!pattern.some((n, i) => n === 'archive' && pattern[i + 1] && pattern[i + 1] !== 'archive' && pattern.indexOf('archive') === i));
    const seen = again.inputs.find((r) => r.input === 'branch-a');
    assert.equal(seen.commit, head);
    const saved = JSON.parse(readFileSync(again.wrote.json, 'utf8'));
    assert.equal(saved.results.find((r) => r.suite === 'archive').status, 'fail');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('also-base records a failure that already fails on the base, and an unregistered script is skipped', async () => {
  const { dir } = initRepo();
  const archive = 'apps/renderer/src/archive/Page.tsx';
  const outside = 'apps/host/src/outside/read.ts';
  branch(dir, 'branch-a', archive, 'export const a = 2;\n');
  git(dir, ['checkout', '-b', 'branch-stale', 'dev']);
  const pkgPath = join(dir, 'package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  pkg.scripts['live:stale'] = 'node scripts/live/stale.mjs';
  pkg.scripts['live:batch'] = 'node scripts/live/batch-affected.mjs';
  writeFileSync(pkgPath, JSON.stringify(pkg));
  writeFileSync(join(dir, outside), 'export const o = 2;\n');
  git(dir, ['add', '.']);
  git(dir, ['commit', '-m', 'stale']);
  git(dir, ['checkout', 'dev']);
  const lines = [];
  const calls = [];
  try {
    const result = await runBatch({
      ...quiet(dir, { log: (line) => lines.push(line) }),
      root: dir, base: 'dev', inputs: ['branch-a', 'branch-stale'], alsoBase: true,
      fetch: false, coverage: false, stamp: 'base',
      build: async () => 0,
      runSuite: async (name, cwd) => {
        calls.push([name, readFileSync(join(cwd, archive), 'utf8')]);
        if (name === 'stale' || name === 'batch') return 1;
        if (name === 'outside') return 1;
        return readFileSync(join(cwd, archive), 'utf8').includes('a = 2') ? 1 : 0;
      },
    });
    assert.ok(lines.some((l) => l === 'unregistered live:stale'));
    assert.equal(calls.some(([n]) => n === 'stale' || n === 'batch'), false);
    const archiveRow = result.results.find((r) => r.suite === 'archive');
    assert.equal(archiveRow.status, 'fail');
    assert.equal(archiveRow.onBase, 'pass');
    const outsideRow = result.results.find((r) => r.suite === 'outside');
    assert.equal(outsideRow.status, 'fail');
    assert.equal(outsideRow.onBase, 'fail');
    assert.match(formatText(result), /on base: pass/);
    assert.match(formatText(result), /on base: fail/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
