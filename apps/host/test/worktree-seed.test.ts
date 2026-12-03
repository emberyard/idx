import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import { migrate } from '../src/db/database.js';
import { seedCopy } from '../src/worktree/copy-seed.js';
import { WorktreeService, type Git } from '../src/worktree/worktree-service.js';
import type { Session } from '@idx/protocol/schemas';

const ident = ['-c', 'user.name=IDX', '-c', 'user.email=idx@localhost'];
const git = (cwd: string, args: string[]) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
const DAY = 24 * 60 * 60 * 1000;

function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'idx-seed-'));
  git(dir, ['init']);
  git(dir, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  git(dir, ['config', 'user.name', 'IDX']);
  git(dir, ['config', 'user.email', 'idx@localhost']);
  git(dir, ['config', 'commit.gpgsign', 'false']);
  git(dir, ['config', 'core.autocrlf', 'false']);
  writeFileSync(join(dir, 'a.txt'), 'a\n');
  git(dir, ['add', 'a.txt']);
  git(dir, [...ident, 'commit', '-m', 'init']);
  return dir;
}

function service(project: string) {
  const root = mkdtempSync(join(tmpdir(), 'idx-data-'));
  const db = new Database(':memory:');
  migrate(db);
  const notes: string[] = [];
  let chats: Array<Pick<Session, 'id' | 'projectId' | 'status'>> = [];
  const gitFn: Git = async (cwd, args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  const used = new Map<string, number>();
  const svc = new WorktreeService({
    db, now: () => Date.now(), log: () => undefined, root,
    lastUsed: (id) => used.get(id) ?? 0,
    allows: () => true,
    projects: { get: () => ({ id: 'p', path: project }) },
    chats: () => chats,
    cwd: (s) => svc.pathFor(s.id) ?? project,
    note: (_id, command, output) => { notes.push(`${command}:${output}`); },
    git: gitFn,
  });
  const add = (id: string, status: Session['status'] = 'idle') => { chats = [...chats, { id, projectId: 'p', status }]; };
  const setStatus = (id: string, status: Session['status']) => { chats = chats.map((c) => c.id === id ? { ...c, status } : c); };
  return { svc, notes, add, setStatus, used };
}

async function copyOf(project: string, id = 'c'): Promise<{ svc: WorktreeService; path: string; notes: string[] }> {
  const { svc, notes, add } = service(project);
  add(id);
  await svc.prepare({ id, projectId: 'p', kind: 'claude' });
  return { svc, path: svc.pathFor(id)!, notes };
}

describe('a copy carries unsaved work', { timeout: 30_000 }, () => {
  it('brings tracked edits, a deletion and an untracked file, and leaves them uncommitted', async () => {
    const project = repo();
    writeFileSync(join(project, 'gone.txt'), 'gone\n');
    git(project, ['add', 'gone.txt']);
    git(project, [...ident, 'commit', '-m', 'add gone']);
    writeFileSync(join(project, 'a.txt'), 'changed\n');
    git(project, ['rm', 'gone.txt']);
    writeFileSync(join(project, 'new.txt'), 'new\n');
    const head = git(project, ['rev-parse', 'HEAD']);
    const { path } = await copyOf(project);
    expect(readFileSync(join(path, 'a.txt'), 'utf8')).toBe('changed\n');
    expect(readFileSync(join(path, 'new.txt'), 'utf8')).toBe('new\n');
    expect(existsSync(join(path, 'gone.txt'))).toBe(false);
    const status = git(path, ['status', '--porcelain']);
    expect(status).toContain('a.txt');
    expect(status).toContain('new.txt');
    expect(status).toContain('gone.txt');
    expect(git(path, ['diff', '--cached', '--name-only']).trim()).toBe('');
    expect(git(path, ['rev-parse', 'HEAD'])).toBe(head);
    expect(git(path, ['log', '-1', '--format=%s']).trim()).toBe('add gone');
  });

  it('copies ignored env files from the default list and leaves installs and lookalikes', async () => {
    const project = repo();
    writeFileSync(join(project, '.gitignore'), '.env\n.env.*\n.environment\nnode_modules\n');
    git(project, ['add', '.gitignore']);
    git(project, [...ident, 'commit', '-m', 'ignore']);
    writeFileSync(join(project, 'a.txt'), 'dirty\n');
    writeFileSync(join(project, 'note.txt'), 'note\n');
    writeFileSync(join(project, '.env'), 'SECRET\n');
    writeFileSync(join(project, '.env.local'), 'LOCAL\n');
    writeFileSync(join(project, '.environment'), 'NO\n');
    mkdirSync(join(project, 'node_modules', 'pkg'), { recursive: true });
    writeFileSync(join(project, 'node_modules', 'pkg', 'index.js'), 'module\n');
    const head = git(project, ['rev-parse', 'HEAD']);
    const { path } = await copyOf(project);
    expect(readFileSync(join(path, '.env'), 'utf8')).toBe('SECRET\n');
    expect(readFileSync(join(path, '.env.local'), 'utf8')).toBe('LOCAL\n');
    expect(readFileSync(join(path, 'note.txt'), 'utf8')).toBe('note\n');
    expect(readFileSync(join(path, 'a.txt'), 'utf8')).toBe('dirty\n');
    expect(existsSync(join(path, '.environment'))).toBe(false);
    expect(existsSync(join(path, 'node_modules'))).toBe(false);
    expect(git(path, ['rev-parse', 'HEAD'])).toBe(head);
    expect(git(path, ['status', '--porcelain'])).toContain('a.txt');
  });

  it('a saved include list replaces the defaults and can name one file inside an install', async () => {
    const project = repo();
    writeFileSync(join(project, '.gitignore'), '.env\nnode_modules\n.idx\n');
    git(project, ['add', '.gitignore']);
    git(project, [...ident, 'commit', '-m', 'ignore']);
    mkdirSync(join(project, '.idx'), { recursive: true });
    writeFileSync(join(project, '.idx', 'copy-include'), 'node_modules/left.js\n');
    mkdirSync(join(project, 'node_modules'), { recursive: true });
    writeFileSync(join(project, 'node_modules', 'left.js'), 'left\n');
    writeFileSync(join(project, 'node_modules', 'other.js'), 'other\n');
    writeFileSync(join(project, '.env'), 'SECRET\n');
    const { path } = await copyOf(project);
    expect(readFileSync(join(path, 'node_modules', 'left.js'), 'utf8')).toBe('left\n');
    expect(existsSync(join(path, 'node_modules', 'other.js'))).toBe(false);
    expect(existsSync(join(path, '.env'))).toBe(false);
    expect(readFileSync(join(path, '.idx', 'copy-include'), 'utf8')).toBe('node_modules/left.js\n');
  });

  it('leaves a file over the size cap and says so, after the smaller tracked edit', async () => {
    const project = repo();
    writeFileSync(join(project, 'a.txt'), '0123456789');
    writeFileSync(join(project, 'big.txt'), 'x'.repeat(200));
    const dest = join(mkdtempSync(join(tmpdir(), 'idx-cap-')), 'copy');
    git(project, ['worktree', 'add', dest, 'HEAD']);
    const report = await seedCopy(async (cwd, args) => git(cwd, [...args]), project, dest, { maxBytes: 30, projectPath: project });
    expect(readFileSync(join(dest, 'a.txt'), 'utf8')).toBe('0123456789');
    expect(existsSync(join(dest, 'big.txt'))).toBe(false);
    expect(report.warning).toBeTruthy();
    expect(git(dest, ['rev-parse', 'HEAD'])).toBe(git(project, ['rev-parse', 'HEAD']));
  });

  it('a worker copy starts from the director branch and its unsaved file, not the project HEAD', async () => {
    const project = repo();
    const { svc, add } = service(project);
    add('director');
    add('worker');
    await svc.prepare({ id: 'director', projectId: 'p', kind: 'claude' });
    const lead = svc.pathFor('director')!;
    writeFileSync(join(lead, 'lead.txt'), 'lead\n');
    git(lead, ['add', 'lead.txt']);
    git(lead, [...ident, 'commit', '-m', 'lead work']);
    writeFileSync(join(lead, 'dirty.txt'), 'dirty\n');
    const leadHead = git(lead, ['rev-parse', 'HEAD']);
    await svc.prepare({ id: 'worker', projectId: 'p', kind: 'claude' }, { fromDir: lead, ownCopy: true });
    const worker = svc.pathFor('worker')!;
    expect(git(worker, ['rev-parse', 'HEAD'])).toBe(leadHead);
    expect(git(worker, ['rev-parse', 'HEAD'])).not.toBe(git(project, ['rev-parse', 'HEAD']));
    expect(readFileSync(join(worker, 'dirty.txt'), 'utf8')).toBe('dirty\n');
    expect(git(worker, ['status', '--porcelain'])).toContain('dirty.txt');
    expect(git(worker, ['log', '-1', '--format=%s']).trim()).toBe('lead work');
    expect(existsSync(join(project, 'lead.txt'))).toBe(false);
    expect(existsSync(join(project, 'dirty.txt'))).toBe(false);
    expect(git(project, ['log', '-1', '--format=%s']).trim()).toBe('init');
  });

  it('ownCopy false makes no copy while the lab is on', async () => {
    const project = repo();
    const { svc, add } = service(project);
    add('c');
    await svc.prepare({ id: 'c', projectId: 'p', kind: 'claude' }, { ownCopy: false });
    expect(svc.pathFor('c')).toBeNull();
  });
});

describe('copies on disk', { timeout: 30_000 }, () => {
  it('lists size and age, and sweep removes only old idle copies', async () => {
    const project = repo();
    writeFileSync(join(project, 'a.txt'), 'hello world\n');
    git(project, ['add', 'a.txt']);
    git(project, [...ident, 'commit', '-m', 'file']);
    const { svc, add, setStatus, used } = service(project);
    for (const id of ['old', 'work', 'recent', 'fresh', 'aged']) add(id);
    for (const id of ['old', 'work', 'recent', 'fresh', 'aged']) await svc.prepare({ id, projectId: 'p', kind: 'claude' });
    mkdirSync(join(svc.pathFor('old')!, 'node_modules'));
    writeFileSync(join(svc.pathFor('old')!, 'node_modules', 'pkg.js'), 'x'.repeat(24));
    const listed = await svc.copies();
    expect(listed.keepDays).toBe(WORKTREE_TASK.keep.defaultDays);
    const old = listed.copies.find((c) => c.sessionId === 'old')!;
    expect(old.totalBytes).toBeGreaterThan(old.bytes);
    expect(old.bytes).toBe(24);
    expect(old.usedAt).toBe(0);
    expect(svc.pathFor('old')).toBeTruthy();
    svc.keepSet(0);
    expect(await svc.sweep()).toBe(0);
    expect(svc.pathFor('old')).toBeTruthy();
    svc.keepSet(1);
    const now = Date.now();
    used.set('old', now - 3 * DAY);
    used.set('work', now - 3 * DAY);
    used.set('recent', now - 60_000);
    setStatus('work', 'working');
    const aged = svc.pathFor('aged')!;
    const then = (now - 3 * DAY) / 1000;
    utimesSync(aged, then, then);
    expect(await svc.sweep()).toBe(2);
    expect(svc.pathFor('old')).toBeNull();
    expect(svc.pathFor('aged')).toBeNull();
    expect(svc.pathFor('work')).toBeTruthy();
    expect(svc.pathFor('recent')).toBeTruthy();
    expect(svc.pathFor('fresh')).toBeTruthy();
  });

  it('remembers the folder choice and writes the include file', () => {
    const project = repo();
    const { svc } = service(project);
    expect(svc.ownsCopy('p')).toBeUndefined();
    expect(svc.choiceGet('p')).toEqual({ mode: 'folder' });
    svc.choiceSet('p', 'folder');
    expect(svc.ownsCopy('p')).toBe(false);
    expect(svc.choiceGet('p')).toEqual({ mode: 'folder' });
    const fresh = svc.includeGet('p');
    expect(fresh.saved).toBe(false);
    expect(fresh.patterns).toEqual([...WORKTREE_TASK.seed.defaults]);
    const saved = svc.includeSet('p', '# keep\nconfig/.env\n');
    expect(saved.patterns).toEqual(['config/.env']);
    expect(readFileSync(join(project, '.idx', 'copy-include'), 'utf8')).toBe('config/.env\n');
    expect(svc.includeGet('p').saved).toBe(true);
    expect(() => svc.includeSet('p', '../etc\n')).toThrow(WORKTREE_TASK.seed.badPattern);
  });
});
