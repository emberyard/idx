import { describe, expect, it } from 'vitest';
import { rowDot } from '../sidebar/rowDot';
import { makeAttention, makePermission, makeProfile, makeSession } from '../test/fixtures';
import { chatAttention } from './attention';
import { waitCauseOf, waitingChats } from './needsYou';
import { isBlocker, turnFor } from './turn';

/*
 * IDX-755: every surface answers "does this chat need me?" with the one rule in store/needsYou.ts. Before, the turn tag (header and row) and
 * the row dot read the raw status, so a status left behind with nothing to act on said Needs you in the header and amber on the row while
 * the Needs you list and every count left it out. This builds the cases that used to disagree and checks the answers are the same set.
 */
const NOW = 1_760_000_000_000;
const sessions = {
  waits: makeSession({ id: 'waits', status: 'needs_you', providerSessionId: 'p' }),
  stale: makeSession({ id: 'stale', status: 'idle', providerSessionId: 'p' }),
  err: makeSession({ id: 'err', status: 'error', providerSessionId: 'p' }),
  seenErr: makeSession({ id: 'seenErr', status: 'error', providerSessionId: 'p' }),
  workingItem: makeSession({ id: 'workingItem', status: 'working', providerSessionId: 'p' }),
  workingAsk: makeSession({ id: 'workingAsk', status: 'working', providerSessionId: 'p' }),
  idle: makeSession({ id: 'idle', status: 'idle', providerSessionId: 'p' }),
};
const st = {
  sessions,
  attention: [
    makeAttention({ sessionId: 'waits', kind: 'permission' }),
    makeAttention({ sessionId: 'err', kind: 'error' }),
    makeAttention({ sessionId: 'workingItem', kind: 'error' }),
  ],
  permissions: { waits: [makePermission({ sessionId: 'waits' })], workingAsk: [makePermission({ sessionId: 'workingAsk' })] },
  pendingArchive: {},
  messages: {},
  profiles: [makeProfile({ id: 'personal' })],
};

describe('IDX-755 / IDX-1159: one answer to "does this chat need me"', () => {
  const listed = new Set(waitingChats(st).map((w) => w.sessionId));
  it('the Needs you list has exactly the chats with something to act on', () => {
    expect([...listed].sort()).toEqual(['err', 'waits', 'workingAsk']);
  });
  it('the turn tag (header, filter, counts) and the row dot agree with the list for every chat', () => {
    for (const s of Object.values(sessions)) {
      const turn = turnFor(st, s, {}, NOW);
      const cause = waitCauseOf(st, s);
      const attn = chatAttention({ session: s, waiting: cause ? { cause, since: 0 } : undefined, unread: false, parked: false });
      const dot = rowDot({ status: s.status, attn, riskGlyph: null, unread: false, startFailed: false, limitTip: undefined, failedLabel: 'x' });
      expect(isBlocker(turn), `turn of ${s.id}`).toBe(listed.has(s.id));
      expect(dot.blocker, `dot of ${s.id}`).toBe(listed.has(s.id));
      expect(attn.state === 'needs_you', `attention of ${s.id}`).toBe(listed.has(s.id));
      if (!listed.has(s.id)) expect(dot.label, `word of ${s.id}`).not.toBe('Needs you');
    }
  });
  it('a dismissed error still shows how the chat ended, quietly', () => {
    const s = sessions.seenErr;
    const dot = rowDot({ status: s.status, attn: chatAttention({ session: s, waiting: undefined, unread: false, parked: false }), riskGlyph: null, unread: false, startFailed: false, limitTip: undefined, failedLabel: 'x' });
    expect(dot).toMatchObject({ kind: 'error', blocker: false });
    expect(turnFor(st, s, {}, NOW)).toMatchObject({ turn: 'idle', cause: 'error' });
  });
});
