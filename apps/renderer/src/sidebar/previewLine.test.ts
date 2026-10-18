import { describe, expect, it } from 'vitest';
import { makeMessage, makePermission, makeSession, textPart } from '../test/fixtures';
import { plainLine, previewLine, rowDetail } from './rowDetail';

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

describe('ticket 330: the row names a dangerous mode even when new chats start in it', () => {
  const ctx = { models: [], projectModel: null, profileModel: null } as const;
  it('Bypass shows (in danger styling) although it is the default; Ask first and the default stay quiet', () => {
    const bypass = rowDetail(makeSession({ id: 's', permissionMode: 'bypass' }), { ...ctx, defaultMode: 'bypass' });
    expect(bypass).toMatchObject([{ text: 'Mode: Bypass', danger: true }]);
    expect(rowDetail(makeSession({ id: 's', permissionMode: 'plan' }), { ...ctx, defaultMode: 'plan' })).toEqual([]);
    expect(rowDetail(makeSession({ id: 's', permissionMode: 'ask' }), ctx)).toEqual([]);
  });
});
