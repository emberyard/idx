import { describe, expect, it } from 'vitest';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { GUARD_COPY, eventAllowed, guardCall } from '../src/phone/guard.js';

/** IDX-1166 lane F: from a phone the Mac refuses everything that commits, pushes, opens a pull request, reverts, accepts or comments. */
const ctx = { folders: async () => [] as string[] };

describe('phone guard: review and ship', () => {
  it('refuses git, revert, accept, undo, comment and PR-writing methods (negative)', async () => {
    const never = [
      'git.status', 'git.commitPlan', 'git.commit', 'git.undoCommit', 'git.renameBranch',
      'pr.plan', 'pr.create', 'pr.rerunFailed', 'pr.shipHold',
      'session.revert', 'session.revertUndo', 'session.snapshotRestore', 'session.snapshotUndo',
      'review.accept', 'review.comment', 'review.sendComments', 'session.changes',
    ];
    for (const m of never) expect(await guardCall(m, { sessionId: 's' }, ctx), m).toEqual({ ok: false, message: GUARD_COPY.method });
  });
  it('allows the reads and the one send, and tells the phone about pr events', async () => {
    for (const m of ['pr.status', 'pr.checks', 'pr.failureReport', 'review.get', 'pr.sendFailure']) expect(await guardCall(m, { sessionId: 's' }, ctx), m).toMatchObject({ ok: true });
    expect(eventAllowed('pr')).toBe(true);
    expect(PHONE_REMOTE.methods.filter((m) => m.startsWith('git.'))).toEqual([]);
  });
});
