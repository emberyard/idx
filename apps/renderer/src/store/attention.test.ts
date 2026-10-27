import { describe, expect, it } from 'vitest';
import { makeSession } from '../test/fixtures';
import { ATTENTION_VISUAL, lookOf } from '../ui/attentionVisual';
import { chatAttention, isLoud, needsYouList } from './attention';
import type { WaitingChat } from './needsYou';
import type { Finding } from './observer';

/** ticket 617 / 630: one attention state per chat, one visual per state; only needs_you is loud. */
const s = (status: 'idle' | 'working' | 'done' | 'needs_you' | 'error' = 'idle') => ({ status });
describe('chatAttention', () => {
  it('first match wins: needs_you > running > parked > new_reply > quiet', () => {
    expect(chatAttention({ session: s('needs_you'), waiting: { cause: 'permission', since: 5 }, unread: true, parked: true })).toEqual({ state: 'needs_you', reason: 'approve', since: 5 });
    expect(chatAttention({ session: s('working'), finding: { rule: 'stuck', from: 9 }, unread: false, parked: false })).toEqual({ state: 'needs_you', reason: 'stuck', since: 9 });
    expect(chatAttention({ session: s('working'), finding: { rule: 'loop', from: 9 }, unread: false, parked: false }).reason).toBe('failing');
    expect(chatAttention({ session: s('working'), finding: { rule: 'over', from: 9 }, unread: false, parked: false }).state).toBe('running'); // Over is not a blocker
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
  it('waiting chats plus Stuck / Failing ones (not twice, not Over, not archived), oldest first', () => {
    const a = makeSession({ id: 'a', projectId: 'p' }); const b = makeSession({ id: 'b', projectId: 'p' }); const c = makeSession({ id: 'c', projectId: 'p', archived: true }); const d = makeSession({ id: 'd', projectId: 'p' });
    const waiting = [{ session: a, sessionId: 'a', projectId: 'p', cause: 'question', since: 30, requests: [], attention: undefined }] as WaitingChat[];
    const f = (sessionId: string, rule: Finding['rule'], from: number): Finding => ({ sessionId, rule, from, since: from, text: '' });
    const out = needsYouList(waiting, [f('a', 'stuck', 1), f('b', 'loop', 20), f('c', 'stuck', 2), f('d', 'over', 3)], { a, b, c, d });
    expect(out.map((e) => [e.sessionId, e.reason])).toEqual([['b', 'failing'], ['a', 'answer']]);
  });
});
