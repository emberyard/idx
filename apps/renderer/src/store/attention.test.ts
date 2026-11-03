import { describe, expect, it } from 'vitest';
import { makeSession } from '../test/fixtures';
import { ATTENTION_VISUAL, lookOf } from '../ui/attentionVisual';
import { chatAttention, isLoud, needsYouList } from './attention';
import type { WaitingChat } from './needsYou';

/** ticket 617 / 630: one attention state per chat, one visual per state; only needs_you is loud. */
const s = (status: 'idle' | 'working' | 'done' | 'needs_you' | 'error' = 'idle') => ({ status });
describe('chatAttention', () => {
  it('first match wins: needs_you > running > parked > new_reply > quiet', () => {
    expect(chatAttention({ session: s('needs_you'), waiting: { cause: 'permission', since: 5 }, unread: true, parked: true })).toEqual({ state: 'needs_you', reason: 'approve', since: 5 });
    expect(chatAttention({ session: s('working'), unread: false, parked: false }).state).toBe('running'); // ticket 822: Observer findings (Stuck, Failing) never make a chat needs_you
    expect(chatAttention({ session: s('done'), unread: true, parked: true }).state).toBe('parked');
    expect(chatAttention({ session: s('done'), unread: true, parked: false }).state).toBe('new_reply');
    expect(chatAttention({ session: s('done'), unread: false, parked: false }).state).toBe('quiet');
    expect(chatAttention({ session: s('error'), unread: false, parked: false }).state).toBe('quiet'); // a bare status never counts (needsYou.ts)
  });
  it('only needs_you is loud; only its reasons carry a colour (amber, red for an error)', () => {
    expect(isLoud({ state: 'needs_you' })).toBe(true);
    for (const st of ['running', 'parked', 'new_reply', 'quiet'] as const) {
      expect(isLoud({ state: st })).toBe(false);
      expect(lookOf({ state: st, reason: null }).rail).toBeUndefined();
    }
    // ticket 636: the colours are the attention tokens: amber = attn-needs, red = attn-error (and their text-contrast foregrounds).
    expect(lookOf({ state: 'needs_you', reason: 'error' })).toMatchObject({ rail: 'bg-attn-error', text: 'text-attn-error-foreground' });
    expect(Object.values(ATTENTION_VISUAL.reason).filter((l) => l.rail !== 'bg-attn-error').every((l) => l.rail === 'bg-attn-needs' && l.text === 'text-attn-needs-foreground')).toBe(true);
    expect(lookOf({ state: 'running', reason: null }).glyph).toBe('running'); // a still ring, never the spinner
    expect(lookOf({ state: 'new_reply', reason: null }).glyph).toBe('unread'); // an ink dot, never the green check
  });
});

describe('needsYouList', () => {
  it('waiting chats only, oldest first', () => {
    const a = makeSession({ id: 'a', projectId: 'p' }); const b = makeSession({ id: 'b', projectId: 'p' });
    const w = (session: typeof a, cause: 'question' | 'error', since: number) => ({ session, sessionId: session.id, projectId: 'p', cause, since, requests: [], attention: undefined }) as WaitingChat;
    expect(needsYouList([w(a, 'question', 30), w(b, 'error', 20)]).map((e) => [e.sessionId, e.reason])).toEqual([['b', 'error'], ['a', 'answer']]);
  });
});
