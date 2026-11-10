import type { CommitPlan, GitStatus, PrCheck, PrInfo, PrPlan, ReviewGetResult } from '../host/rpc';

/** ticket 1166 (lane E): fixtures of the review-and-ship methods, as the host answers them. */
export const gitClean: GitStatus = { repo: true, branch: 'idx/abc123def456', copy: true, protected: false, defaultBranch: 'main', upstream: null, ahead: 0, behind: 0, dirty: 3, lastCommit: null };
export const gitCommitted: GitStatus = { ...gitClean, dirty: 0, ahead: 1, lastCommit: { sha: 'a1b2c3d4e5f6', subject: 'Add is_sorted helper', pushed: false } };
export const gitPushed: GitStatus = { ...gitClean, dirty: 0, ahead: 0, upstream: 'origin/feat/ABC-12-x', branch: 'feat/ABC-12-x', lastCommit: { sha: 'a1b2c3d4e5f6', subject: 'Add is_sorted helper', pushed: true } };
export const notRepo: GitStatus = { repo: false, branch: '', copy: false, protected: false, defaultBranch: null, upstream: null, ahead: 0, behind: 0, dirty: 0, lastCommit: null };

export const prOpen = (checks: PrInfo['checks']): PrInfo => ({ number: 894, state: 'OPEN', checks, draft: false, url: 'https://github.com/o/r/pull/894' });
export const check = (name: string, bucket: PrCheck['bucket'], run = '1001'): PrCheck => ({
  name, workflow: 'ci', state: bucket === 'pass' ? 'SUCCESS' : bucket === 'fail' ? 'FAILURE' : 'IN_PROGRESS', bucket,
  link: `https://github.com/o/r/actions/runs/${run}/job/1`, startedAt: '2026-11-10T10:00:00Z', completedAt: bucket === 'pending' ? null : '2026-11-10T10:01:05Z',
});
export const nine = (failing: string[], pending = 0): PrCheck[] => [
  ...failing.map((n, i) => check(n, 'fail', String(2000 + i))),
  ...Array.from({ length: pending }, (_, i) => check(`wait-${i}`, 'pending')),
  ...Array.from({ length: 9 - failing.length - pending }, (_, i) => check(`ok-${i}`, 'pass')),
];

export const review = (o: Partial<ReviewGetResult> = {}): ReviewGetResult => ({ accepted: [], comments: [], note: null, fixSends: 0, shipHold: false, ...o });

export const plan = (o: Partial<CommitPlan> = {}): CommitPlan => ({
  files: [
    { path: 'src/sort.py', status: 'modified', add: 18, del: 2, fromChat: true, untracked: false, unreviewed: 0 },
    { path: 'README.md', status: 'modified', add: 3, del: 0, fromChat: true, untracked: false, unreviewed: 2 },
    { path: 'notes.txt', status: 'added', add: 40, del: 0, fromChat: false, untracked: true, unreviewed: 1 },
    { path: '.env', status: 'added', add: 1, del: 0, fromChat: false, untracked: true, unreviewed: 1 },
  ],
  secrets: [{ path: '.env', line: 1, kind: 'GitHub token', match: 'ghp_••••••••••••••••••••' }],
  draft: { subject: 'ABC-12 Add is_sorted helper', body: 'Added the helper.\n\nFiles: 2 (+21 −2)' },
  branch: { name: 'idx/abc123def456', protected: false, suggested: '' },
  otherWriter: null,
  identity: true,
  ...o,
});
export const protectedPlan = (o: Partial<CommitPlan> = {}): CommitPlan => plan({ branch: { name: 'main', protected: true, suggested: 'feat/ABC-12-add-is-sorted-helper' }, ...o });

export const prPlan = (o: Partial<PrPlan> = {}): PrPlan => ({
  repo: 'o/r', visibility: 'private', url: 'file:///scratch/remote.git', base: 'dev', bases: ['dev', 'main'], head: 'feat/ABC-12-x', pushed: false,
  commits: [{ sha: 'a1b2c3d4e5f6', subject: 'ABC-12 Add is_sorted helper' }], title: 'ABC-12 Add is_sorted helper', body: 'Add is_sorted helper\n\nFiles: 2 (+21 −2)', key: 'ABC-12', draft: false, ...o,
});
