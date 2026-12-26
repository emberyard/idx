import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { WORKTREE_TASK, branchBadgeText, byteText, copyIsIdle, resolvePrompt, setupCommand } from '@idx/protocol/config-worktree';
import { migrate } from '../src/db/database.js';
import { WorktreeService, assertGitAllowed, type Git } from '../src/worktree/worktree-service.js';
import type { Session } from '@idx/protocol/schemas';

const git = (cwd: string, args: string[]) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
const ident = ['-c', 'user.name=IDX', '-c', 'user.email=idx@localhost'];

/** A repo whose branch, identity and conflict style do not depend on the machine's git config. */
function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'idx-wt-'));
  git(dir, ['init']);
  git(dir, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  git(dir, ['config', 'user.name', 'IDX']);
  git(dir, ['config', 'user.email', 'idx@localhost']);
  git(dir, ['config', 'init.defaultBranch', 'main']);
  git(dir, ['config', 'commit.gpgsign', 'false']);
  git(dir, ['config', 'merge.conflictStyle', 'merge']);
  git(dir, ['config', 'core.autocrlf', 'false']);
  git(dir, ['commit', '--allow-empty', '-m', 'init']);
  return dir;
}

function service(project: string, opts: { allows?: boolean; status?: Session['status']; notes?: string[] } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'idx-data-'));
  const db = new Database(':memory:');
  migrate(db);
  const notes: string[] = opts.notes ?? [];
  let chats: Array<Pick<Session, 'id' | 'projectId' | 'status'>> = [];
  const calls: string[][] = [];
  const gitFn: Git = async (cwd, args) => {
    calls.push([...args]);
    return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  };
  const used = new Map<string, number>();
  const svc = new WorktreeService({
    db, now: () => Date.now(), log: () => undefined, root,
    lastUsed: (id) => used.get(id) ?? 0,
    allows: () => opts.allows !== false,
    projects: { get: () => ({ id: 'p', path: project }) },
    chats: () => chats,
    cwd: (s) => svc.pathFor(s.id) ?? project,
    note: (_id, command, output, failed) => { notes.push(`${failed ? 'fail' : 'ok'}:${command}:${output}`); },
    git: gitFn,
  });
  const add = (id: string, status: Session['status'] = opts.status ?? 'idle') => {
    chats = [...chats, { id, projectId: 'p', status }];
  };
  const setStatus = (id: string, status: Session['status']) => { chats = chats.map((c) => c.id === id ? { ...c, status } : c); };
  return { svc, root, notes, calls, add, setStatus, db, used };
}

const dirs: string[] = [];
afterEach(() => { /* temp dirs are left for the OS; tests use mkdtemp */ void dirs; });

describe('setup command shape', () => {
  it('keeps one line and refuses a second', () => {
    expect(setupCommand('  pnpm install  ')).toEqual({ ok: true, command: 'pnpm install' });
    expect(setupCommand('')).toEqual({ ok: true, command: '' });
    expect(setupCommand('a\nb').ok).toBe(false);
  });
  it('formats the badge', () => {
    expect(branchBadgeText({ branch: 'feature', dirty: true, ahead: 2, behind: 0 })).toBe('feature · unsaved · 2 ahead');
  });
});

describe('git is not allowed to destroy a branch', () => {
  it('refuses branch -D, reset, clean and an unchecked worktree remove', () => {
    expect(() => assertGitAllowed(['branch', '-D', 'feature'], false)).toThrow(/branch/);
    expect(() => assertGitAllowed(['reset', '--hard'], false)).toThrow(/reset/);
    expect(() => assertGitAllowed(['clean', '-fd'], false)).toThrow(/clean/);
    expect(() => assertGitAllowed(['push', '--force'], false)).toThrow(/push/);
    expect(() => assertGitAllowed(['worktree', 'remove', '/tmp/x'], false)).toThrow(/safe-delete/);
    expect(() => assertGitAllowed(['worktree', 'remove', '/tmp/x'], true)).not.toThrow();
    expect(() => assertGitAllowed(['status', '--porcelain'], false)).not.toThrow();
  });
});

describe('copies, badge, setup and safe delete', { timeout: 30_000 }, () => {
  it('a new chat in a git repo gets a worktree and a badge; a plain folder does not', async () => {
    const project = repo();
    const { svc, root, add } = service(project);
    add('chat-1');
    await svc.prepare({ id: 'chat-1', projectId: 'p', kind: 'claude' });
    const path = svc.pathFor('chat-1')!;
    expect(path.startsWith(join(root, 'chat-copies'))).toBe(true);
    expect(existsSync(join(path, '.git'))).toBe(true);
    expect(git(project, ['branch', '--list', 'idx/chat1'])).toContain('idx/chat1');
    const badges = await svc.badges(['chat-1']);
    expect(badges.badges[0]).toMatchObject({ branch: 'idx/chat1', worktree: true, dirty: false, copy: true });
    expect(svc.inProjectFolder('chat-1')).toBe(false);
    const plain = mkdtempSync(join(tmpdir(), 'idx-plain-'));
    const s2 = service(plain);
    s2.add('chat-2');
    await s2.svc.prepare({ id: 'chat-2', projectId: 'p', kind: 'claude' });
    expect(s2.svc.pathFor('chat-2')).toBeNull();
    expect(s2.svc.inProjectFolder('chat-2')).toBe(true);
  });

  it('a git project with no commit yet works in the project folder', async () => {
    const project = mkdtempSync(join(tmpdir(), 'idx-empty-'));
    git(project, ['init']);
    git(project, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
    const { svc, add } = service(project);
    add('chat-empty');
    await svc.prepare({ id: 'chat-empty', projectId: 'p', kind: 'claude' });
    expect(svc.pathFor('chat-empty')).toBeNull();
    expect(svc.inProjectFolder('chat-empty')).toBe(true);
  });

  it('a hand-over keeps the earlier chat\'s folder and does not delete it while the new chat still uses it', async () => {
    const project = repo();
    const { svc, add } = service(project);
    add('chat-1');
    await svc.prepare({ id: 'chat-1', projectId: 'p', kind: 'claude' });
    const path = svc.pathFor('chat-1')!;
    writeFileSync(join(path, 'notes.txt'), 'KITE\n');
    add('chat-2');
    await svc.prepare({ id: 'chat-2', projectId: 'p', kind: 'grok' }, 'chat-1');
    expect(svc.pathFor('chat-2')).toBe(path);
    expect(readFileSync(join(svc.pathFor('chat-2')!, 'notes.txt'), 'utf8')).toBe('KITE\n');
    expect(git(project, ['worktree', 'list'])).toContain(path);
    await svc.remove('chat-1');
    expect(existsSync(path)).toBe(true);
    expect(svc.pathFor('chat-2')).toBe(path);
    await svc.remove('chat-2');
    expect(existsSync(path)).toBe(false);
  });

  it('the switch off makes no copy', async () => {
    const project = repo();
    const { svc, add } = service(project, { allows: false });
    add('c');
    await svc.prepare({ id: 'c', projectId: 'p', kind: 'claude' });
    expect(svc.pathFor('c')).toBeNull();
    expect(svc.inProjectFolder('c')).toBe(false);
  });

  it('a non-default branch in the project folder shows a badge without a copy', async () => {
    const project = repo();
    git(project, ['checkout', '-b', 'feature']);
    writeFileSync(join(project, 'note.txt'), 'x');
    const { svc, add } = service(project);
    add('c');
    const badges = await svc.badges(['c']);
    expect(badges.badges[0]).toMatchObject({ branch: 'feature', worktree: false, dirty: true, copy: false, ahead: null });
  });

  it('runs the setup command once in the new copy and notes a failure without throwing', async () => {
    const project = repo();
    const { svc, notes, add } = service(project);
    add('c');
    svc.setupSet('p', 'echo hello-setup');
    await svc.prepare({ id: 'c', projectId: 'p', kind: 'claude' });
    await svc.maybeSetup({ id: 'c', projectId: 'p' });
    expect(notes.some((n) => n.startsWith('ok:echo hello-setup') && n.includes('hello-setup'))).toBe(true);
    const before = notes.length;
    await svc.maybeSetup({ id: 'c', projectId: 'p' });
    expect(notes.length).toBe(before);
    const { svc: s2, notes: n2, add: add2 } = service(project);
    add2('d');
    s2.setupSet('p', 'exit 3');
    await s2.prepare({ id: 'd', projectId: 'p', kind: 'claude' });
    await s2.maybeSetup({ id: 'd', projectId: 'p' });
    expect(n2.some((n) => n.startsWith('fail:exit 3'))).toBe(true);
    expect(s2.pathFor('d')).toBeTruthy();
  });

  it('remove lists unsaved and unpushed work, saves it, keeps the branch, and undo puts the copy back', async () => {
    const project = repo();
    const { svc, add, calls } = service(project);
    add('c');
    await svc.prepare({ id: 'c', projectId: 'p', kind: 'claude' });
    const path = svc.pathFor('c')!;
    writeFileSync(join(path, 'new.txt'), 'kept');
    execFileSync('git', ['-C', path, ...ident, 'commit', '--allow-empty', '-m', 'local only']);
    const preview = await svc.preview('c');
    expect(preview.dirtyLines.some((l) => l.includes('new.txt'))).toBe(true);
    expect(preview.unpushed.some((l) => l.includes('local only'))).toBe(true);
    expect(preview.working).toBe(false);
    const removed = await svc.remove('c');
    expect(svc.pathFor('c')).toBeNull();
    expect(existsSync(path)).toBe(false);
    expect(git(project, ['branch', '--list', removed.branch])).toContain(removed.branch);
    expect(git(project, ['log', removed.branch, '-1', '--format=%s'])).toContain(WORKTREE_TASK.wipMessage);
    expect(git(project, ['show', `${removed.branch}:new.txt`])).toBe('kept');
    expect(calls.some((a) => a.includes('-D') || a[0] === 'reset' || a[0] === 'clean' || a[0] === 'push')).toBe(false);
    const back = await svc.undo(removed.undoId);
    expect(back.restored).toBe(true);
    expect(readFileSync(join(path, 'new.txt'), 'utf8')).toBe('kept');
    expect(svc.pathFor('c')).toBe(path);
  });

  it('refuses to remove a copy while a chat in it is working, and does not delete the branch', async () => {
    const project = repo();
    const { svc, add, setStatus } = service(project);
    add('c');
    await svc.prepare({ id: 'c', projectId: 'p', kind: 'claude' });
    const path = svc.pathFor('c')!;
    setStatus('c', 'working');
    const preview = await svc.preview('c');
    expect(preview.working).toBe(true);
    await expect(svc.remove('c')).rejects.toThrow(/working/);
    expect(existsSync(path)).toBe(true);
    expect(git(project, ['branch', '--list', 'idx/c'])).toContain('idx/c');
  });

  it('reuses a badge read inside the cache window', async () => {
    const project = repo();
    git(project, ['checkout', '-b', 'feature']);
    let n = 0;
    const { svc, add } = service(project);
    const inner = svc as unknown as { git: Git };
    const orig = inner.git;
    inner.git = async (cwd, args, allow) => { if (args[0] === 'status') n += 1; return orig(cwd, args, allow); };
    add('c');
    await svc.badges(['c']);
    await svc.badges(['c']);
    expect(n).toBe(1);
  });
});

describe('ticket 804 conflicts and reclaim', () => {
  it('builds a prompt that names the files and asks to keep both intents', () => {
    const text = resolvePrompt([{ path: 'src/a.ts', markers: 2 }]);
    expect(text).toContain('src/a.ts');
    expect(text).toContain('2 conflict markers');
    expect(text).toContain('Fix the clashes, keep both changes, run the tests.');
    expect(byteText(1536)).toBe('1.5 KB');
    expect(copyIsIdle(0, 10)).toBe(true);
    expect(copyIsIdle(Date.now(), Date.now())).toBe(false);
  });

  it('a merge conflict lists the file and the marker count', async () => {
    const project = repo();
    writeFileSync(join(project, 'a.txt'), 'base\n');
    git(project, [...ident, 'add', 'a.txt']);
    git(project, [...ident, 'commit', '-m', 'file']);
    const { svc, add } = service(project);
    add('c');
    await svc.prepare({ id: 'c', projectId: 'p', kind: 'claude' });
    const copy = svc.pathFor('c')!;
    writeFileSync(join(copy, 'a.txt'), 'copy\n');
    git(copy, [...ident, 'add', 'a.txt']);
    git(copy, [...ident, 'commit', '-m', 'copy']);
    writeFileSync(join(project, 'a.txt'), 'main\n');
    git(project, [...ident, 'add', 'a.txt']);
    git(project, [...ident, 'commit', '-m', 'main']);
    let failed = false;
    try { git(copy, ['merge', 'main']); } catch { failed = true; }
    expect(failed).toBe(true);
    const porcelain = git(copy, ['status', '--porcelain']);
    expect(porcelain.split('\n').some((line) => line.startsWith('UU '))).toBe(true);
    const found = await svc.conflicts('c');
    expect(found.files).toEqual([{ path: 'a.txt', markers: 1 }]);
    expect(found.prompt).toContain('Fix the clashes, keep both changes, run the tests.');
  });

  it('reclaim deletes only install and build folders, and only when the confirm lists them', async () => {
    const project = repo();
    const { svc, add, used } = service(project);
    add('c');
    await svc.prepare({ id: 'c', projectId: 'p', kind: 'claude' });
    const copy = svc.pathFor('c')!;
    mkdirSync(join(copy, 'node_modules', 'pkg'), { recursive: true });
    writeFileSync(join(copy, 'node_modules', 'pkg', 'index.js'), 'x'.repeat(20));
    mkdirSync(join(copy, 'dist'), { recursive: true });
    writeFileSync(join(copy, 'dist', 'out.js'), 'yyyy');
    writeFileSync(join(copy, 'src-note.txt'), 'keep me');
    used.set('c', Date.now());
    expect((await svc.copies()).copies[0]?.idle).toBe(false);
    await expect(svc.reclaim('c', ['node_modules', 'dist'])).rejects.toThrow(/recently/);
    expect(existsSync(join(copy, 'node_modules'))).toBe(true);
    used.set('c', Date.now() - (WORKTREE_TASK.idleDays + 1) * 24 * 60 * 60 * 1000);
    const row = (await svc.copies()).copies[0]!;
    expect(row.idle).toBe(true);
    expect(row.bytes).toBe(24);
    expect(row.paths.sort()).toEqual(['dist', 'node_modules']);
    await expect(svc.reclaim('c', ['node_modules'])).rejects.toThrow(/changed/);
    expect(existsSync(join(copy, 'node_modules'))).toBe(true);
    const done = await svc.reclaim('c', row.paths);
    expect(done.freed).toBe(24);
    expect(existsSync(join(copy, 'node_modules'))).toBe(false);
    expect(existsSync(join(copy, 'dist'))).toBe(false);
    expect(readFileSync(join(copy, 'src-note.txt'), 'utf8')).toBe('keep me');
    expect(existsSync(join(copy, '.git'))).toBe(true);
  });
});
