import { describe, expect, it } from 'vitest';
import { visibleSessionIds } from '../src/sessions/visible-sessions.js';

const win = (id: string, active: string | null, map: Record<string, string>, kind?: 'view') => ({
  id, ...(kind ? { kind } : {}), bounds: { x: 0, y: 0, width: 800, height: 600 }, projectIds: active ? [active] : [], activeProjectId: active, layout: { activeSessionByProject: map },
});

describe('visibleSessionIds (Polish A)', () => {
  it('takes each window\'s chat in front, then popped-out chats, without duplicates', () => {
    const ids = visibleSessionIds(
      [win('w1', 'p1', { p1: 's1', p2: 's9' }), win('w2', null, { p3: 's3' }), win('w3', 'p2', { p2: 's2' }), win('v', null, {}, 'view')],
      [{ id: 'v1', kind: 'session', projectId: 'p4', ref: { sessionId: 's4' }, windowId: 'v', homeWindowId: 'w1', createdAt: 1 },
        { id: 'v2', kind: 'session', projectId: 'p1', ref: { sessionId: 's1' }, windowId: 'v', homeWindowId: 'w1', createdAt: 1 },
        { id: 'v3', kind: 'terminal', projectId: 'p1', ref: { terminalId: 't' }, windowId: 'v', homeWindowId: 'w1', createdAt: 1 }],
    );
    expect(ids).toEqual(['s1', 's2', 's4']);
  });
});
