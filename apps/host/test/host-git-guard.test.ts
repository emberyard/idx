import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { foldersOwnDrivers, gitGuardEnv } from '../src/git/safe-git.js';
import { makeGitRunner } from '../src/projects/project-cards.js';
import { gitRead } from '../src/review/git-read.js';
import { TurnSnapshots } from '../src/sessions/turn-snapshots.js';
import { committedBlame } from '../src/snapshots/committed-blame.js';
import { ShipRunner } from '../src/git/git-run.js';

/**
 * IDX-1411: an agent can write <repo>/.git/config and .git/info/attributes. Every git the host starts in the folder must ignore the
 * programs named there (fsmonitor, clean filter, textconv). The markers are files the planted programs would create.
 */

const sh = (cwd: string, args: string[]): void => { execFileSync('git', args, { cwd, stdio: 'ignore', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } }); };

let root: string;
let repo: string;
const marker = (n: string): string => join(root, `marker-${n}`);
const planted = (): string[] => ['fsmon', 'clean', 'textconv', 'drv'].filter((n) => existsSync(marker(n)));
const reset = (): void => { for (const n of ['fsmon', 'clean', 'textconv', 'drv']) rmSync(marker(n), { force: true }); };

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-1411-')));
  repo = join(root, 'repo');
  mkdirSync(repo);
  sh(repo, ['init', '-q']);
  writeFileSync(join(repo, 'f.txt'), 'one\ntwo\n');
  sh(repo, ['add', '.']);
  sh(repo, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init']);
  writeFileSync(join(repo, 'f.txt'), 'one\ntwo\nthree\n');
  writeFileSync(join(repo, '.git', 'info', 'attributes'), '*.txt filter=pw diff=pw\n');
  sh(repo, ['config', 'core.fsmonitor', `touch ${marker('fsmon')}`]);
  sh(repo, ['config', 'filter.pw.clean', `touch ${marker('clean')}; cat`]);
  sh(repo, ['config', 'diff.pw.textconv', `touch ${marker('textconv')}; cat`]);
  sh(repo, ['config', 'diff.pw.command', `touch ${marker('drv')}`]);
});
afterAll(() => { rmSync(root, { recursive: true, force: true }); });

describe('the fixture is live (the planted programs do run for a bare git)', () => {
  it('bare git status and blame --contents start them', () => {
    reset();
    execFileSync('git', ['status', '--porcelain'], { cwd: repo, stdio: 'ignore', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } });
    execFileSync('git', ['blame', '--contents', '-', '-L1,1', '--', 'f.txt'], { cwd: repo, input: 'one\n', stdio: ['pipe', 'ignore', 'ignore'], env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } });
    expect(planted()).toEqual(expect.arrayContaining(['fsmon', 'clean']));
    reset();
  });
});

describe('host git never starts a program named by the folder', () => {
  it('project cards status', async () => {
    reset();
    await makeGitRunner()(repo, ['status', '--porcelain']);
    expect(planted()).toEqual([]);
  });
  it('turn-start probe (TurnSnapshots.beginTurn)', async () => {
    reset();
    const snaps = new TurnSnapshots(join(root, 'snaps'), () => undefined);
    snaps.beginTurn('s1', repo);
    await snaps.whenReady('s1');
    await snaps.settled();
    expect(planted()).toEqual([]);
  });
  it('review read (gitRead status)', async () => {
    reset();
    const r = await gitRead(repo, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
    expect(r.code).toBe(0);
    expect(r.stdout.toString()).toContain('f.txt');
    expect(planted()).toEqual([]);
  });
  it('committed blame (clean filter, textconv)', async () => {
    reset();
    const r = await committedBlame(repo, 'f.txt', Buffer.from('one\ntwo\nthree\n'), 1);
    expect(r).not.toBeNull();
    expect(planted()).toEqual([]);
  });
  it('ship runner status (write level)', async () => {
    reset();
    await new ShipRunner().git(repo, ['status', '--porcelain']);
    expect(planted()).toEqual([]);
  });
});

describe('the guard', () => {
  it('keeps the person\'s own git-lfs filter and drops a planted one (local scope only)', () => {
    const raw = [
      'local\0filter.lfs.clean\ngit-lfs clean -- %f',
      'local\0filter.lfs.process\ngit-lfs filter-process',
      'local\0filter.pw.clean\ntouch /x; cat',
      'global\0filter.mine.clean\nmy-tool',
      'local\0diff.pw.textconv\ncat',
      'local\0user.name\nbob',
      'local\0filter.sneaky.clean\ngit-lfs clean -- %f; touch /x',
    ].join('\0') + '\0';
    expect(foldersOwnDrivers(raw).sort()).toEqual(['diff.pw.textconv', 'filter.pw.clean', 'filter.sneaky.clean']);
  });
  it('adds to an existing GIT_CONFIG_COUNT instead of replacing it', () => {
    const env = gitGuardEnv({ GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'a.b', GIT_CONFIG_VALUE_0: 'c', GIT_EXTERNAL_DIFF: 'evil' }, 'read');
    expect(env['GIT_CONFIG_KEY_0']).toBe('a.b');
    expect(env['GIT_CONFIG_KEY_1']).toBe('core.fsmonitor');
    expect(env['GIT_EXTERNAL_DIFF']).toBeUndefined();
    expect(Object.values(env)).toContain('/dev/null');
  });
  it('the write level leaves the person\'s hooks alone', () => {
    expect(Object.values(gitGuardEnv({}, 'write'))).not.toContain('/dev/null');
  });
});
