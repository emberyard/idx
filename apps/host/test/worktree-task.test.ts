import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { WORKTREE_TASK, branchBadgeText, setupCommand } from '@idx/protocol/config-worktree';
import { migrate } from '../src/db/database.js';
import { WorktreeService, assertGitAllowed, type Git } from '../src/worktree/worktree-service.js';
import type { Session } from '@idx/protocol/schemas';

const git = (cwd: string, args: string[]) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
const ident = ['-c', 'user.name=IDX', '-c', 'user.email=idx@localhost'];

function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'idx-wt-'));
  git(dir, ['init', '-b', 'main']);
  git(dir, [...ident, 'commit', '--allow-empty', '-m', 'init']);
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
  const svc = new WorktreeService({
    db, now: () => Date.now(), log: () => undefined, root,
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
  return { svc, root, notes, calls, add, setStatus, db };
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
    const plain = mkdtempSync(join(tmpdir(), 'idx-plain-'));
    const s2 = service(plain);
    s2.add('chat-2');
    await s2.svc.prepare({ id: 'chat-2', projectId: 'p', kind: 'claude' });
    expect(s2.svc.pathFor('chat-2')).toBeNull();
  });

  it('the switch off makes no copy', async () => {
    const project = repo();
    const { svc, add } = service(project, { allows: false });
    add('c');
    await svc.prepare({ id: 'c', projectId: 'p', kind: 'claude' });
    expect(svc.pathFor('c')).toBeNull();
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
