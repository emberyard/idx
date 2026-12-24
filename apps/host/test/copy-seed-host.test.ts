import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { startHost, type RunningHost } from '../src/start-host.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';

const ident = ['-c', 'user.name=IDX', '-c', 'user.email=idx@localhost'];
const git = (cwd: string, args: string[]) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });

function worktreePath(repo: string, branch: string): string {
  const blocks = git(repo, ['worktree', 'list', '--porcelain']).split('\n\n');
  for (const block of blocks) {
    if (!block.includes(`branch refs/heads/${branch}`)) continue;
    const line = block.split('\n').find((l) => l.startsWith('worktree '));
    if (line) return line.slice('worktree '.length);
  }
  throw new Error(`no worktree for ${branch}`);
}

/** A throwaway host and a throwaway git project. Nothing here touches the installed app or its data. */
describe('a host copies unsaved work into a new chat', { timeout: 60_000 }, () => {
  let host: RunningHost | undefined;
  let app: RpcClient | undefined;
  let dataDir = '';
  let project = '';

  afterEach(async () => {
    app?.close?.();
    await host?.close();
    host = undefined;
    app = undefined;
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
    if (project) rmSync(project, { recursive: true, force: true });
  });

  it('seeds the chat from the working tree, and a worker from the director, through the real host', async () => {
    dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-copy-host-')));
    project = mkdtempSync(join(tmpdir(), 'idx-copy-proj-'));
    git(project, ['init']);
    git(project, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
    for (const [k, v] of [['user.name', 'IDX'], ['user.email', 'idx@localhost'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']] as const) git(project, ['config', k, v]);
    writeFileSync(join(project, 'a.txt'), 'a\n');
    git(project, ['add', 'a.txt']);
    git(project, [...ident, 'commit', '-m', 'init']);
    writeFileSync(join(project, '.gitignore'), '.env\nnode_modules\n');
    git(project, ['add', '.gitignore']);
    git(project, [...ident, 'commit', '-m', 'ignore']);
    writeFileSync(join(project, 'a.txt'), 'UNCOMMITTED\n');
    writeFileSync(join(project, 'note.txt'), 'note\n');
    writeFileSync(join(project, '.env'), 'SECRET\n');
    mkdirSync(join(project, 'node_modules', 'pkg'), { recursive: true });
    writeFileSync(join(project, 'node_modules', 'pkg', 'index.js'), 'skip\n');
    const projectHead = git(project, ['rev-parse', 'HEAD']);

    host = await startHost({ dataDir, port: 0, eagerResume: 0, insecureSecrets: true, log: () => undefined, drivers: { claude: (id) => new FakeDriver(id) } });
    app = createRpcClient(new WebSocket(host.url));
    await app.ready;
    const created = await app.call('project.create', { path: project });
    const director = await app.call('session.create', { projectId: created.id, kind: 'claude', ownCopy: true });
    const status = await app.call('git.status', { sessionId: director.id });
    expect(status.copy).toBe(true);
    const copy = worktreePath(project, status.branch);
    // ticket 1925: `@` lists the chat's own copy, through the host's real file guard.
    await expect(app.call('files.tree', { root: copy, dir: '', depth: 1 })).resolves.toMatchObject({ entries: expect.any(Array) });
    expect(readFileSync(join(copy, 'a.txt'), 'utf8')).toBe('UNCOMMITTED\n');
    expect(readFileSync(join(copy, 'note.txt'), 'utf8')).toBe('note\n');
    expect(readFileSync(join(copy, '.env'), 'utf8')).toBe('SECRET\n');
    expect(existsSync(join(copy, 'node_modules'))).toBe(false);
    expect(git(copy, ['rev-parse', 'HEAD'])).toBe(projectHead);
    expect(git(copy, ['status', '--porcelain'])).toContain('a.txt');
    expect(git(copy, ['diff', '--cached', '--name-only']).trim()).toBe('');

    writeFileSync(join(copy, 'lead.txt'), 'lead\n');
    git(copy, ['add', 'lead.txt']);
    git(copy, [...ident, 'commit', '-m', 'lead work']);
    writeFileSync(join(copy, 'dirty.txt'), 'dirty\n');
    const leadHead = git(copy, ['rev-parse', 'HEAD']);
    await app.call('worktree.choiceSet', { projectId: created.id, mode: 'folder' });
    const worker = await app.call('session.create', { projectId: created.id, kind: 'claude', copyFromSessionId: director.id });
    const workerStatus = await app.call('git.status', { sessionId: worker.id });
    expect(workerStatus.copy).toBe(true);
    const workerCopy = worktreePath(project, workerStatus.branch);
    expect(git(workerCopy, ['rev-parse', 'HEAD'])).toBe(leadHead);
    expect(leadHead).not.toBe(projectHead);
    expect(readFileSync(join(workerCopy, 'dirty.txt'), 'utf8')).toBe('dirty\n');
    expect(readFileSync(join(workerCopy, '.env'), 'utf8')).toBe('SECRET\n');
    expect(readFileSync(join(workerCopy, 'a.txt'), 'utf8')).toBe('UNCOMMITTED\n');
    expect(existsSync(join(workerCopy, 'node_modules'))).toBe(false);
    expect(git(workerCopy, ['log', '-1', '--format=%s']).trim()).toBe('lead work');
    expect(existsSync(join(project, 'lead.txt'))).toBe(false);
    expect(git(project, ['log', '-1', '--format=%s']).trim()).toBe('ignore');

    const folder = await app.call('session.create', { projectId: created.id, kind: 'claude' });
    expect((await app.call('git.status', { sessionId: folder.id })).copy).toBe(false);
    const listed = await app.call('worktree.includeGet', { projectId: created.id });
    expect(listed.saved).toBe(false);
    expect(listed.patterns).toEqual(['.env', '.env.*']);
    const saved = await app.call('worktree.includeSet', { projectId: created.id, text: 'config/.env\n' });
    expect(saved.patterns).toEqual(['config/.env']);
    expect(readFileSync(join(project, '.idx', 'copy-include'), 'utf8')).toBe('config/.env\n');
    const copies = await app.call('worktree.copies', {});
    expect(copies.keepDays).toBe(14);
    expect(copies.copies.map((c) => c.sessionId).sort()).toEqual([director.id, worker.id].sort());
    expect(copies.copies.every((c) => (c.totalBytes ?? 0) > 0)).toBe(true);
  });
});
