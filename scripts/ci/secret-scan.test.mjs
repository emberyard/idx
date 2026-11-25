// IDX-1416: the secret scan step (scripts/ci/secret-scan.mjs) on a throwaway repo: a planted fake key fails with file, line and rule but
// never the value; the allowlisted fixtures pass, and the allowlist is narrow (a new key in an allowlisted file still fails); no gitleaks skips.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { findGitleaks, findingLines, main, scanPlan } from './secret-scan.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const HAS = !!findGitleaks();
// Built at run time so this file's own source never holds a whole key shape. Made up; not a real token.
const FAKE = ['ghp', '_', 'x7Kq9Lm2Pz4Rt8Vw1Ny5Bc3Df6Gh0Jk2Ls4Mn'].join('');
const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function repo() {
  const d = mkdtempSync(join(tmpdir(), 'idx-secret-scan-test-'));
  dirs.push(d);
  const git = (...a) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8' });
  git('init', '-q', '-b', 'dev');
  cpSync(join(ROOT, '.gitleaks.toml'), join(d, '.gitleaks.toml'));
  writeFileSync(join(d, 'README.md'), 'base\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  git('checkout', '-q', '-b', 'feat');
  const commit = (path, text) => { mkdirSync(dirname(join(d, path)), { recursive: true }); writeFileSync(join(d, path), text); git('add', '-A'); git('commit', '-q', '-m', `add ${path}`); };
  return { d, commit };
}
const scan = (d, extra = [], env = process.env) => { const out = []; const rc = main(['--repo', d, '--base', 'dev', ...extra], env, (l) => out.push(l)); return { rc, out: out.join('\n') }; };

/** Every path the allowlist names, read back from .gitleaks.toml. */
function allowlistedPaths() {
  return [...readFileSync(join(ROOT, '.gitleaks.toml'), 'utf8').matchAll(/'''\^([^']+)\$'''/g)].map((m) => m[1].replace(/\\\./g, '.')).filter((p) => p.includes('/'));
}

describe('secret scan (gitleaks) step', { skip: HAS ? false : 'gitleaks is not installed here' }, () => {
  it('a planted fake key in a branch commit fails, naming the file, line and rule but never the value', () => {
    const { d, commit } = repo();
    commit('src/settings.ts', `export const a = 1;\nexport const token = '${FAKE}';\n`);
    const r = scan(d);
    assert.equal(r.rc, 1, r.out);
    assert.match(r.out, /secret scan: src\/settings\.ts:2 {2}rule github-pat {2}commit [0-9a-f]{9}/);
    assert.ok(!r.out.includes(FAKE) && !r.out.includes(FAKE.slice(4, 20)), 'the value never appears');
  });

  it('a key only in the work tree fails with --worktree (check:pr), and the commit-only scan does not see it', () => {
    const { d } = repo();
    writeFileSync(join(d, 'new.ts'), `const k = '${FAKE}';\n`);
    assert.equal(scan(d).rc, 0);
    const r = scan(d, ['--worktree']);
    assert.equal(r.rc, 1, r.out);
    assert.match(r.out, /secret scan: new\.ts:1 {2}rule github-pat {2}\(not committed yet\)/);
    assert.ok(!r.out.includes(FAKE));
  });

  it('the allowlisted fixtures pass, and a new key in an allowlisted file still fails', () => {
    const { d, commit } = repo();
    // A few entries name files that exist only in the history (deleted since); the daily full-history scan needs them, so copy what exists.
    const paths = allowlistedPaths().filter((p) => existsSync(join(ROOT, p)));
    assert.ok(paths.length >= 15, `found ${paths.length} allowlisted files`);
    for (const p of paths) commit(p, readFileSync(join(ROOT, p), 'utf8'));
    const clean = scan(d);
    assert.equal(clean.rc, 0, clean.out);
    commit('packages/protocol/test/observability.test.ts', `${readFileSync(join(ROOT, 'packages/protocol/test/observability.test.ts'), 'utf8')}\nconst leaked = '${FAKE}';\n`);
    const r = scan(d);
    assert.equal(r.rc, 1, r.out);
    assert.match(r.out, /observability\.test\.ts:\d+ {2}rule github-pat/);
  });

  it('run as a command through a symlinked path (as /tmp is on macOS) it still scans and fails, never exits 0 unrun', () => {
    const { d, commit } = repo();
    commit('a.ts', `const k = '${FAKE}';\n`);
    const link = join(d, 'scan-link.mjs');
    symlinkSync(join(ROOT, 'scripts/ci/secret-scan.mjs'), link);
    const r = spawnSync(process.execPath, [link, '--repo', d, '--base', 'dev'], { encoding: 'utf8' });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /secret scan: a\.ts:1 {2}rule github-pat/);
  });

  it('no commits beyond the base: clean', () => {
    const { d } = repo();
    assert.equal(scan(d).rc, 0);
  });
});

describe('secret scan without gitleaks', () => {
  it('prints one SKIP line and passes', () => {
    const { d, commit } = repo();
    commit('a.ts', `const k = '${FAKE}';\n`);
    const r = scan(d, [], { ...process.env, GITLEAKS_BIN: '' });
    assert.equal(r.rc, 0);
    assert.equal(r.out, 'secret scan: SKIP, gitleaks is not installed on this machine (brew install gitleaks)');
  });
  it('a missing binary on PATH is not found', () => {
    assert.equal(findGitleaks({ PATH: '/nonexistent', GITLEAKS_BIN: '/nonexistent/gitleaks' }), '');
  });
});

describe('secret scan pure parts', () => {
  it('a finding line reads only file, line, rule and commit', () => {
    assert.deepEqual(findingLines([{ File: 'a.ts', StartLine: 3, RuleID: 'jwt', Commit: '0123456789abcdef', Secret: 'S3CRET', Match: 'x=S3CRET' }]), ['secret scan: a.ts:3  rule jwt  commit 012345678']);
    assert.deepEqual(findingLines(null), []);
  });
  it('the change scan is the branch commits; --worktree adds staged, unstaged and each untracked file; --full is the history', () => {
    assert.deepEqual(scanPlan({ base: 'b', repo: '/r', config: '/r/c' }).map((r) => r.label), ['b..HEAD']);
    assert.deepEqual(scanPlan({ base: 'b', worktree: true, untracked: ['x.ts'], repo: '/r', config: '/r/c' }).map((r) => r.label), ['b..HEAD', 'staged', 'unstaged', 'x.ts']);
    const full = scanPlan({ full: true, repo: '/r', config: '/r/c' });
    assert.equal(full.length, 1);
    assert.ok(!full[0].args.includes('--log-opts') && full[0].args.includes('--redact'));
  });
});
