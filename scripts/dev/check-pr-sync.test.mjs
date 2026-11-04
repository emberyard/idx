import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { syncBase } from './check-pr-sync.mjs';

const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', env }).trim();

/** A bare "origin" with main, a clone `work` on feat/IDX-1-x with one commit of its own, and a second clone `other` used to move main. */
function fixture() {
  const base = mkdtempSync(join(tmpdir(), 'check-pr-sync-'));
  const origin = join(base, 'origin.git');
  execFileSync('git', ['init', '--bare', '-b', 'main', origin], { env });
  const other = join(base, 'other');
  execFileSync('git', ['clone', origin, other], { env, stdio: 'ignore' });
  writeFileSync(join(other, 'a.txt'), 'one\n');
  git(other, 'add', '.'); git(other, 'commit', '-m', 'IDX-0: first'); git(other, 'push', 'origin', 'HEAD:main');
  const work = join(base, 'work');
  execFileSync('git', ['clone', origin, work], { env, stdio: 'ignore' });
  git(work, 'checkout', '-b', 'feat/IDX-1-x');
  writeFileSync(join(work, 'mine.txt'), 'mine\n');
  git(work, 'add', '.'); git(work, 'commit', '-m', 'IDX-1: mine');
  const moveMain = (file, text) => { writeFileSync(join(other, file), text); git(other, 'add', '.'); git(other, 'commit', '-m', 'IDX-0: move'); git(other, 'push', 'origin', 'HEAD:main'); };
  return { base, work, moveMain, done: () => rmSync(base, { recursive: true, force: true }) };
}

test('up to date: nothing to do', () => {
  const f = fixture();
  try {
    const r = syncBase(f.work);
    assert.equal(r.status, 'current'); assert.ok(r.ok); assert.equal(r.behind, 0);
  } finally { f.done(); }
});

test('behind with a clean tree and an unpushed branch: rebased automatically, own commit kept', () => {
  const f = fixture();
  try {
    f.moveMain('b.txt', 'newer main\n');
    const r = syncBase(f.work);
    assert.equal(r.status, 'rebased'); assert.ok(r.ok); assert.equal(r.behind, 1);
    assert.equal(readFileSync(join(f.work, 'b.txt'), 'utf8'), 'newer main\n');
    assert.equal(readFileSync(join(f.work, 'mine.txt'), 'utf8'), 'mine\n');
    assert.equal(git(f.work, 'rev-list', '--count', 'HEAD..origin/main'), '0');
    assert.equal(git(f.work, 'log', '-1', '--format=%s'), 'IDX-1: mine');
  } finally { f.done(); }
});

test('behind with uncommitted changes: stops, says so, touches nothing', () => {
  const f = fixture();
  try {
    f.moveMain('b.txt', 'newer main\n');
    writeFileSync(join(f.work, 'mine.txt'), 'edited, not committed\n');
    const head = git(f.work, 'rev-parse', 'HEAD');
    const r = syncBase(f.work);
    assert.equal(r.status, 'dirty'); assert.ok(!r.ok);
    assert.match(r.message, /uncommitted changes/); assert.match(r.message, /git rebase origin\/main/);
    assert.equal(git(f.work, 'rev-parse', 'HEAD'), head);
    assert.equal(readFileSync(join(f.work, 'mine.txt'), 'utf8'), 'edited, not committed\n');
  } finally { f.done(); }
});

test('behind and already pushed: stops with the merge line, never rewrites history', () => {
  const f = fixture();
  try {
    git(f.work, 'push', 'origin', 'feat/IDX-1-x');
    f.moveMain('b.txt', 'newer main\n');
    const head = git(f.work, 'rev-parse', 'HEAD');
    const r = syncBase(f.work);
    assert.equal(r.status, 'pushed'); assert.ok(!r.ok);
    assert.match(r.message, /git merge origin\/main/);
    assert.equal(git(f.work, 'rev-parse', 'HEAD'), head);
  } finally { f.done(); }
});

test('behind with a conflict: rebase aborted, branch and files exactly as before', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.work, 'a.txt'), 'mine changes a\n');
    git(f.work, 'commit', '-am', 'IDX-1: touch a');
    f.moveMain('a.txt', 'main changes a\n');
    const head = git(f.work, 'rev-parse', 'HEAD');
    const r = syncBase(f.work);
    assert.equal(r.status, 'conflict'); assert.ok(!r.ok);
    assert.match(r.message, /aborted/); assert.match(r.message, /git rebase origin\/main/);
    assert.equal(git(f.work, 'rev-parse', 'HEAD'), head);
    assert.equal(git(f.work, 'status', '--porcelain'), '');
    assert.equal(readFileSync(join(f.work, 'a.txt'), 'utf8'), 'mine changes a\n');
  } finally { f.done(); }
});

test('on main or without a remote: skipped, or a clear stop', () => {
  const f = fixture();
  try {
    git(f.work, 'checkout', 'main');
    assert.equal(syncBase(f.work).status, 'skipped');
    git(f.work, 'checkout', 'feat/IDX-1-x');
    git(f.work, 'remote', 'remove', 'origin');
    const r = syncBase(f.work);
    assert.ok(!r.ok); assert.match(r.message, /git fetch origin main/);
  } finally { f.done(); }
});

test('fetch failure but a local origin/main exists: warns, still judges, does not block', () => {
  const f = fixture();
  try {
    git(f.work, 'remote', 'set-url', 'origin', join(f.base, 'does-not-exist.git'));
    const r = syncBase(f.work);
    assert.ok(r.ok); assert.equal(r.status, 'fetch-failed'); assert.match(r.message, /could not fetch/);
  } finally { f.done(); }
});
