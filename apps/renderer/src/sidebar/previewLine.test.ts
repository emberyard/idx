import { describe, expect, it } from 'vitest';
import { makeMessage, makePermission, makeSession, textPart } from '../test/fixtures';
import { distinctPreview, modeBadge, plainLine, previewLine } from './rowDetail';

describe('ticket 217 sidebar preview line', () => {
  it('a waiting request wins over everything, then working, then an error', () => {
    const s = makeSession({ id: 's', status: 'needs_you' });
    expect(previewLine(s, [], [makePermission({ id: 'p', sessionId: 's', tool: 'Bash' })], 80)).toBe('Needs you: Allow Bash?');
    expect(previewLine(makeSession({ id: 's', status: 'working' }), [], undefined, 80)).toBe('Working…');
    expect(previewLine(makeSession({ id: 's', status: 'error', lastError: 'Start failed: no CLI' }), [], undefined, 80)).toBe('Start failed: no CLI');
  });
  it('an idle chat shows the end of its last answer, else its first prompt', () => {
    const s = makeSession({ id: 's', status: 'idle', preview: 'first prompt here' });
    const msgs = [makeMessage({ id: 'a', role: 'assistant', parts: [textPart('## Result\n\nThe cache was **stale**, see `merge()`.')] })];
    expect(previewLine(s, msgs, undefined, 80)).toBe('Result The cache was stale, see merge().');
    expect(previewLine(s, undefined, undefined, 80)).toBe('first prompt here');
    expect(previewLine(makeSession({ id: 's', status: 'idle' }), undefined, undefined, 80)).toBe('');
  });
  it('plainLine drops code fences and cuts long text with an ellipsis', () => {
    expect(plainLine('before\n```ts\nconst a = 1;\n```\nafter', 80)).toBe('before after');
    expect(plainLine('x'.repeat(100), 10)).toBe(`${'x'.repeat(9)}…`);
  });
});

describe('IDX-382 mode badge: only where the mode changes from its parent (ticket 330: an inherited Bypass is said once, on the project)', () => {
  it('a chat in its project\'s mode has no badge, Bypass included; another mode has one, red only for Bypass', () => {
    expect(modeBadge('bypass', 'bypass')).toBeNull();
    expect(modeBadge('plan', 'plan')).toBeNull();
    expect(modeBadge(undefined, 'ask')).toBeNull();
    expect(modeBadge('bypass', 'ask')).toMatchObject({ label: 'Bypass', danger: true, hint: expect.stringContaining('Permission mode: Bypass') });
    expect(modeBadge('plan', 'ask')).toMatchObject({ label: 'Plan only', danger: false });
    expect(modeBadge('ask', 'bypass')).toMatchObject({ label: 'Ask first', danger: false });
  });
});

describe('IDX-382 one repeated-preview rule: a row never reads its own title twice', () => {
  it('drops a preview that is the title again (any case, punctuation) or one cut short of the other at a word', () => {
    expect(distinctPreview('What we have in this project..???', 'what we have in this project..???')).toBe('');
    expect(distinctPreview('Write the release notes', 'write the release notes for 0.1.34 and the blog')).toBe('');
    expect(distinctPreview('Why is the build slow when nothing changed', 'Why is the build slow…')).toBe('');
    expect(distinctPreview('claude chats history', 'is my chats history kept anywhere')).toBe('is my chats history kept anywhere');
    expect(distinctPreview('Fix', 'Fixing the login redirect')).toBe('Fixing the login redirect');
    expect(distinctPreview('Row', '')).toBe('');
  });
});
