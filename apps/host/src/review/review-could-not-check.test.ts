import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REVIEW } from '@idx/protocol/config-review';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeSessionEnv, type SessionEnv } from '../../test/session-env.js';
import * as gitRead from './git-read.js';

/** IDX-1411: a guard that could not check AFTER repoInfo succeeded is the same "could not check" answer, never a plain error. */
vi.mock('./git-read.js', async (orig) => {
  const real = await orig<typeof import('./git-read.js')>();
  return { ...real, statusEntries: vi.fn(real.statusEntries) };
});

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); await env.sessions.turnSnaps.settled(); env.cleanup(); vi.mocked(gitRead.statusEntries).mockReset(); });

async function repoChat(): Promise<string> {
  env = makeSessionEnv();
  const folder = join(env.root, 'repo');
  mkdirSync(folder);
  const g = (...a: string[]): void => { execFileSync('git', ['-C', folder, ...a], { stdio: 'pipe' }); };
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@e.com'); g('config', 'user.name', 'T'); g('config', 'commit.gpgsign', 'false');
  writeFileSync(join(folder, 'a.txt'), 'one\n');
  g('add', '.'); g('commit', '-q', '-m', 'init');
  writeFileSync(join(folder, 'a.txt'), 'two\n');
  env.projects.create({ path: folder });
  const project = env.projects.list().find((p) => p.path === folder)!;
  return (await env.sessions.create({ projectId: project.id, kind: 'claude' })).id;
}

describe('review: could not check after repoInfo', () => {
  it('changes (since last commit) answers unavailable, not an error', async () => {
    const sid = await repoChat();
    vi.mocked(gitRead.statusEntries).mockRejectedValue(new gitRead.GitCouldNotCheck());
    const r = await env.sessions.review.changes({ sessionId: sid, scope: 'commit' });
    expect(r).toMatchObject({ files: [], source: 'git', unavailable: REVIEW.copy.scopeDisabled.couldNotCheck });
  });

  it('revert (since last commit) answers a conflict with the could-not-check words', async () => {
    const sid = await repoChat();
    vi.mocked(gitRead.statusEntries).mockRejectedValue(new gitRead.GitCouldNotCheck());
    await expect(env.sessions.revert(sid, 'x', 'a.txt', undefined, { scope: 'commit' })).rejects.toMatchObject({ code: RpcErrorCode.Conflict, message: REVIEW.copy.scopeDisabled.couldNotCheck });
  });
});
