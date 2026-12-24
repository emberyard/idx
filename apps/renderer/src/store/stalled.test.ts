import { describe, expect, it } from 'vitest';
import { makeSession } from '../test/fixtures';
import { waitCauseOf, waitingChats } from './needsYou';
import type { Outgoing } from './outgoing';

/** ticket 1923: what stopped quietly is under Needs you, and does not block the chat. */
const failed: Outgoing = { id: 'o1', text: 'hi', attachments: [], mode: 'send' as never, at: 5, state: 'failed', cli: 'Claude', starting: false };
const sessions = { u: makeSession({ id: 'u', status: 'idle', lastEventAt: 1 }), q: makeSession({ id: 'q', status: 'working', lastEventAt: 100 }) };

describe('stalled chats in Needs you', () => {
  it('lists a message that was not sent and a silent turn', () => {
    const list = waitingChats({ sessions, attention: [], outgoing: { u: [failed] }, quiet: { q: 100 } });
    expect(list.map((w) => [w.sessionId, w.cause])).toEqual([['u', 'unsent'], ['q', 'quiet']]);
    expect(waitCauseOf({ attention: [] }, sessions.u)).toBeNull();
  });
  it('drops the silence as soon as the chat says something, and ignores a copy still on its way', () => {
    expect(waitingChats({ sessions, attention: [], quiet: { q: 99 }, outgoing: { u: [{ ...failed, state: 'sending' }] } })).toEqual([]);
  });
});
