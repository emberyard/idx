import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { normalizeBase, resolveBase, syncBase } from './check-pr-sync.mjs';

const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', env }).trim();

/** A bare "origin" with dev (and main behind it), a clone `work` on feat/IDX-1-x with one commit of its own, and a second clone `other` used to move main. */
function fixture() {
  const base = mkdtempSync(join(tmpdir(), 'check-pr-sync-'));
  const origin = join(base, 'origin.git');
  execFileSync('git', ['init', '--bare', '-b', 'dev', origin], { env });
  const other = join(base, 'other');
  execFileSync('git', ['clone', origin, other], { env, stdio: 'ignore' });
  writeFileSync(join(other, 'a.txt'), 'one\n');
  git(other, 'add', '.'); git(other, 'commit', '-m', 'IDX-0: first'); git(other, 'push', 'origin', 'HEAD:main'); git(other, 'push', 'origin', 'HEAD:dev');
  const work = join(base, 'work');
  execFileSync('git', ['clone', origin, work], { env, stdio: 'ignore' });
  git(work, 'checkout', '-b', 'feat/IDX-1-x');
  writeFileSync(join(work, 'mine.txt'), 'mine\n');
  git(work, 'add', '.'); git(work, 'commit', '-m', 'IDX-1: mine');
  const moveBase = (file, text) => { writeFileSync(join(other, file), text); git(other, 'add', '.'); git(other, 'commit', '-m', 'IDX-0: move'); git(other, 'push', 'origin', 'HEAD:dev'); };
  return { base, work, moveBase, done: () => rmSync(base, { recursive: true, force: true }) };
}

test('up to date: nothing to do', () => {
  const f = fixture();
  try {
    const r = syncBase(f.work);
    assert.equal(r.status, 'current'); assert.ok(r.ok); assert.equal(r.behind, 0);
  } finally { f.done(); }
});

test('behind, no --rebase: stops with the merge line, never rebases, nothing touched', () => {
  const f = fixture();
  try {
    f.moveBase('b.txt', 'newer dev\n');
    const head = git(f.work, 'rev-parse', 'HEAD');
    const r = syncBase(f.work);
    assert.equal(r.status, 'behind'); assert.ok(!r.ok); assert.equal(r.behind, 1);
    assert.match(r.message, /git -C \S+ merge origin\/dev/);
    assert.doesNotMatch(r.message, /git rebase/);
    assert.equal(git(f.work, 'rev-parse', 'HEAD'), head);
    assert.equal(git(f.work, 'status', '--porcelain'), '');
    assert.equal(git(f.work, 'rev-list', '--count', 'HEAD..origin/dev'), '1'); // still behind: the tool did not move the branch
  } finally { f.done(); }
});

test('behind with --rebase, clean tree, unpushed branch: rebased, own commit kept', () => {
  const f = fixture();
  try {
    f.moveBase('b.txt', 'newer dev\n');
    const r = syncBase(f.work, { rebase: true });
    assert.equal(r.status, 'rebased'); assert.ok(r.ok); assert.equal(r.behind, 1);
    assert.equal(readFileSync(join(f.work, 'b.txt'), 'utf8'), 'newer dev\n');
    assert.equal(readFileSync(join(f.work, 'mine.txt'), 'utf8'), 'mine\n');
    assert.equal(git(f.work, 'rev-list', '--count', 'HEAD..origin/dev'), '0');
    assert.equal(git(f.work, 'log', '-1', '--format=%s'), 'IDX-1: mine');
  } finally { f.done(); }
});

test('fetches only the chosen base, no other branch', () => {
  const f = fixture();
  try {
    f.moveBase('b.txt', 'newer dev\n');
    git(f.work, 'update-ref', '-d', 'refs/remotes/origin/main');
    syncBase(f.work, { base: 'dev' });
    assert.equal(git(f.work, 'rev-list', '--count', 'HEAD..origin/dev'), '1'); // dev was fetched
    assert.throws(() => git(f.work, 'rev-parse', '--verify', '--quiet', 'origin/main')); // main was not
  } finally { f.done(); }
});

test('--rebase with uncommitted changes: stops, says so, touches nothing', () => {
  const f = fixture();
  try {
    f.moveBase('b.txt', 'newer dev\n');
    writeFileSync(join(f.work, 'mine.txt'), 'edited, not committed\n');
    const head = git(f.work, 'rev-parse', 'HEAD');
    const r = syncBase(f.work, { rebase: true });
    assert.equal(r.status, 'dirty'); assert.ok(!r.ok);
    assert.match(r.message, /uncommitted changes/); assert.match(r.message, /merge origin\/dev/);
    assert.equal(git(f.work, 'rev-parse', 'HEAD'), head);
    assert.equal(readFileSync(join(f.work, 'mine.txt'), 'utf8'), 'edited, not committed\n');
  } finally { f.done(); }
});

test('behind and already pushed: stops with the merge line, never rewrites history', () => {
  const f = fixture();
  try {
    git(f.work, 'push', 'origin', 'feat/IDX-1-x');
    f.moveBase('b.txt', 'newer main\n');
    const head = git(f.work, 'rev-parse', 'HEAD');
    const r = syncBase(f.work, { rebase: true });
    assert.equal(r.status, 'pushed'); assert.ok(!r.ok);
    assert.match(r.message, /merge origin\/dev/);
    assert.equal(git(f.work, 'rev-parse', 'HEAD'), head);
  } finally { f.done(); }
});

test('behind with a conflict: rebase aborted, branch and files exactly as before', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.work, 'a.txt'), 'mine changes a\n');
    git(f.work, 'commit', '-am', 'IDX-1: touch a');
    f.moveBase('a.txt', 'main changes a\n');
    const head = git(f.work, 'rev-parse', 'HEAD');
    const r = syncBase(f.work, { rebase: true });
    assert.equal(r.status, 'conflict'); assert.ok(!r.ok);
    assert.match(r.message, /aborted/); assert.match(r.message, /merge origin\/dev/);
    assert.equal(git(f.work, 'rev-parse', 'HEAD'), head);
    assert.equal(git(f.work, 'status', '--porcelain'), '');
    assert.equal(readFileSync(join(f.work, 'a.txt'), 'utf8'), 'mine changes a\n');
  } finally { f.done(); }
});

test('on main or without a remote: skipped, or a clear stop', () => {
  const f = fixture();
  try {
    git(f.work, 'checkout', 'dev');
    assert.equal(syncBase(f.work).status, 'skipped');
    git(f.work, 'checkout', 'feat/IDX-1-x');
    git(f.work, 'remote', 'remove', 'origin');
    const r = syncBase(f.work);
    assert.ok(!r.ok); assert.match(r.message, /git -C .* fetch origin dev/);
  } finally { f.done(); }
});

test('fetch failure but a local origin/dev exists: warns, still judges, does not block', () => {
  const f = fixture();
  try {
    git(f.work, 'remote', 'set-url', 'origin', join(f.base, 'does-not-exist.git'));
    const r = syncBase(f.work);
    assert.ok(r.ok); assert.equal(r.status, 'fetch-failed'); assert.match(r.message, /could not fetch/);
  } finally { f.done(); }
});

test('normalizeBase accepts dev, origin/dev and refs/remotes/origin/dev', () => {
  for (const x of ['dev', 'origin/dev', 'refs/remotes/origin/dev', ' dev ']) assert.equal(normalizeBase(x), 'dev');
  assert.equal(normalizeBase(''), '');
  assert.equal(normalizeBase(undefined), '');
});

const noPr = () => null;

test('base order 1: --base beats env, PR and history', () => {
  const f = fixture();
  try {
    const r = resolveBase(f.work, { baseArg: 'origin/main', env: { CHECK_PR_BASE: 'dev' }, pullRequest: () => ({ base: 'dev', number: 1 }) });
    assert.equal(r.base, 'main'); assert.equal(r.source, 'arg'); assert.match(r.reason, /--base/);
  } finally { f.done(); }
});

test('base order 2: CHECK_PR_BASE beats the PR and history', () => {
  const f = fixture();
  try {
    const r = resolveBase(f.work, { env: { CHECK_PR_BASE: 'main' }, pullRequest: () => ({ base: 'dev', number: 1 }) });
    assert.equal(r.base, 'main'); assert.equal(r.source, 'env'); assert.match(r.reason, /CHECK_PR_BASE/);
  } finally { f.done(); }
});

test('base order 3: the open PR base beats history, and its number is named', () => {
  const f = fixture();
  try {
    const r = resolveBase(f.work, { env: {}, pullRequest: () => ({ base: 'main', title: 'IDX-1 x', number: 77 }) });
    assert.equal(r.base, 'main'); assert.equal(r.source, 'pr'); assert.match(r.reason, /#77/); assert.equal(r.pr.title, 'IDX-1 x');
  } finally { f.done(); }
});

test('base order 4: no PR (or gh missing): the nearest of origin/dev and origin/main', () => {
  const f = fixture();
  try {
    f.moveBase('b.txt', 'dev moved on\n'); // dev is now ahead of main
    git(f.work, 'fetch', 'origin');
    // a branch cut from dev: dev is nearer
    git(f.work, 'checkout', '-q', '-b', 'feat/IDX-2-from-dev', 'origin/dev');
    writeFileSync(join(f.work, 'c.txt'), 'c\n'); git(f.work, 'add', '.'); git(f.work, 'commit', '-m', 'IDX-2: c');
    let r = resolveBase(f.work, { env: {}, pullRequest: noPr });
    assert.equal(r.base, 'dev'); assert.equal(r.source, 'nearest'); assert.match(r.reason, /1 commit\(s\) ahead/);
    // a branch cut from main while dev moved on: main is nearer
    git(f.work, 'checkout', '-q', '-b', 'feat/IDX-3-from-main', 'origin/main');
    writeFileSync(join(f.work, 'd.txt'), 'd\n'); git(f.work, 'add', '.'); git(f.work, 'commit', '-m', 'IDX-3: d');
    r = resolveBase(f.work, { env: {}, pullRequest: noPr });
    assert.equal(r.base, 'main'); assert.equal(r.source, 'nearest');
  } finally { f.done(); }
});

test('base order 4: a gh that throws or has no PR never fails the tool', () => {
  const f = fixture();
  try {
    const r = resolveBase(f.work, { env: {}, pullRequest: () => null });
    assert.equal(r.source, 'nearest'); assert.equal(r.base, 'dev'); // dev and main are level here: a tie goes to dev
  } finally { f.done(); }
});

test('base order 5: nothing to compare with: the default is dev', () => {
  const f = fixture();
  try {
    git(f.work, 'remote', 'remove', 'origin');
    const r = resolveBase(f.work, { env: {}, pullRequest: noPr });
    assert.equal(r.base, 'dev'); assert.equal(r.source, 'default');
  } finally { f.done(); }
});
