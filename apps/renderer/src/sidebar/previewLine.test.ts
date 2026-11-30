import { describe, expect, it } from 'vitest';
import { makeMessage, makePermission, makeSession, textPart } from '../test/fixtures';
import { distinctPreview, modeBadge, modeHoverLabel, plainLine, previewLine } from './rowDetail';

describe('ticket 217 sidebar preview line', () => {
  it('a waiting request wins over everything, then working, then an error', () => {
    const s = makeSession({ id: 's', status: 'needs_you' });
    expect(previewLine(s, [], [makePermission({ id: 'p', sessionId: 's', tool: 'Bash' })], 80)).toBe('Needs you: Allow Bash?');
    expect(previewLine(makeSession({ id: 's', status: 'working' }), [], undefined, 80)).toBe('Working…');
    expect(previewLine(makeSession({ id: 's', status: 'error', lastError: 'Start failed: no agent' }), [], undefined, 80)).toBe('Start failed: no agent');
  });
  it('an idle chat shows the end of its last answer, else its first prompt', () => {
    const s = makeSession({ id: 's', status: 'idle', preview: 'first prompt here' });
    const msgs = [makeMessage({ id: 'a', role: 'assistant', parts: [textPart('## Result\n\nThe cache was **stale**, see `merge()`.')] })];
    expect(previewLine(s, msgs, undefined, 80)).toBe('Result The cache was stale, see merge().');
    expect(previewLine(s, undefined, undefined, 80)).toBe('first prompt here');
    expect(previewLine(makeSession({ id: 's', status: 'idle', preview: 'Directory: /work/app\nFix the login.' }), undefined, undefined, 80)).toBe('Fix the login.');
    expect(previewLine(makeSession({ id: 's', status: 'idle', preview: '/work/app\nThe cache was stale.' }), undefined, undefined, 80)).toBe('The cache was stale.');
    expect(previewLine(makeSession({ id: 's', status: 'idle' }), undefined, undefined, 80)).toBe('');
  });
  it('plainLine drops code fences and cuts long text with an ellipsis', () => {
    expect(plainLine('before\n```ts\nconst a = 1;\n```\nafter', 80)).toBe('before after');
    expect(plainLine('x'.repeat(100), 10)).toBe(`${'x'.repeat(9)}…`);
  });
});

describe('mode badge: only where the mode changes from its parent; the bypass colour rule: Bypass is never red and is quiet when inherited', () => {
  it('a chat in its project\'s mode has no badge, including Bypass; another mode has one, never red', () => {
    expect(modeBadge('bypass', 'bypass')).toBeNull();
    expect(modeBadge('plan', 'plan')).toBeNull();
    expect(modeBadge(undefined, 'ask')).toBeNull();
    expect(modeBadge('bypass', 'ask')).toMatchObject({ mode: 'bypass' });
    expect(modeBadge('bypass', 'ask')).not.toHaveProperty('danger');
    expect(modeBadge('plan', 'ask')).toMatchObject({ label: 'Plan only' });
    // Ask first is the quiet default: it is not badged on a row that is safer than the project (ticket 755).
    expect(modeBadge('ask', 'bypass')).toBeNull();
    expect(modeHoverLabel('bypass', null)).toBe('Run without asking');
    expect(modeHoverLabel('plan', null)).toBe('');
    expect(modeHoverLabel('plan', modeBadge('plan', 'ask')!)).toBe('Plan only');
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
