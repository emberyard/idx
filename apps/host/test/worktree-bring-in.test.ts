import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import { migrate } from '../src/db/database.js';
import { WorktreeService } from '../src/worktree/worktree-service.js';

const W = WORKTREE_TASK;
const git = (cwd: string, args: string[]): string => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });

/** A project on a branch of its own (a lead's copy), with one tracked file; a worker copy is made from it. */
function rig() {
  const project = mkdtempSync(join(tmpdir(), 'idx-bring-'));
  git(project, ['init']);
  git(project, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  for (const [k, v] of [['user.name', 'IDX'], ['user.email', 'idx@localhost'], ['commit.gpgsign', 'false'], ['merge.conflictStyle', 'merge'], ['core.autocrlf', 'false']] as const) git(project, ['config', k, v]);
  writeFileSync(join(project, 'a.txt'), 'one\n');
  git(project, ['add', '-A']);
  git(project, ['commit', '-m', 'init']);
  git(project, ['switch', '-c', 'idx/lead']);
  const db = new Database(':memory:');
  migrate(db);
  const svc: WorktreeService = new WorktreeService({
    db, now: () => Date.now(), log: () => undefined, root: mkdtempSync(join(tmpdir(), 'idx-data-')), allows: () => true,
    projects: { get: () => ({ id: 'p', path: project }) }, chats: () => [], cwd: (s) => svc.pathFor(s.id) ?? project, note: () => undefined,
  });
  return { project, svc, copyOf: async (id: string) => { await svc.prepare({ id, projectId: 'p', kind: 'claude' }); return svc.pathFor(id)!; } };
}

describe('a worker finishes with work in its own copy (card counts)', () => {
  it('a new untracked file counts: the unsaved work is committed onto the worker branch, and the file is named', async () => {
    const h = rig();
    const copy = await h.copyOf('w1');
    writeFileSync(join(copy, 'hello-1.txt'), 'hello\n');
    const info = await h.svc.seal('w1', h.project);
    expect(info?.files).toEqual([{ path: 'hello-1.txt', status: 'added' }]);
    expect(git(copy, ['status', '--porcelain']).trim()).toBe('');
    expect(git(copy, ['log', '-1', '--format=%s'])).toContain(W.wipMessage);
    expect(git(h.project, ['rev-parse', info!.base]).trim()).toBe(git(h.project, ['rev-parse', 'idx/lead']).trim());
  });
  it('edits and new files are listed; nothing changed lists nothing; a chat without a copy is null', async () => {
    const h = rig();
    const copy = await h.copyOf('w1');
    writeFileSync(join(copy, 'a.txt'), 'one\ntwo\n');
    writeFileSync(join(copy, 'b.txt'), 'b\n');
    const info = await h.svc.seal('w1', h.project);
    expect(info?.files.map((f) => `${f.status}:${f.path}`).sort()).toEqual(['added:b.txt', 'modified:a.txt']);
    const h2 = rig();
    await h2.copyOf('w2');
    expect((await h2.svc.seal('w2', h2.project))?.files).toEqual([]);
    expect(await h2.svc.seal('nobody', h2.project)).toBeNull();
  });
});

describe('Bring changes in', () => {
  it('merges the worker branch into the lead folder, pushes nothing, removes the copy and keeps the branch', async () => {
    const h = rig();
    const copy = await h.copyOf('w1');
    writeFileSync(join(copy, 'hello-1.txt'), 'hello\n');
    const out = await h.svc.bringIn('w1', h.project);
    expect(out).toMatchObject({ ok: true, files: ['hello-1.txt'], alreadyIn: false, copyRemoved: true });
    expect(existsSync(join(h.project, 'hello-1.txt'))).toBe(true);
    expect(git(h.project, ['rev-parse', '--abbrev-ref', 'HEAD']).trim()).toBe('idx/lead');
    expect(existsSync(copy)).toBe(false);
    expect(h.svc.pathFor('w1')).toBeNull();
    expect(git(h.project, ['branch', '--list']).split('\n').some((l) => l.includes('idx/') && !l.includes('lead'))).toBe(true);
    expect(git(h.project, ['remote']).trim()).toBe('');
  });

  it('a merge conflict is aborted: nothing half merged, the lead file is as it was, the conflicting files are named, the copy stays', async () => {
    const h = rig();
    const copy = await h.copyOf('w1');
    writeFileSync(join(copy, 'a.txt'), 'worker\n');
    writeFileSync(join(copy, 'new.txt'), 'n\n');
    writeFileSync(join(h.project, 'a.txt'), 'lead\n');
    git(h.project, ['commit', '-am', 'lead edit']);
    const before = git(h.project, ['rev-parse', 'HEAD']);
    const out = await h.svc.bringIn('w1', h.project);
    expect(out).toMatchObject({ ok: false, reason: 'conflict', files: ['a.txt'] });
    expect(git(h.project, ['rev-parse', 'HEAD'])).toBe(before);
    expect(git(h.project, ['status', '--porcelain']).trim()).toBe('');
    expect(existsSync(join(h.project, '.git', 'MERGE_HEAD'))).toBe(false);
    expect(existsSync(join(h.project, 'new.txt'))).toBe(false);
    expect(existsSync(copy)).toBe(true);
    expect(out.ok ? '' : out.message).toContain('a.txt');
  });

  it('unsaved lead work on a file the worker changed stops it before git does, names the file and changes nothing', async () => {
    const h = rig();
    const copy = await h.copyOf('w1');
    writeFileSync(join(copy, 'a.txt'), 'worker\n');
    writeFileSync(join(h.project, 'a.txt'), 'unsaved lead edit\n');
    const out = await h.svc.bringIn('w1', h.project);
    expect(out).toMatchObject({ ok: false, reason: 'dirty', files: ['a.txt'] });
    expect(git(h.project, ['status', '--porcelain']).trim()).toBe('M a.txt');
    expect(existsSync(copy)).toBe(true);
  });

  it('unsaved lead work on other files is left alone', async () => {
    const h = rig();
    const copy = await h.copyOf('w1');
    writeFileSync(join(copy, 'b.txt'), 'b\n');
    writeFileSync(join(h.project, 'a.txt'), 'unsaved lead edit\n');
    expect(await h.svc.bringIn('w1', h.project)).toMatchObject({ ok: true, files: ['b.txt'] });
    expect(git(h.project, ['status', '--porcelain']).trim()).toBe('M a.txt');
  });

  it('offers unsaved apply on a protected branch and writes nothing until asked', async () => {
    const h = rig();
    const copy = await h.copyOf('w1');
    writeFileSync(join(copy, 'b.txt'), 'b\n');
    git(h.project, ['switch', 'main']);
    const head = git(h.project, ['rev-parse', 'HEAD']);
    const offer = await h.svc.bringIn('w1', h.project);
    expect(offer).toMatchObject({ ok: false, reason: 'protected', offerUncommitted: true });
    expect(offer.ok ? [] : offer.files).toContain('b.txt');
    expect(existsSync(join(h.project, 'b.txt'))).toBe(false);
    expect(git(h.project, ['rev-parse', 'HEAD'])).toBe(head);
    expect(git(h.project, ['rev-parse', '--abbrev-ref', 'HEAD']).trim()).toBe('main');
    const applied = await h.svc.bringIn('w1', h.project, { asUncommitted: true });
    expect(applied).toMatchObject({ ok: true, uncommitted: true, files: ['b.txt'] });
    expect(readFileSync(join(h.project, 'b.txt'), 'utf8')).toBe('b\n');
    expect(git(h.project, ['status', '--porcelain'])).toContain('b.txt');
    expect(git(h.project, ['rev-parse', 'HEAD'])).toBe(head);
    expect(git(h.project, ['log', '-1', '--format=%s']).trim()).toBe('init');
    expect(git(h.project, ['rev-parse', '--abbrev-ref', 'HEAD']).trim()).toBe('main');
    expect(existsSync(copy)).toBe(false);
    expect(await h.svc.bringIn('nobody', h.project)).toMatchObject({ ok: false, reason: 'nowork' });
  });
});
