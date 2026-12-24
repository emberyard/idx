import type { GitStatus, PrInfo } from '@idx/protocol/schemas';
import { describe, expect, it, vi } from 'vitest';
import { retryCheck } from '../chat/RetryAsk';
import type { HostClient } from '../host/rpc';
import type { IdxStore } from '../store/store';
import { deriveShip } from './model';

/** ticket 1934: newer work than the pull request comes before it. */
const git = (o: Partial<GitStatus>): GitStatus => ({ repo: true, branch: 'feat/x', copy: false, protected: false, defaultBranch: 'main', upstream: 'origin/feat/x', ahead: 0, behind: 0, dirty: 0, lastCommit: { sha: 'abcdef1234567890', subject: 's', pushed: true }, ...o });
const pr = (state: PrInfo['state']): PrInfo => ({ number: 12, state, checks: 'passing', draft: false, url: null });
const at = (g: GitStatus, p: PrInfo) => deriveShip({ git: g, pr: p, checks: [], committedHere: null });

describe('ticket 1934 deriveShip', () => {
  it('clean and pushed: the pull request', () => expect(at(git({}), pr('MERGED'))?.kind).toBe('pr-merged'));
  it('uncommitted: Commit', () => expect(at(git({ dirty: 2 }), pr('MERGED'))).toMatchObject({ kind: 'changed', action: 'commit', note: 'PR #12 merged' }));
  it('unpushed: push', () => expect(at(git({ ahead: 1, lastCommit: { sha: 'abcdef1234567890', subject: 's', pushed: false } }), pr('OPEN'))).toMatchObject({ kind: 'committed', action: 'push-pr' }));
  it('a squash-merged branch with its upstream gone is still merged', () => expect(at(git({ upstream: null, ahead: 3, lastCommit: { sha: 'abcdef1234567890', subject: 's', pushed: false } }), pr('MERGED'))?.kind).toBe('pr-merged'));
});

describe('ticket 1934 retryCheck', () => {
  const msg = (id: string, role: string, ...parts: object[]) => ({ id, role, parts });
  const storeOf = (...messages: object[]) => ({ getState: () => ({ sessions: { s: { projectId: null } }, projects: {}, messages: { s: messages } }) }) as unknown as IdxStore;
  const prompt = msg('p', 'user', { type: 'text', text: 'do it' });
  const changed = [msg('a', 'assistant', { type: 'tool_use' }), msg('c', 'system', { type: 'files_changed', files: [{ path: 'a' }] })];

  it('a turn that did nothing sends at once', () => {
    expect(retryCheck({} as HostClient, storeOf(prompt, msg('a', 'assistant', { type: 'text', text: 'ok' })), 's', 'p')).toBeNull();
    expect(retryCheck({} as HostClient, storeOf(prompt, msg('q', 'user', { type: 'text', text: 'next' }), ...changed), 's', 'p')).toBeNull();
  });
  it('a reply already undone sends without asking', async () => {
    const call = vi.fn().mockResolvedValue({ undo: { undoId: 'u' }, files: [], skipped: [] });
    await expect(retryCheck({ call } as unknown as HostClient, storeOf(prompt, ...changed), 's', 'p')!()).resolves.toBe(true);
    expect(call).toHaveBeenCalledWith('session.snapshotPlan', { sessionId: 's', messageId: 'c' });
  });
  it('a plan that cannot be read sends nothing when the reply changed files', async () => {
    const call = vi.fn().mockRejectedValue(new Error('no'));
    await expect(retryCheck({ call } as unknown as HostClient, storeOf(prompt, ...changed), 's', 'p')!()).resolves.toBe(false);
  });
});
