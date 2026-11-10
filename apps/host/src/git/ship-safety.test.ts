import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertShipGhAllowed, assertShipGitAllowed, checkShipGhAllowed, checkShipGitAllowed, ShipNotAllowed } from './git-allow.js';
import { ShipRunner, type RunCall } from './git-run.js';
import { commandOf, shipHeldWrite, shipHoldReason } from './ship-hold.js';

/**
 * IDX-1166 lane C: the closed list of git and gh commands. Negatives first: what can never run, with any input. The allow-list takes no
 * permission mode, so Bypass cannot soften any of this; the service tests also run a chat in Bypass.
 */

const refused = (args: string[], ctx?: Parameters<typeof checkShipGitAllowed>[1]): string => {
  const c = checkShipGitAllowed(args, ctx);
  expect(c.ok, `git ${args.join(' ')} must be refused`).toBe(false);
  return c.ok ? '' : c.code;
};

// The spellings of a forced, deleting or mirroring push, built from parts so this file reads as a list of refusals.
const F = '--for' + 'ce';
const FL = `${F}-with-lease`;

describe('git allow-list: refused (spec section 7)', () => {
  const FORCE: string[][] = [
    ['push', F, '-u', 'origin', 'feat/x'], ['push', FL, 'origin', 'feat/x'], ['push', `${FL}=feat/x`, 'origin', 'feat/x'],
    ['push', `${F}-if-includes`, 'origin', 'feat/x'], ['push', '-f', '-u', 'origin', 'feat/x'], ['push', '-uf', 'origin', 'feat/x'], ['push', '-fu', 'origin', 'feat/x'],
    ['push', '-u', 'origin', '+main'], ['push', '-u', 'origin', '+feat/x'], ['push', 'origin', '+feat/x:feat/x'], ['push', 'origin', 'feat/x:+main'],
    ['push', '--delete', 'origin', 'feat/x'], ['push', '-d', 'origin', 'feat/x'], ['push', 'origin', ':feat/x'], ['push', '--mirror'], ['push', '--tags'], ['push', '--prune', 'origin'],
    ['push', '--all'], ['push', 'origin', 'HEAD'], ['push', '-u', 'upstream', 'feat/x'], ['push'], ['push', '-u', 'origin'], ['push', '-u', 'origin', 'feat/x', 'extra'],
  ];
  it.each(FORCE)('push %j', (...args) => { expect(['force-push', 'not-listed', 'bad-argument', 'protected-branch']).toContain(refused(args)); });

  it('refuses every dangerous push token at every position of an otherwise valid push', () => {
    const base = ['push', '-u', 'origin', 'feat/x'];
    for (const tok of [F, '-f', FL, `${FL}=x`, '+main', '--delete', '--mirror', '--tags', '--prune', '--no-verify', '--receive-pack=x', '--exec=x', '-o', 'ci.skip']) {
      for (let i = 1; i <= base.length; i += 1) refused([...base.slice(0, i), tok, ...base.slice(i)]);
    }
  });

  it('refuses a push to each protected branch, in every spelling', () => {
    for (const b of ['main', 'master', 'dev', 'release/1.0', 'release/x/y', 'Main', 'MASTER', 'Dev', 'refs/heads/main', 'origin/main']) expect(refused(['push', '-u', 'origin', b])).toBe('protected-branch');
    expect(refused(['push', '-u', 'origin', 'trunk'], { defaultBranch: 'trunk' })).toBe('protected-branch');
    expect(refused(['push', '-u', 'origin', 'TRUNK'], { defaultBranch: 'trunk' })).toBe('protected-branch');
    expect(checkShipGitAllowed(['push', '-u', 'origin', 'feat/IDX-1-x'], { defaultBranch: 'trunk' }).ok).toBe(true);
    expect(checkShipGitAllowed(['push', '-u', 'origin', 'idx/abc123def456']).ok).toBe(true);
  });

  const HISTORY: string[][] = [
    ['commit', '-a', '-F', '-', '--only', '--', 'a.txt'], ['commit', '--all', '-F', '-', '--only', '--', 'a.txt'], ['commit', '--amend', '-F', '-', '--only', '--', 'a.txt'],
    ['commit', '--no-verify', '-F', '-', '--only', '--', 'a.txt'], ['commit', '-n', '-F', '-', '--only', '--', 'a.txt'], ['commit', '-F', '-', '--only', '--no-verify', '--', 'a.txt'],
    ['commit', '-F', '-', '--only'], ['commit', '-F', '-', '--', 'a.txt'], ['commit', '-m', 'x'], ['commit', '-F', '-', '--only', '--', '-a'], ['commit', '-F', '-', '--only', '--', '../x'],
    ['commit', '-F', '-', '--only', '--', '/etc/passwd'], ['commit', '--fixup', 'HEAD'], ['commit', '--squash', 'HEAD'], ['commit', '--allow-empty', '-m', 'x'],
    ['reset', '--hard', 'HEAD~1'], ['reset', '--hard'], ['reset', '--mixed', 'HEAD~1'], ['reset', '--soft', 'HEAD~2'], ['reset', '--soft', 'HEAD~1'], ['clean', '-fd'], ['clean', '-fdx'],
    ['rebase', 'main'], ['rebase', '-i', 'HEAD~3'], ['filter-branch', '--all'], ['filter-repo'], ['replace', 'a', 'b'], ['update-ref', '-d', 'refs/heads/x'], ['reflog', 'expire', '--all'],
    ['gc', '--prune=now'], ['prune'], ['cherry-pick', 'abc'], ['revert', 'abc'], ['merge', 'main'], ['pull'], ['fetch'], ['checkout', 'main'], ['checkout', '--', '.'], ['restore', '.'],
    ['stash'], ['stash', 'pop'], ['tag', 'v1'], ['branch', '-D', 'x'], ['branch', '-d', 'x'], ['branch', '-m', 'main', 'x'], ['branch', '-f', 'x', 'HEAD'], ['branch', 'x'],
    ['switch', 'main'], ['switch', '-C', 'x'], ['switch', '--force-create', 'x'], ['switch', '-c', 'main'], ['switch', '-c', 'dev'], ['switch', '-c', 'release/2'], ['switch', '-c', 'x', 'y'],
    ['apply', '--cached', '-'], ['apply', '--index', '-'], ['apply', '-3', '-'], ['apply', '-R', 'x.patch'], ['apply', '--reject', '-'], ['apply'],
    ['add', '-A'], ['add', '.'], ['add', '--', '.'], ['add', '--', '-f'], ['add', '--', ':(top)x'], ['add', '--', '../x'], ['add', '-f', '--', 'a'], ['add'],
    ['config', 'user.email', 'x@y'], ['config', '--global', 'user.email', 'x@y'], ['config', '--get', 'credential.helper'], ['config', '--get-all', 'user.email'], ['config', '--unset', 'user.email'], ['config', '--list'],
    ['credential', 'fill'], ['remote', 'add', 'x', 'y'], ['remote', 'set-url', 'origin', 'y'], ['remote', 'remove', 'origin'], ['remote'], ['submodule', 'update'],
    ['symbolic-ref', 'HEAD', 'refs/heads/x'], ['symbolic-ref', '--delete', 'HEAD'], ['symbolic-ref', '-m', 'x', 'HEAD', 'refs/heads/y'],
    ['diff', '--output=/tmp/x'], ['diff', '--output', '/tmp/x'], ['diff', '--ext-diff'], ['diff', '--no-index', 'a', 'b'], ['show', '--output=/tmp/x'], ['log', '--output=/tmp/x'], ['log', '-Ofile'],
    ['-c', 'core.pager=x', 'status'], ['-C', '/', 'status'], ['--git-dir=/x', 'status'], ['--exec-path=/x', 'status'], ['', 'status'], [], ['status\n', '-s'], ['log', 'a\0b'],
  ];
  it.each(HISTORY)('%j', (...args) => { refused(args); });

  it('names history rewriting and credentials plainly', () => {
    expect(refused(['commit', '--amend', '-F', '-', '--only', '--', 'a'])).toBe('history-rewrite');
    expect(refused(['reset', '--hard', 'HEAD~1'])).toBe('history-rewrite');
    expect(refused(['rebase', 'main'])).toBe('history-rewrite');
    expect(refused(['credential', 'fill'])).toBe('credentials');
    expect(refused(['config', '--global', 'credential.helper', 'store'])).toBe('credentials');
  });

  it('only the two identity settings can be read with git config', () => {
    expect(checkShipGitAllowed(['config', '--get', 'user.name']).ok).toBe(true);
    expect(checkShipGitAllowed(['config', '--get', 'user.email']).ok).toBe(true);
  });

  it('an undo and a switch-back are allowed only with the host\'s context', () => {
    expect(refused(['reset', '--soft', 'HEAD~1'])).toBe('needs-context');
    expect(checkShipGitAllowed(['reset', '--soft', 'HEAD~1'], { undoCommit: true }).ok).toBe(true);
    expect(refused(['switch', 'main'])).toBe('not-listed');
    expect(checkShipGitAllowed(['switch', 'main'], { switchBack: true }).ok).toBe(true);
    expect(checkShipGitAllowed(['switch', '-C', 'main'], { switchBack: true }).ok).toBe(false);
    expect(refused(['branch', '-m', 'idx/a', 'feat/b'])).toBe('needs-context');
    expect(checkShipGitAllowed(['branch', '-m', 'idx/a', 'feat/b'], { unpushed: true }).ok).toBe(true);
    expect(checkShipGitAllowed(['branch', '-m', 'idx/a', 'main'], { unpushed: true }).ok).toBe(false);
    expect(checkShipGitAllowed(['branch', '-m', 'main', 'feat/b'], { unpushed: true }).ok).toBe(false);
  });

  it('a branch, path, message or title cannot smuggle a flag or a command (quotes, ;, backticks, $(), leading -, newline)', () => {
    const NASTY = ['x;touch /tmp/pwned', 'x`id`', 'x$(id)', '-x', '--upload-pack=x', 'a\nb', 'a\rb', 'a b', 'a\'b', 'a"b', 'a|b', 'a&b', 'a>b', 'a<b', 'a\\b', 'a:b', 'a?b', 'a*b', 'a[b', 'a~b', 'a^b', '@{u}', 'a..b', 'a//b', '.hidden/x', 'x.lock', 'x/', 'HEAD', ''];
    for (const n of NASTY) {
      refused(['switch', '-c', n]);
      refused(['push', '-u', 'origin', n]);
      refused(['branch', '-m', 'idx/abc', n], { unpushed: true });
    }
    for (const p of ['-x', '--force', ':(glob)*', '../a', '/abs', '', '.', 'a\nb', 'C:\\x']) { refused(['add', '--', p]); refused(['commit', '-F', '-', '--only', '--', p]); }
  });
});

describe('gh allow-list: refused', () => {
  const NO: string[][] = [
    ['auth', 'login'], ['auth', 'status'], ['auth', 'logout'], ['auth', 'refresh'], ['auth', 'token'], ['auth', 'setup-git'], ['config', 'set', 'x', 'y'], ['secret', 'set', 'X'], ['ssh-key', 'add'],
    ['gpg-key', 'add'], ['token'], ['api', 'user'], ['api', '-X', 'DELETE', 'repos/x/y'], ['extension', 'install', 'x'], ['alias', 'set', 'x', 'y'], ['repo', 'clone', 'x/y'], ['repo', 'delete', 'x/y'],
    ['repo', 'view'], ['repo', 'view', '--web'], ['repo', 'view', '--json', 'sshKeys'], ['pr', 'merge', '1'], ['pr', 'close', '1'], ['pr', 'edit', '1', '--title', 'x'], ['pr', 'ready', '1'],
    ['pr', 'comment', '1', '-b', 'x'], ['pr', 'checkout', '1'], ['pr', 'view', '--web'], ['pr', 'view', '1', '--json', 'body'], ['pr', 'checks', '--watch'], ['pr', 'checks', '1', '--json', 'bucket,secret'],
    ['pr', 'create'], ['pr', 'create', '--fill'], ['pr', 'create', '--fill-first'], ['pr', 'create', '--fill-verbose'], ['pr', 'create', '--web', '--base', 'dev', '--head', 'feat/x', '--title', 'T', '--body-file', '-'],
    ['pr', 'create', '--dry-run', '--base', 'dev', '--head', 'feat/x', '--title', 'T', '--body-file', '-'], ['pr', 'create', '--base', 'dev', '--head', 'feat/x', '--title', 'T', '--body-file', 'f.md'],
    ['pr', 'create', '--base', 'dev', '--head', 'feat/x', '--title', 'T', '--body', 'x'], ['pr', 'create', '--base', 'dev', '--head', 'feat/x', '--title', 'T'], ['pr', 'create', '--base', 'dev', '--head', 'main', '--title', 'T', '--body-file', '-'],
    ['pr', 'create', '--base', 'dev', '--head', 'dev', '--title', 'T', '--body-file', '-'], ['pr', 'create', '--base', 'dev', '--head', 'feat/x', '--title', 'T\nU', '--body-file', '-'],
    ['pr', 'create', '--base', '-x', '--head', 'feat/x', '--title', 'T', '--body-file', '-'], ['pr', 'create', '--base', 'dev', '--head', 'feat/x', '--title', '', '--body-file', '-'],
    ['pr', 'create', '--base', 'dev', '--head', 'feat/x', '--title', 'T', '--body-file', '-', '--base', 'main'], ['pr', 'create', '--base', 'dev', '--head', 'feat/x', '--title', 'T', '--body-file', '-', '--assignee', 'me'],
    ['pr', 'create', '--base', 'dev', '--head', 'feat/x', '--title', 'T', '--body-file', '-', '--repo', 'other/repo'], ['run', 'view', '1'], ['run', 'view', '1', '--web'], ['run', 'view', 'abc', '--log-failed'], ['run', 'view', '1', '--log'],
    ['run', 'rerun', '1'], ['run', 'rerun', '1', '--debug'], ['run', 'rerun', 'x', '--failed'], ['run', 'cancel', '1'], ['run', 'delete', '1'], ['workflow', 'run', 'x'], ['release', 'create', 'x'], ['issue', 'create'],
    ['-R', 'x/y', 'pr', 'view'], ['--repo', 'x/y', 'pr', 'view'], ['pr'], [], ['pr\n', 'view'],
  ];
  it.each(NO)('%j', (...args) => { expect(checkShipGhAllowed(args).ok, `gh ${args.join(' ')}`).toBe(false); });

  it('allows exactly the spec\'s read and write shapes', () => {
    const YES: string[][] = [
      ['repo', 'view', '--json', 'nameWithOwner,visibility,defaultBranchRef,url'], ['pr', 'view', '--json', 'number,state,statusCheckRollup,url,isDraft'], ['pr', 'view', '12', '--json', 'number,title,headRefName,headRefOid'],
      ['pr', 'checks', '12', '--json', 'name,state,bucket,link,workflow,startedAt,completedAt'], ['run', 'view', '123', '--log-failed'], ['run', 'rerun', '123', '--failed'],
      ['pr', 'create', '--base', 'dev', '--head', 'feat/IDX-1-x', '--title', 'IDX-1 A title; with "quotes" and $(stuff)', '--body-file', '-'],
      ['pr', 'create', '--base', 'dev', '--head', 'feat/IDX-1-x', '--title', '-looks like a flag', '--body-file', '-', '--draft'],
    ];
    for (const a of YES) expect(checkShipGhAllowed(a).ok, `gh ${a.join(' ')}`).toBe(true);
  });
});

describe('ShipRunner: nothing starts for a refused command, and arguments are never shell text', () => {
  it('a refused command throws before any process starts (no call is made)', async () => {
    const calls: RunCall[] = [];
    const r = new ShipRunner({ onCall: (c) => calls.push(c), ghBinary: () => '/nonexistent/gh' });
    await expect(r.git(tmpdir(), ['push', F, 'origin', 'x'])).rejects.toBeInstanceOf(ShipNotAllowed);
    await expect(r.git(tmpdir(), ['push', '-u', 'origin', 'main'])).rejects.toBeInstanceOf(ShipNotAllowed);
    await expect(r.git(tmpdir(), ['reset', '--hard'])).rejects.toBeInstanceOf(ShipNotAllowed);
    await expect(r.gh(tmpdir(), ['auth', 'login'])).rejects.toBeInstanceOf(ShipNotAllowed);
    await expect(r.gh(tmpdir(), ['auth', 'status'])).rejects.toBeInstanceOf(ShipNotAllowed);
    await expect(r.gh(tmpdir(), ['pr', 'create', '--dry-run'])).rejects.toBeInstanceOf(ShipNotAllowed);
    expect(calls).toEqual([]);
  });

  it('a missing gh is reported as missing, not as a crash', async () => {
    const r = new ShipRunner({ ghBinary: () => '/nonexistent/gh' });
    const res = await r.gh(tmpdir(), ['repo', 'view', '--json', 'url']);
    expect(res.missing).toBe(true);
    expect(res.code).not.toBe(0);
  });

  it('a shell metacharacter in a path is a file name: no command runs', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-run-')));
    const marker = join(dir, 'pwned');
    try {
      const r = new ShipRunner({});
      // Refused by the allow-list, or treated as one literal name; either way the marker is never made.
      const res = await r.git(dir, ['add', '--', `x;touch ${marker}`, `$(touch ${marker})`]).catch((e: unknown) => e);
      expect(existsSync(marker)).toBe(false);
      expect(res).toBeDefined();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('GIT_DIR and friends in the host\'s environment never point a command at another repository', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-run-')));
    try {
      const r = new ShipRunner({ env: { ...process.env, GIT_DIR: '/nonexistent/elsewhere', GIT_WORK_TREE: '/nonexistent', GIT_INDEX_FILE: '/nonexistent/idx' } });
      const res = await r.git(dir, ['rev-parse', '--show-toplevel']);
      expect(res.stderr).not.toContain('elsewhere');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('ship hold: what is held while a fix from failed checks runs (spec 6.5 #2)', () => {
  const HELD = [
    'git push', 'git push origin feat/x', 'git push -u origin HEAD', `git push ${F}`, 'git -C /tmp/x push', 'git -c core.x=y push', 'cd /tmp && git push', 'echo hi; git push', 'echo hi && git push origin x',
    'sudo git push', 'env GIT_SSH=ssh git push', 'bash -c "git push origin x"', "sh -c 'git push'", '/usr/bin/git push', 'git status || git push', 'cat x | git push', '(git push)',
    'gh pr create', 'gh pr create --fill', 'gh pr edit 3 --title x', 'gh pr merge 3 --squash', 'gh pr ready 3', 'gh -R a/b pr merge 3', 'gh --repo a/b pr create', 'GH_TOKEN=x gh pr merge 3', 'bash -c "gh pr merge 3"',
  ];
  const FREE = ['git status', 'git log --oneline', 'git diff', 'git commit -m push', 'git add .', 'git pull', 'gh pr view 3', 'gh pr checks', 'gh pr list', 'gh run view 3', 'gh repo view', 'echo "git is great"', 'ls -la', 'pnpm test', 'git log --grep=push'];
  it.each(HELD)('held: %s', (c) => { expect(shipHeldWrite(c)).not.toBeNull(); expect(shipHoldReason(true, 'Bash', { command: c })).toBe('You asked to review fixes before they are pushed'); });
  it.each(FREE)('not held: %s', (c) => { expect(shipHeldWrite(c)).toBeNull(); expect(shipHoldReason(true, 'Bash', { command: c })).toBeNull(); });
  it('holds nothing when the flag is off, and ignores requests that carry no command', () => {
    expect(shipHoldReason(false, 'Bash', { command: 'git push' })).toBeNull();
    expect(shipHoldReason(true, 'Edit', { file_path: 'x', new_string: 'git push' })).toBeNull();
    expect(commandOf({ command: ['git', 'push'] })).toBe('git push');
    expect(shipHoldReason(true, 'shell', { command: ['git', 'push', 'origin', 'x'] })).not.toBeNull();
    expect(commandOf(null)).toBeNull();
  });
});

describe('the allow-list is one function', () => {
  it('assert and check agree', () => {
    expect(() => assertShipGitAllowed(['status'])).not.toThrow();
    expect(() => assertShipGitAllowed(['push', F])).toThrow(ShipNotAllowed);
    expect(() => assertShipGhAllowed(['pr', 'checks', '1', '--json', 'name'])).not.toThrow();
    expect(() => assertShipGhAllowed(['auth', 'login'])).toThrow(ShipNotAllowed);
  });
});
