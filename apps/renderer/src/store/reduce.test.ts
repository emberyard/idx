import { describe, expect, it } from 'vitest';
import { makeMessage, makePermission, makeSession, textPart } from '../test/fixtures';
import { applySessionEvent, upsertMessage } from './reduce';
import { createIdxStore } from './store';

describe('reducers', () => {
  it('upserts streaming partials by id and keeps ts order', () => {
    const a = makeMessage({ id: 'a', role: 'assistant', parts: [textPart('Hel')], ts: 2 });
    const u = makeMessage({ id: 'u', role: 'user', parts: [textPart('hi')], ts: 1 });
    let list = upsertMessage([], a);
    list = upsertMessage(list, u);
    list = upsertMessage(list, { ...a, parts: [textPart('Hello')] });
    expect(list.map((m) => m.id)).toEqual(['u', 'a']);
    expect(list[1]!.parts).toEqual([textPart('Hello')]);
  });
  it('adds pending permissions and drops resolved ones', () => {
    const s = createIdxStore('w1').getState();
    const p = makePermission({ id: 'x', sessionId: 's1' });
    const added = { ...s, ...applySessionEvent(s, { sessionId: 's1', type: 'permission', permission: p }) };
    expect(added.permissions.s1).toHaveLength(1);
    const resolved = applySessionEvent(added, { sessionId: 's1', type: 'permission', permission: { ...p, resolvedAs: 'allow' } });
    expect(resolved.permissions?.s1).toHaveLength(0);
  });
  it('appends streaming deltas to the trailing part', () => {
    const s = createIdxStore('w1').getState();
    const a = { ...s, ...applySessionEvent(s, { sessionId: 's1', type: 'delta', messageId: 'm', kind: 'text', text: 'Hel' }) };
    const b = applySessionEvent(a, { sessionId: 's1', type: 'delta', messageId: 'm', kind: 'text', text: 'lo' });
    expect(b.messages?.s1?.[0]?.parts).toEqual([textPart('Hello')]);
    expect(b.messages?.s1?.[0]?.role).toBe('assistant');
  });
  it('updates status of known sessions only', () => {
    const sess = makeSession({ id: 's1', status: 'idle' });
    const s = createIdxStore('w1', { sessions: { s1: sess } }).getState();
    expect(applySessionEvent(s, { sessionId: 's1', type: 'status', status: 'working' }).sessions?.s1?.status).toBe('working');
    expect(applySessionEvent(s, { sessionId: 'nope', type: 'status', status: 'working' })).toEqual({});
  });
});
