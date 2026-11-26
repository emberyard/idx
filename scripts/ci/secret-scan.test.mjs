// IDX-1416: the secret scan step (scripts/ci/secret-scan.mjs) on a throwaway repo: a planted fake key fails with file, line and rule but
// never the value; the allowlisted fixtures pass, and the allowlist is narrow (a new key in an allowlisted file still fails); no gitleaks skips.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { brokenRun, findGitleaks, findingLines, main, scanPlan } from './secret-scan.mjs';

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
const scan = (d, extra = [], env = process.env) => { const out = []; const rc = main(['--repo', d, ...extra, '--base', 'dev'], env, (l) => out.push(l)); return { rc, out: out.join('\n') }; };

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
  });

  // Each entry allows only its exact fake values: a new value of an allowed rule in an allowed file still fails.
  it('a new generic API key in the allowlisted redaction test still fails (the exact values, not the file, are allowed)', () => {
    const { d, commit } = repo();
    const p = 'packages/protocol/test/observability.test.ts';
    commit(p, `${readFileSync(join(ROOT, p), 'utf8')}\nconst cfg = { api_key: '${['Zq8', 'Wm3Rt7Yp2Lk9Vb4Nc6Hd1'].join('')}' };\n`);
    const r = scan(d);
    assert.equal(r.rc, 1, r.out);
    assert.match(r.out, /observability\.test\.ts:\d+ {2}rule generic-api-key/);
  });

  it('a real-shaped private key in a file allowlisted for its placeholder PEM still fails', () => {
    const { d, commit } = repo();
    const p = 'apps/desktop/src/main/browser/page-scheme.test.ts';
    const body = Array.from({ length: 6 }, (_, i) => `MIIEow${i}IBAAKCAQEA7x9Qm2Lk4Vb8Nc1Hd6Rt3Yp5Wz0Js7Gf2Ku9Pa4Xe1Mh8Ti`).join('\n');
    const pem = [`-----BEGIN RSA ${'PRIVATE'} KEY-----`, body, `-----END RSA ${'PRIVATE'} KEY-----`].join('\n');
    commit(p, `${readFileSync(join(ROOT, p), 'utf8')}\nconst leaked = \`${pem}\`;\n`);
    const r = scan(d);
    assert.equal(r.rc, 1, r.out);
    assert.match(r.out, /page-scheme\.test\.ts:\d+ {2}rule private-key/);
  });

  it('untracked files: a key in a non-ASCII name is caught; an untracked copy of an allowlisted fixture passes (repo-relative paths)', () => {
    const { d } = repo();
    writeFileSync(join(d, 'naïve notes.txt'), `token = '${FAKE}'\n`);
    const r = scan(d, ['--worktree']);
    assert.equal(r.rc, 1, r.out);
    assert.match(r.out, /secret scan: naïve notes\.txt:1 {2}rule github-pat/);
    const { d: d2 } = repo();
    const p = 'apps/renderer/src/terminal/copy-text.test.ts';
    mkdirSync(dirname(join(d2, p)), { recursive: true });
    writeFileSync(join(d2, p), readFileSync(join(ROOT, p), 'utf8'));
    const ok = scan(d2, ['--worktree']);
    assert.equal(ok.rc, 0, ok.out);
  });

  it('an inline gitleaks:allow comment does not silence a key', () => {
    const { d, commit } = repo();
    commit('a.ts', `const k = '${FAKE}'; // gitleaks${':'}allow\n`);
    const r = scan(d);
    assert.equal(r.rc, 1, r.out);
    assert.match(r.out, /a\.ts:1 {2}rule github-pat/);
  });

  it('a .gitleaksignore (committed, or only on disk) stops the scan with exit 2: allowing is only in .gitleaks.toml', () => {
    const { d, commit } = repo();
    commit('a.ts', `const k = '${FAKE}';\n`);
    writeFileSync(join(d, '.gitleaksignore'), 'deadbeef:a.ts:github-pat:1\n');
    const r = scan(d, ['--worktree']);
    assert.equal(r.rc, 2, r.out);
    assert.match(r.out, /\.gitleaksignore found/);
    commit('sub/.gitleaksignore', 'x\n');
    rmSync(join(d, '.gitleaksignore'));
    assert.equal(scan(d, ['--full']).rc, 2);
  });

  it('fails closed: a broken config or an unknown base is exit 2, never "clean"', () => {
    const { d, commit } = repo();
    commit('a.ts', `const k = '${FAKE}';\n`);
    writeFileSync(join(d, '.gitleaks.toml'), `${readFileSync(join(ROOT, '.gitleaks.toml'), 'utf8')}\n[[allowlists]\n`);
    const bad = scan(d);
    assert.equal(bad.rc, 2, bad.out);
    assert.match(bad.out, /gitleaks failed/);
    assert.doesNotMatch(bad.out, /clean/);
    cpSync(join(ROOT, '.gitleaks.toml'), join(d, '.gitleaks.toml'));
    const nobase = scan(d, ['--base', 'nosuchref']);
    assert.equal(nobase.rc, 2, nobase.out);
    assert.match(nobase.out, /not a commit here/);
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
  it('a run counts only with a report and no error in its log', () => {
    assert.equal(brokenRun({ status: 0, stderr: '', reported: true }), '');
    assert.equal(brokenRun({ status: 1, stderr: '', reported: true }), '');
    assert.equal(brokenRun({ status: 1, stderr: 'FTL unable to load gitleaks config', reported: false }), 'no report written');
    assert.match(brokenRun({ status: 0, stderr: '9:38AM ERR [git] fatal: ambiguous argument', reported: true }), /ambiguous/);
    assert.equal(brokenRun({ status: 126, reported: false }), 'exit 126');
  });
  it('the change scan is the branch commits; --worktree adds staged, unstaged and one run over the untracked copy; --full is the history', () => {
    assert.deepEqual(scanPlan({ base: 'b', repo: '/r', config: '/r/c' }).map((r) => r.label), ['b..HEAD']);
    assert.deepEqual(scanPlan({ base: 'b', worktree: true, repo: '/r', config: '/r/c' }).map((r) => r.label), ['b..HEAD', 'staged', 'unstaged']);
    const u = scanPlan({ base: 'b', worktree: true, untrackedDir: '/w/u', repo: '/r', config: '/r/c' }).at(-1);
    assert.equal(u.cwd, '/w/u');
    assert.deepEqual(u.args.slice(0, 1).concat(u.args.slice(-1)), ['dir', '.']);
    const full = scanPlan({ full: true, repo: '/r', config: '/r/c' });
    assert.equal(full.length, 1);
    assert.ok(!full[0].args.includes('--log-opts') && full[0].args.includes('--redact'));
  });
});
