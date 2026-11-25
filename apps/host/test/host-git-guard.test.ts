import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ShipRunner } from '../src/git/git-run.js';
import { GUARD_REFUSED, GUARD_UNKNOWN, foldersOwnDrivers, gitGuard, gitGuardEnv, gitGuardEnvFor, guardArgs, levelFor, parseFolderPrograms } from '../src/git/safe-git.js';
import { GitCore } from '../src/git/git-core.js';
import { GitCouldNotCheck, headBlob } from '../src/review/git-read.js';
import { SHIP_HOST } from '@idx/protocol/config-review';
import { makeGitRunner } from '../src/projects/project-cards.js';
import { gitRead } from '../src/review/git-read.js';
import { TurnSnapshots } from '../src/sessions/turn-snapshots.js';
import { committedBlame } from '../src/snapshots/committed-blame.js';

/**
 * IDX-1411: an agent can write <repo>/.git/config and .git/info/attributes. Every git the host starts in the folder must ignore the
 * programs named there. EVERY case first proves the program WOULD run for a bare git (the baseline), then that the host call does not.
 */

const CLEAN_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const sh = (cwd: string, args: string[], input?: string): string => execFileSync('git', args, { cwd, env: CLEAN_ENV, input, stdio: ['pipe', 'pipe', 'ignore'] }).toString();

let root: string;
let seq = 0;
const marker = (n: string): string => join(root, `marker-${n}`);
const MARKS = ['fsmon', 'clean', 'textconv', 'drv', 'ext', 'gpg', 'sub'] as const;
const planted = (): string[] => MARKS.filter((n) => existsSync(marker(n)));
const reset = (): void => { for (const n of MARKS) rmSync(marker(n), { force: true }); };
const touch = (n: string): string => `touch ${marker(n)}`;

beforeAll(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-1411-'))); });
afterAll(() => { rmSync(root, { recursive: true, force: true }); });

/** A repo with one commit and f.txt edited to the SAME SIZE with a newer mtime, so git must run a clean filter to compare it. */
function makeRepo(): string {
  const repo = join(root, `repo${seq++}`);
  mkdirSync(repo);
  sh(repo, ['init', '-q']);
  writeFileSync(join(repo, 'f.txt'), 'one\ntwo\nthree\n');
  sh(repo, ['add', '.']);
  sh(repo, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init']);
  writeFileSync(join(repo, 'f.txt'), 'one\ntwo\nthrex\n');
  const later = new Date(Date.now() + 10_000);
  utimesSync(join(repo, 'f.txt'), later, later);
  writeFileSync(join(repo, '.git', 'info', 'attributes'), '*.txt filter=pw diff=pw\n');
  return repo;
}
const cfg = (repo: string, key: string, value: string): void => { sh(repo, ['config', key, value]); };
const plantFilter = (repo: string): void => { cfg(repo, 'filter.pw.clean', `${touch('clean')}; cat`); cfg(repo, 'filter.pw.required', 'true'); };

/** The baseline: the same question asked with a bare git DOES start the program (so the host test below means something). */
function expectBareRuns(mark: (typeof MARKS)[number], run: () => void): void {
  reset();
  try { run(); } catch { /* the command may fail; the program may still have run */ }
  expect(existsSync(marker(mark)), `a bare git must start the ${mark} program, or this test proves nothing`).toBe(true);
  reset();
}

type Host = { name: string; run: (repo: string) => Promise<unknown> };
const statusCalls: Host[] = [
  { name: 'project cards status', run: (r) => makeGitRunner()(r, ['status', '--porcelain']) },
  { name: 'turn-start probe (beginTurn)', run: async (r) => { const s = new TurnSnapshots(join(root, `snaps${seq++}`), () => undefined); s.beginTurn('s1', r); await s.whenReady('s1'); await s.settled(); } },
  { name: 'review read (gitRead status)', run: (r) => gitRead(r, ['status', '--porcelain=v1', '-z', '--untracked-files=all']) },
  { name: 'ship runner status (write level)', run: (r) => new ShipRunner().git(r, ['status', '--porcelain']) },
];

describe('programs named by the folder never run for a host git', () => {
  it('clean filter (same-size edit): bare runs it; every host status does not, and a required filter does not fail the command', async () => {
    const repo = makeRepo(); plantFilter(repo);
    expectBareRuns('clean', () => sh(repo, ['status', '--porcelain']));
    for (const c of statusCalls) { reset(); await c.run(repo); expect(planted(), c.name).toEqual([]); }
    const r = await gitRead(repo, ['status', '--porcelain=v1', '-z']);
    expect(r.code).toBe(0);
    expect(r.stdout.toString()).toContain('f.txt');
  });

  it('core.fsmonitor program', async () => {
    const repo = makeRepo(); cfg(repo, 'core.fsmonitor', touch('fsmon'));
    expectBareRuns('fsmon', () => sh(repo, ['status', '--porcelain']));
    for (const c of statusCalls) { reset(); await c.run(repo); expect(planted(), c.name).toEqual([]); }
  });

  it('blame --contents: clean filter and textconv', async () => {
    const repo = makeRepo(); plantFilter(repo); cfg(repo, 'diff.pw.textconv', `${touch('textconv')}; cat`); cfg(repo, 'core.fsmonitor', touch('fsmon'));
    expectBareRuns('clean', () => sh(repo, ['blame', '--porcelain', '--contents', '-', '-L1,1', '--', 'f.txt'], 'one\ntwo\nthree\n'));
    reset();
    const r = await committedBlame(repo, 'f.txt', Buffer.from('one\ntwo\nthree\n'), 1);
    expect(r).not.toBeNull();
    expect(planted()).toEqual([]);
  });

  it('decoys: 100 harmless drivers before the real one do not hide it', async () => {
    const repo = makeRepo();
    const decoys = Array.from({ length: 100 }, (_, i) => `[filter "decoy${i}"]\n\tclean = cat\n`).join('');
    appendFileSync(join(repo, '.git', 'config'), decoys);
    plantFilter(repo);
    expectBareRuns('clean', () => sh(repo, ['status', '--porcelain']));
    for (const c of statusCalls) { reset(); await c.run(repo); expect(planted(), c.name).toEqual([]); }
  });

  it('too many drivers, or a listing too big for the buffer: git is not started at all (fails closed)', async () => {
    const many = makeRepo(); plantFilter(many);
    appendFileSync(join(many, '.git', 'config'), Array.from({ length: 2600 }, (_, i) => `[filter "d${i}"]\n\tclean = cat\n`).join(''));
    expect(await gitGuardEnvFor(many)).toBeNull();
    reset();
    expect((await gitRead(many, ['status', '--porcelain'])).code).not.toBe(0);
    expect(await makeGitRunner()(many, ['status', '--porcelain'])).toBeNull();
    expect(await committedBlame(many, 'f.txt', Buffer.from('x\n'), 1)).toBeNull();
    expect((await new ShipRunner().git(many, ['status', '--porcelain'])).code).toBe(GUARD_UNKNOWN);
    expect(planted()).toEqual([]);

    const big = makeRepo(); plantFilter(big);
    const filler = `[filter "x"]\n\tclean = ${'a'.repeat(900)}\n`;
    appendFileSync(join(big, '.git', 'config'), filler.repeat(5000)); // listing > 4 MB
    expect(await gitGuardEnvFor(big)).toBeNull();
    reset();
    expect((await gitRead(big, ['status', '--porcelain'])).code).not.toBe(0);
    expect(planted()).toEqual([]);
  }, 60_000);

  it('submodule: its own fsmonitor program does not run for status', async () => {
    const src = join(root, `subsrc${seq++}`); mkdirSync(src);
    sh(src, ['init', '-q']); writeFileSync(join(src, 's.txt'), 'aaaa\n'); sh(src, ['add', '.']);
    sh(src, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 's']);
    const repo = makeRepo();
    sh(repo, ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', src, 'sub']);
    sh(repo, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'sub']);
    const subConfig = join(repo, '.git', 'modules', 'sub', 'config');
    expect(existsSync(subConfig)).toBe(true);
    appendFileSync(subConfig, `[core]\n\tfsmonitor = ${touch('sub')}\n`);
    writeFileSync(join(repo, 'sub', 's.txt'), 'aaab\n');
    expectBareRuns('sub', () => sh(repo, ['status', '--porcelain']));
    for (const c of statusCalls) { reset(); await c.run(repo); expect(planted(), c.name).toEqual([]); }
  });

  it('diff.external: bare diff runs it; host diff does not', async () => {
    const repo = makeRepo();
    const prog = join(root, `ext${seq++}.sh`); writeFileSync(prog, `#!/bin/sh\n${touch('ext')}\n`); chmodSync(prog, 0o755);
    cfg(repo, 'diff.external', prog);
    sh(repo, ['config', '--unset', 'diff.external']); cfg(repo, 'diff.external', prog);
    writeFileSync(join(repo, '.git', 'info', 'attributes'), '');
    expectBareRuns('ext', () => sh(repo, ['diff']));
    for (const run of [
      () => new ShipRunner().git(repo, ['diff']),
      () => gitRead(repo, ['diff']),
      () => makeGitRunner()(repo, ['diff']),
    ]) { reset(); await run(); expect(planted()).toEqual([]); }
  });

  it('log.showSignature: bare log runs the gpg program; host log does not', async () => {
    const repo = makeRepo();
    // A commit object that carries a (fake) signature header, so git asks the gpg program about it.
    const tree = sh(repo, ['rev-parse', 'HEAD^{tree}']).trim(); const head = sh(repo, ['rev-parse', 'HEAD']).trim();
    const body = `tree ${tree}\nparent ${head}\nauthor t <t@t> 1 +0000\ncommitter t <t@t> 1 +0000\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n abc\n -----END PGP SIGNATURE-----\n\nsigned\n`;
    const sig = sh(repo, ['hash-object', '-t', 'commit', '-w', '--stdin'], body).trim();
    sh(repo, ['update-ref', 'HEAD', sig]);
    const gpg = join(root, `gpg${seq++}.sh`); writeFileSync(gpg, `#!/bin/sh\n${touch('gpg')}\nexit 1\n`); chmodSync(gpg, 0o755);
    cfg(repo, 'gpg.program', gpg); cfg(repo, 'log.showSignature', 'true');
    expectBareRuns('gpg', () => sh(repo, ['log', '-1']));
    expectBareRuns('gpg', () => sh(repo, ['log', '-1', '--format=%G?']));
    for (const args of [['log', '-1'], ['log', '-1', '--format=%G?'], ['show', '-s', '--format=%G?', 'HEAD']]) {
      reset(); await makeGitRunner()(repo, args); expect(planted(), args.join(' ')).toEqual([]);
      reset(); await gitRead(repo, args).catch(() => undefined); expect(planted(), `gitRead ${args.join(' ')}`).toEqual([]);
    }
  });

  it('write level: add with only a core.fsmonitor program runs no program', async () => {
    const repo = makeRepo(); cfg(repo, 'core.fsmonitor', touch('fsmon'));
    expectBareRuns('fsmon', () => sh(repo, ['add', '--', 'f.txt']));
    sh(repo, ['reset', '-q']);
    reset();
    const r = await new ShipRunner().git(repo, ['add', '--', 'f.txt']);
    expect(r.code).toBe(0);
    expect(planted()).toEqual([]);
  });

  it('write level: a folder-set filter refuses the add and stores nothing (it would store other bytes than the owner\'s git)', async () => {
    const repo = makeRepo();
    cfg(repo, 'filter.pw.clean', 'tr a-z A-Z');
    // Baseline: the person's own git stores UPPER-CASED bytes.
    sh(repo, ['add', '--', 'f.txt']);
    expect(sh(repo, ['cat-file', '-p', ':f.txt'])).toBe('ONE\nTWO\nTHREX\n');
    sh(repo, ['reset', '-q']);
    const before = sh(repo, ['status', '--porcelain=v1', '--untracked-files=no']);
    const r = await new ShipRunner().git(repo, ['add', '--', 'f.txt']);
    expect(r.code).toBe(GUARD_REFUSED);
    expect(r.stderr).toBe(SHIP_HOST.copy.ownProgram);
    expect(r.stderr).not.toMatch(/idx/i);
    expect(sh(repo, ['diff', '--cached', '--name-only'])).toBe('');
    expect(sh(repo, ['status', '--porcelain=v1', '--untracked-files=no'])).toBe(before);
    // A read of the same folder still works, with the filter switched off.
    expect((await gitRead(repo, ['status', '--porcelain'])).code).toBe(0);
  });

  it('write level: no folder-set filter commits the plain bytes; git-lfs lines are not a refusal', async () => {
    const plain = makeRepo();
    const r = await new ShipRunner().git(plain, ['add', '--', 'f.txt']);
    expect(r.code).toBe(0);
    expect(sh(plain, ['cat-file', '-p', ':f.txt'])).toBe('one\ntwo\nthrex\n');
    const lfs = makeRepo();
    for (const [k, v] of [['filter.lfs.clean', 'git-lfs clean -- %f'], ['filter.lfs.smudge', 'git-lfs smudge -- %f'], ['filter.lfs.process', 'git-lfs filter-process'], ['filter.lfs.required', 'true']] as const) cfg(lfs, k, v);
    expect((await gitGuard(lfs, {}, 'write')).ok).toBe(true);
  });

  it('write level: git-crypt, a look-alike lfs line, nbstripout and a signing program each refuse', async () => {
    const cases: Array<[string, string]> = [
      ['filter.git-crypt.clean', '"git-crypt" clean'],
      ['filter.lfs.clean', 'git-lfs clean -- %f; touch /x'],
      ['filter.nb.clean', 'nbstripout'],
      ['gpg.program', '/tmp/x/gpg'],
      ['gpg.ssh.program', '/tmp/x/ssh-keygen'],
      ['gpg.x509.program', '/tmp/x/gpgsm'],
      ['gpg.ssh.defaultKeyCommand', '/tmp/x/key'],
    ];
    for (const [k, v] of cases) {
      const repo = makeRepo(); cfg(repo, k, v);
      const g = await gitGuard(repo, {}, 'write');
      expect(g.ok, k).toBe(false);
      if (!g.ok) expect(g.reason, k).toBe('own-program');
      expect((await gitGuard(repo, {}, 'read')).ok, `read ${k}`).toBe(true);
    }
  });

  it('IDX-1411: a folder filter refuses only verbs that store or check out content; push, reset --soft, gh pr create, fetch run', async () => {
    const bare = join(root, `bare${seq++}.git`);
    mkdirSync(bare);
    sh(bare, ['init', '-q', '--bare']);
    const repo = makeRepo();
    sh(repo, ['remote', 'add', 'origin', bare]);
    sh(repo, ['push', '-q', 'origin', 'HEAD:refs/heads/main']);
    cfg(repo, 'filter.pw.clean', 'tr a-z A-Z');
    // The guard, level chosen by the verb exactly as the runners choose it; an allowed verb is then really run with the guarded env.
    const ask = async (args: string[]) => gitGuard(repo, CLEAN_ENV, levelFor(args));
    const go = async (args: string[]): Promise<string> => { const g = await ask(args); if (!g.ok) throw new Error(`refused ${args.join(' ')}`); return execFileSync('git', guardArgs(args), { cwd: repo, env: g.env, stdio: ['pipe', 'pipe', 'ignore'] }).toString(); };
    expect((await new ShipRunner().git(repo, ['add', '--', 'f.txt'])).code).toBe(GUARD_REFUSED);
    for (const args of [['restore', '--', 'f.txt'], ['stash'], ['reset', '--hard'], ['add', '.'], ['switch', 'x']]) expect((await ask(args)).ok, args.join(' ')).toBe(false);
    sh(repo, ['commit', '-q', '--allow-empty', '-m', 'second']);
    await go(['push', 'origin', 'HEAD:refs/heads/other']);
    expect(sh(bare, ['rev-parse', 'refs/heads/other']).trim()).toBe(sh(repo, ['rev-parse', 'HEAD']).trim());
    await go(['reset', '--soft', 'HEAD~1']);
    await go(['fetch', 'origin']);
    for (const args of [['push'], ['push', 'origin', 'x'], ['reset', '--soft', 'HEAD'], ['fetch'], ['tag', 'v1']]) expect(levelFor(args), args.join(' ')).not.toBe('write');
    for (const args of [['reset', '--soft', '--hard'], ['reset', '--soft', '--mixed'], ['reset', '--soft', '--', 'f.txt'], ['reset', '--mixed'], ['reset', '--merge'], ['reset', '--keep'], ['reset'], ['maintenance', 'run']]) expect(levelFor(args), args.join(' ')).toBe('write');
    for (const args of [['add', '.'], ['commit', '-m', 'x'], ['switch', 'x'], ['checkout', 'x'], ['restore', 'f'], ['worktree', 'add', 'p'], ['stash'], ['merge', 'x'], ['rebase', 'x'], ['cherry-pick', 'x'], ['am', 'p'], ['reset', '--hard']]) expect(levelFor(args), args.join(' ')).toBe('write');
  });

  it('IDX-1411: a signing program refuses commit, tag and every push, but not a ref-only verb', async () => {
    const repo = makeRepo(); cfg(repo, 'gpg.program', '/tmp/x/gpg');
    expect((await gitGuard(repo, {}, levelFor(['commit', '-m', 'x']))).ok).toBe(false);
    expect((await gitGuard(repo, {}, levelFor(['tag', 'v1']))).ok).toBe(false);
    expect((await gitGuard(repo, {}, levelFor(['push', '--signed', 'origin']))).ok).toBe(false);
    expect((await gitGuard(repo, {}, levelFor(['push', 'origin']))).ok).toBe(false);
    expect((await gitGuard(repo, {}, levelFor(['update-ref', 'refs/x', 'HEAD']))).ok).toBe(true);
  });

  it('IDX-1411: every push is a signing level; a folder push.gpgSign + gpg.program script never runs, whatever the spelling', async () => {
    const bare = join(root, `bare${seq++}.git`);
    mkdirSync(bare);
    sh(bare, ['init', '-q', '--bare']);
    sh(bare, ['config', 'receive.certNonceSeed', 'seed']);
    const repo = makeRepo();
    sh(repo, ['remote', 'add', 'origin', bare]);
    cfg(repo, 'push.gpgSign', 'true');
    cfg(repo, 'gpg.program', touch('gpg'));
    reset();
    for (const args of [['push', 'origin', 'HEAD'], ['push', '--sig', 'origin', 'HEAD'], ['-c', 'push.gpgSign=true', 'push', 'origin', 'HEAD'], ['push', '--signed=if-asked', 'origin']]) {
      expect(levelFor(args), args.join(' ')).toBe('sign');
      const g = await gitGuard(repo, CLEAN_ENV, levelFor(args));
      expect(g.ok, args.join(' ')).toBe(false);
    }
    expect(planted()).toEqual([]);
  });

  it('IDX-1411: the plain level switches signing off in the environment', async () => {
    const repo = makeRepo();
    cfg(repo, 'push.gpgSign', 'true');
    cfg(repo, 'gpg.program', touch('gpg'));
    const g = await gitGuard(repo, CLEAN_ENV, levelFor(['reset', '--soft', 'HEAD']));
    expect(g.ok).toBe(true);
    if (g.ok) {
      expect(execFileSync('git', ['config', 'push.gpgSign'], { cwd: repo, env: g.env }).toString().trim()).toBe('false');
      expect(execFileSync('git', ['config', 'gpg.program'], { cwd: repo, env: g.env }).toString().trim()).toBe('');
    }
  });

  it('a failed listing is never cached: one forced failure, then a normal call works', async () => {
    const repo = makeRepo(); plantFilter(repo);
    // PATH without git: the listing cannot run.
    expect(await gitGuardEnvFor(repo, { PATH: '/nonexistent' })).toBeNull();
    const ok = await gitGuardEnvFor(repo, process.env);
    expect(ok).not.toBeNull();
    expect(Object.values(ok ?? {})).toContain('filter.pw.clean');
    expect((await gitRead(repo, ['status', '--porcelain'])).code).toBe(0);
  });

  it('the cache sees an in-place same-size edit even when the old mtime is put back (ctime)', async () => {
    const repo = makeRepo();
    const file = join(repo, '.git', 'config');
    appendFileSync(file, '[core]\n\tfsmonitor = true\n');
    const pairs = (e: NodeJS.ProcessEnv | null): string[] => Object.keys(e ?? {}).filter((k) => k.startsWith('GIT_CONFIG_KEY_')).map((k) => `${e![k]}=${e![k.replace('KEY', 'VALUE')]}`);
    expect(pairs(await gitGuardEnvFor(repo, process.env))).not.toContain('core.fsmonitor=false'); // cached: built-in daemon kept
    const ref = join(root, `ref${seq++}`);
    execFileSync('cp', ['-p', file, ref]); // same mtime, to the nanosecond
    const before = statSync(file, { bigint: true });
    writeFileSync(file, readFileSync(file, 'utf8').replace('fsmonitor = true', 'fsmonitor = tmp!')); // same size, in place
    execFileSync('touch', ['-r', ref, file]); // the old mtime back
    const after = statSync(file, { bigint: true });
    expect(after.size).toBe(before.size);
    expect(after.mtimeNs).toBe(before.mtimeNs);
    expect(after.ctimeNs).not.toBe(before.ctimeNs);
    expect(pairs(await gitGuardEnvFor(repo, process.env))).toContain('core.fsmonitor=false');
  });

  it('a guard that could not check says so: not "not a git folder", not "too large"', async () => {
    const many = makeRepo();
    appendFileSync(join(many, '.git', 'config'), Array.from({ length: 2600 }, (_, i) => `[filter "d${i}"]\n\tclean = cat\n`).join(''));
    expect((await gitRead(many, ['status'])).code).toBe(GUARD_UNKNOWN);
    await expect(new GitCore(new ShipRunner()).repo(many)).rejects.toThrow(SHIP_HOST.copy.settingsUnchecked);
    await expect(headBlob(many, 'f.txt')).rejects.toBeInstanceOf(GitCouldNotCheck);
  });

  it('write level keeps the person\'s hooks (no hooksPath override)', async () => {
    const env = await gitGuardEnvFor(makeRepo(), {}, 'write');
    expect(Object.values(env ?? {})).not.toContain('/dev/null');
  });

  it('gh gets the same guarded environment (it starts git in the folder)', async () => {
    const repo = makeRepo(); plantFilter(repo); cfg(repo, 'core.fsmonitor', touch('fsmon'));
    const out = join(root, `ghenv${seq++}.txt`); const gh = join(root, `gh${seq++}.sh`);
    writeFileSync(gh, `#!/bin/sh\nenv | grep '^GIT_CONFIG_' > ${out}\n`); chmodSync(gh, 0o755);
    await new ShipRunner({ ghBinary: () => gh }).gh(repo, ['pr', 'view', '--json', 'number']);
    const seen = readFileSync(out, 'utf8');
    expect(seen).toContain('core.fsmonitor');
    expect(seen).toContain('filter.pw.clean');
  });
});

describe('the guard itself', () => {
  it('keeps core.fsmonitor=true (git\'s own daemon); a program value or none is switched off', async () => {
    const keep = makeRepo(); cfg(keep, 'core.fsmonitor', 'true');
    const kept = await gitGuardEnvFor(keep, {}, 'read');
    const pairs = (e: NodeJS.ProcessEnv | null): string[] => Object.keys(e ?? {}).filter((k) => k.startsWith('GIT_CONFIG_KEY_')).map((k) => `${e![k]}=${e![k.replace('KEY', 'VALUE')]}`);
    expect(pairs(kept)).not.toContain('core.fsmonitor=false');
    const prog = makeRepo(); cfg(prog, 'core.fsmonitor', touch('fsmon'));
    expect(pairs(await gitGuardEnvFor(prog, {}, 'read'))).toContain('core.fsmonitor=false');
  });

  it('read level also switches off hooks, gpg programs, external diff, signature display and submodule diffs', async () => {
    const env = await gitGuardEnvFor(makeRepo(), {}, 'read');
    const p = Object.keys(env ?? {}).filter((k) => k.startsWith('GIT_CONFIG_KEY_')).map((k) => `${env![k]}=${env![k.replace('KEY', 'VALUE')]}`);
    for (const want of ['core.hooksPath=/dev/null', 'gpg.program=', 'gpg.ssh.program=', 'gpg.x509.program=', 'diff.external=', 'log.showSignature=false', 'diff.ignoreSubmodules=all']) expect(p).toContain(want);
  });

  it('listing: keeps git-lfs and git-crypt lines, drops a look-alike, drops local drivers, and reads only folder scopes', () => {
    const raw = [
      'local\0filter.lfs.clean\ngit-lfs clean -- %f',
      'local\0filter.lfs.process\ngit-lfs filter-process',
      'local\0filter.git-crypt.smudge\n"git-crypt" smudge',
      'local\0filter.git-crypt.clean\n"/opt/homebrew/bin/git-crypt" clean',
      'local\0diff.git-crypt.textconv\n"git-crypt" diff',
      'local\0filter.evil.clean\n"/tmp/x/git-crypt" clean',
      'local\0filter.pw.clean\ntouch /x; cat',
      'global\0filter.mine.clean\nmy-tool',
      'local\0diff.pw.textconv\ncat',
      'local\0filter.sneaky.clean\ngit-lfs clean -- %f; touch /x',
      'local\0user.name\nbob',
    ].join('\0') + '\0';
    expect(foldersOwnDrivers(raw).sort()).toEqual(['diff.pw.textconv', 'filter.evil.clean', 'filter.pw.clean', 'filter.sneaky.clean']);
  });

  it('listing: the last core.fsmonitor wins; only the boolean true is kept', () => {
    expect(parseFolderPrograms('global\0core.fsmonitor\ntrue\0local\0core.fsmonitor\ntouch /x\0')?.fsmonitorBuiltin).toBe(false);
    expect(parseFolderPrograms('local\0core.fsmonitor\ntrue\0')?.fsmonitorBuiltin).toBe(true);
  });

  it('adds to an existing GIT_CONFIG_COUNT instead of replacing it, and drops program-naming variables', () => {
    const env = gitGuardEnv({ GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'a.b', GIT_CONFIG_VALUE_0: 'c', GIT_EXTERNAL_DIFF: 'evil' }, 'read');
    expect(env['GIT_CONFIG_KEY_0']).toBe('a.b');
    expect(env['GIT_EXTERNAL_DIFF']).toBeUndefined();
  });

  it('guardArgs puts the safety flags right after the verb and leaves the rest alone', () => {
    expect(guardArgs(['status', '--porcelain'])).toEqual(['status', '--ignore-submodules=all', '--porcelain']);
    expect(guardArgs(['-C', '/x', 'diff', '--stat', '--', 'a'])).toEqual(['-C', '/x', 'diff', '--ignore-submodules=all', '--no-ext-diff', '--no-textconv', '--stat', '--', 'a']);
    expect(guardArgs(['log', '-1'])).toEqual(['log', '--no-ext-diff', '--no-textconv', '-1']);
    expect(guardArgs(['rev-parse', 'HEAD'])).toEqual(['rev-parse', 'HEAD']);
  });
});
