import type { GitStatus, PrInfo } from '@idx/protocol/schemas';
import { describe, expect, it } from 'vitest';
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
