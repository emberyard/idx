// IDX-1634: scripts/release/local-proof.mjs answers "is this commit proven?" from a local record, because GitHub Actions is off.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

// IDX-1638: these tests check the live requirement itself, so the live switch is ON here; the off state is in live-switch.test.ts.
process.env.IDX_LIVE_SUITES_REQUIRED = '1';
const ROOT = new URL('../../../', import.meta.url).pathname;
const lp = (await import(new URL('../../../scripts/release/local-proof.mjs', import.meta.url).href)) as any;

const tmp = mkdtempSync(join(tmpdir(), 'idx-proof-test-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function repo(name: string): { dir: string; sha: string } {
  const dir = join(tmp, name);
  mkdirSync(dir);
  const g = (...a: string[]) => spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { encoding: 'utf8' });
  g('init', '-q');
  writeFileSync(join(dir, 'a.txt'), 'one\n');
  g('add', '-A');
  g('commit', '-q', '-m', 'init');
  return { dir, sha: g('rev-parse', 'HEAD').stdout.trim() };
}
const ok = [['node', ['-e', 'process.exit(0)']]];
const red = [['node', ['-e', 'process.exit(7)']]];
const quiet = () => {};

describe('proofDir and gateMode', () => {
  it('keeps the records outside the repo, in the cache folder', () => {
    expect(lp.proofDir({}, '/h', 'darwin')).toBe('/h/Library/Caches/idx-release-proof');
    expect(lp.proofDir({}, '/h', 'linux')).toBe('/h/.cache/idx-release-proof');
    expect(lp.proofDir({ IDX_PROOF_DIR: '/x' }, '/h', 'darwin')).toBe('/x');
    expect(lp.proofDir({}, '/h', 'darwin').startsWith(ROOT)).toBe(false);
  });
  it('github only when Actions is on or forced; unknown means the stricter local record', () => {
    expect(lp.gateMode({ actionsEnabled: true })).toBe('github');
    expect(lp.gateMode({ actionsEnabled: false })).toBe('local');
    expect(lp.gateMode({ actionsEnabled: null })).toBe('local');
    expect(lp.gateMode({ env: { IDX_RELEASE_GATE: 'github' }, actionsEnabled: false })).toBe('github');
    expect(lp.gateMode({ env: { IDX_RELEASE_GATE: 'local' }, actionsEnabled: true })).toBe('local');
  });
});

describe('a real check writes the record, requireProof reads it', () => {
  it('proven: exit 0 on exactly this sha with a clean tree', () => {
    const { dir, sha } = repo('proven');
    const store = join(tmp, 'store-proven');
    const r = lp.runChecked({ check: 'full-gate', steps: ok, dir: store, cwd: dir, log: quiet });
    expect(r.exitCode).toBe(0);
    const rec = JSON.parse(readFileSync(join(store, `${sha}.json`), 'utf8'))[0];
    expect(rec).toMatchObject({ sha, check: 'full-gate', exitCode: 0, cleanBefore: true, cleanAfter: true, counts: { steps: 1, passed: 1 } });
    expect(typeof rec.startedAt).toBe('string');
    expect(typeof rec.endedAt).toBe('string');
    const v = lp.requireProof({ sha, need: ['full-gate'], dir: store, cwd: dir, log: quiet });
    expect(v.proven).toBe(true);
    expect(v.line).toMatch(/^PROVEN: /);
  });

  it('wrong sha: a record for another commit does not prove this one, and the line says how to prove it', () => {
    const { dir, sha } = repo('wrongsha');
    const store = join(tmp, 'store-wrongsha');
    lp.runChecked({ check: 'full-gate', steps: ok, dir: store, cwd: dir, log: quiet });
    const other = 'b'.repeat(40);
    const v = lp.requireProof({ sha: other, need: ['full-gate'], dir: store, cwd: dir, log: quiet });
    expect(v.proven).toBe(false);
    expect(v.line).toContain('NOT PROVEN');
    expect(v.line).toContain(`records exist only for ${sha.slice(0, 8)}`);
    expect(v.line).toContain('node scripts/release/local-proof.mjs gate');
  });

  it('dirty tree: refuses to run, and a record taken dirty or a checkout dirtied since is not proof', () => {
    const { dir, sha } = repo('dirty');
    const store = join(tmp, 'store-dirty');
    writeFileSync(join(dir, 'a.txt'), 'changed\n');
    const r = lp.runChecked({ check: 'full-gate', steps: ok, dir: store, cwd: dir, log: quiet });
    expect(r.exitCode).toBe(3);
    expect(r.record).toBeNull();
    // a record that says it was taken dirty
    lp.appendRecord(store, lp.buildRecord({ sha, check: 'full-gate', exitCode: 0, startedAt: 'a', endedAt: 'b', cleanBefore: false, cleanAfter: true }));
    expect(lp.evaluate({ sha, need: ['full-gate'], records: lp.readRecords(store, sha) }).line).toContain('uncommitted changes');
    // a good record, then the checkout is edited
    const clean = join(tmp, 'store-dirty2');
    spawnSync('git', ['-C', dir, 'checkout', '--', 'a.txt']);
    lp.runChecked({ check: 'full-gate', steps: ok, dir: clean, cwd: dir, log: quiet });
    writeFileSync(join(dir, 'a.txt'), 'edited after\n');
    const v = lp.requireProof({ sha, need: ['full-gate'], dir: clean, cwd: dir, log: quiet });
    expect(v.proven).toBe(false);
    expect(v.line).toContain('uncommitted changes in this checkout');
  });

  it('failed run: a non-zero exit is recorded and is not proof', () => {
    const { dir, sha } = repo('failed');
    const store = join(tmp, 'store-failed');
    const r = lp.runChecked({ check: 'full-gate', steps: red, dir: store, cwd: dir, log: quiet });
    expect(r.exitCode).toBe(7);
    const v = lp.requireProof({ sha, need: ['full-gate'], dir: store, cwd: dir, log: quiet });
    expect(v.proven).toBe(false);
    expect(v.line).toContain('FAILED');
    expect(v.line).toContain('exit 7');
  });

  it('missing record: not proven, one plain line with the command', () => {
    const { dir, sha } = repo('missing');
    const v = lp.requireProof({ sha, need: ['pretag'], dir: join(tmp, 'store-empty'), cwd: dir, log: quiet });
    expect(v.proven).toBe(false);
    expect(v.line.split('\n')).toHaveLength(1);
    expect(v.line).toContain(`no pretag record for ${sha.slice(0, 8)}`);
    expect(v.line).toContain('pretag-check.mjs');
  });

  it('every needed check must have its own passing record', () => {
    const { dir, sha } = repo('both');
    const store = join(tmp, 'store-both');
    lp.runChecked({ check: 'full-gate', steps: ok, dir: store, cwd: dir, log: quiet });
    expect(lp.requireProof({ sha, need: ['full-gate', 'pretag'], dir: store, cwd: dir, log: quiet }).proven).toBe(false);
    lp.recordCheck({ check: 'pretag', exitCode: 0, startedAt: 'a', endedAt: 'b', cleanBefore: true, sha, dir: store, cwd: dir });
    expect(lp.requireProof({ sha, need: ['full-gate', 'pretag'], dir: store, cwd: dir, log: quiet }).proven).toBe(true);
  });

  it('recordCheck refuses when the checkout is not at the commit that was checked', () => {
    const { dir } = repo('otherhead');
    const r = lp.recordCheck({ check: 'pretag', exitCode: 0, startedAt: 'a', endedAt: 'b', cleanBefore: true, sha: 'c'.repeat(40), dir: join(tmp, 'store-oh'), cwd: dir });
    expect(r.written).toBe(false);
    expect(r.why).toContain('not cccccccc');
  });

  it('override: loud banner, written into the record, and later checks say so', () => {
    const { dir, sha } = repo('override');
    const store = join(tmp, 'store-override');
    const lines: string[] = [];
    const v = lp.requireProof({ sha, need: ['full-gate'], override: 'hotfix for a broken feed', dir: store, cwd: dir, log: (s: string) => lines.push(s) });
    expect(v.proven).toBe(true);
    expect(v.overridden).toBe(true);
    expect(lines.join('\n')).toContain('!!! OVERRIDE: this commit was NOT proven by a check. !!!');
    const rec = JSON.parse(readFileSync(join(store, `${sha}.json`), 'utf8'))[0];
    expect(rec).toMatchObject({ override: true, check: 'override', reason: 'hotfix for a broken feed' });
    const later = lp.requireProof({ sha, need: ['pretag'], dir: store, cwd: dir, log: quiet });
    expect(later.line).toContain('PROVEN BY OVERRIDE');
  });
});

describe('the scripts stop on an unproven commit and pass with a record (dry run against a throw-away sha)', () => {
  const sha = 'd'.repeat(40);
  const store = join(tmp, 'store-scripts');
  const bin = join(tmp, 'bin');
  mkdirSync(bin);
  // A stub gh: the tag resolves to the throw-away sha, the feed repo has a complete draft, release/regression is success, Actions is off.
  writeFileSync(join(bin, 'gh'), `#!/bin/bash
args="$*"
case "$args" in
  *"actions/permissions"*) echo false ;;
  *"commits/v9.9.9"*) echo ${sha} ;;
  *"releases/latest"*) echo v9.9.8 ;;
  *"releases?per_page"*) echo "1 true IDX-9.9.9-arm64-mac.zip,IDX-9.9.9-arm64-mac.zip.blockmap,IDX-9.9.9-arm64.dmg,IDX-9.9.9-arm64.dmg.blockmap,latest-mac.yml" ;;
  *"/statuses"*) echo success ;;
  *) echo "stub gh: unexpected $args" >&2; exit 1 ;;
esac
`);
  chmodSync(join(bin, 'gh'), 0o755);
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, IDX_PROOF_DIR: store, IDX_REPO: 'example/none', IDX_FEED_REPO: 'example/feed' };
  delete (env as any).IDX_RELEASE_GATE;

  it('local-proof check: unproven exits 1 with one plain line; a record makes it exit 0', () => {
    const no = spawnSync('node', ['scripts/release/local-proof.mjs', 'check', sha, '--need', 'pretag'], { cwd: ROOT, encoding: 'utf8', env });
    expect(no.status).toBe(1);
    expect(no.stdout).toContain('NOT PROVEN: no pretag record');
    lp.appendRecord(store, lp.buildRecord({ sha, check: 'pretag', exitCode: 0, startedAt: '2026-12-03T00:00:00Z', endedAt: '2026-12-03T00:01:00Z', counts: { suites: 3 }, cleanBefore: true, cleanAfter: true }));
    const yes = spawnSync('node', ['scripts/release/local-proof.mjs', 'check', sha, '--need', 'pretag'], { cwd: ROOT, encoding: 'utf8', env });
    expect(yes.status).toBe(0);
    expect(yes.stdout).toContain('PROVEN: ddddddddd'.slice(0, 15));
  });

  it('promote.sh: NOT_READY with the plain line while unproven, DRY_RUN (would promote) once the record exists', () => {
    const empty = { ...env, IDX_PROOF_DIR: join(tmp, 'store-scripts-empty') };
    const no = spawnSync('bash', ['scripts/release/promote.sh', 'v9.9.9', '--dry-run'], { cwd: ROOT, encoding: 'utf8', env: empty });
    expect(no.stdout).toContain('RESULT: NOT_READY (not proven locally: NOT PROVEN: no pretag record');
    const yes = spawnSync('bash', ['scripts/release/promote.sh', 'v9.9.9', '--dry-run'], { cwd: ROOT, encoding: 'utf8', env });
    expect(yes.stdout).toContain('RESULT: DRY_RUN (would promote)');
  });

  it('release-watch.sh --feed-only starts no GitHub run lookup and says so', () => {
    const src = readFileSync(`${ROOT}scripts/release/release-watch.sh`, 'utf8');
    expect(src).toContain('--feed-only');
    expect(src).toContain('local-proof.mjs');
    expect(src.indexOf('GATE_MODE=github')).toBeLessThan(src.indexOf('gh run list'));
  });
});

describe('release.mjs proveLocally (the local gate for the bump PR)', () => {
  const rel = async () => (await import(new URL('../../../scripts/release/release.mjs', import.meta.url).href)) as any;
  const shFor = (head: string, here: string) => (cmd: string, args: string[]) => (cmd === 'gh' ? JSON.stringify({ headRefOid: head }) : args[0] === 'rev-parse' ? here : '');

  it('stops with the plain line and merges nothing when the gate is red', async () => {
    const { dir, sha } = repo('rel-red');
    process.env.IDX_PROOF_DIR = join(tmp, 'store-rel-red');
    const { proveLocally } = await rel();
    let ran = 0;
    expect(() => proveLocally('1', shFor(sha, sha), '', { cwd: dir, run: () => { ran += 1; return { status: 1 }; } })).toThrow(/NOT PROVEN: no full-gate record for .*Nothing was merged\./);
    expect(ran).toBe(1);
  });

  it('returns the proven sha when a record exists, without running the gate again', async () => {
    const { dir, sha } = repo('rel-green');
    process.env.IDX_PROOF_DIR = join(tmp, 'store-rel-green');
    lp.runChecked({ check: 'full-gate', steps: ok, dir: process.env.IDX_PROOF_DIR, cwd: dir, log: quiet });
    const { proveLocally } = await rel();
    expect(proveLocally('1', shFor(sha, sha), '', { cwd: dir, run: () => { throw new Error('must not run'); } })).toBe(sha);
  });

  it('refuses when the PR head is not the checkout', async () => {
    const { dir, sha } = repo('rel-moved');
    process.env.IDX_PROOF_DIR = join(tmp, 'store-rel-moved');
    const { proveLocally } = await rel();
    expect(() => proveLocally('1', shFor('e'.repeat(40), sha), '', { cwd: dir, run: () => ({ status: 0 }) })).toThrow(/is not this checkout/);
  });

  it('release.mjs --dry-run names the local gate when Actions is off', () => {
    const r = spawnSync('node', ['scripts/release/release.mjs', '9.9.9', '--ticket', 'IDX-1634', '--dry-run'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, IDX_RELEASE_GATE: 'local' } });
    const out = `${r.stdout}\n${r.stderr}`;
    expect(out).toContain('gate: GitHub Actions is off');
    expect(out).toContain('prove the PR head locally');
    expect(out).toContain('local-proof.mjs check <PR head sha> --need full-gate');
    expect(out).toContain('git checkout --detach');
  });
});
