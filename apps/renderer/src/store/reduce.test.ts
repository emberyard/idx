import { describe, expect, it } from 'vitest';
import { makeMessage, makePermission, makeSession, textPart } from '../test/fixtures';
import { applySessionEvent, applySessionEvents, upsertMessage } from './reduce';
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
    // The stop reason is live (the composer shows it), and cleared when the chat runs again.
    const stopped = applySessionEvent(s, { sessionId: 's1', type: 'status', status: 'error', error: 'agy is not signed in' }).sessions?.s1;
    expect(stopped).toMatchObject({ status: 'error', lastError: 'agy is not signed in' });
    expect(applySessionEvent({ ...s, sessions: { s1: stopped! } }, { sessionId: 's1', type: 'status', status: 'working' }).sessions?.s1?.lastError).toBeUndefined();
    expect(applySessionEvent(s, { sessionId: 'nope', type: 'status', status: 'working' })).toEqual({});
  });
  it('applies a batch of events in order in one update', () => {
    const s = createIdxStore('w1').getState();
    const out = applySessionEvents(s, [
      { sessionId: 's1', type: 'delta', messageId: 'a', kind: 'text', text: 'Hel' },
      { sessionId: 's1', type: 'delta', messageId: 'a', kind: 'text', text: 'lo' },
      { sessionId: 's1', type: 'message', message: makeMessage({ id: 'u', sessionId: 's1', role: 'user', parts: [textPart('hi')], ts: 0 }) },
    ]);
    expect(out.messages?.s1?.map((m) => m.parts)).toEqual([[textPart('hi')], [textPart('Hello')]]);
    expect(applySessionEvents(s, [])).toEqual({});
  });
  it('appends in time order without reordering equal timestamps', () => {
    const a = makeMessage({ id: 'a', role: 'assistant', parts: [textPart('1')], ts: 5 });
    const b = makeMessage({ id: 'b', role: 'assistant', parts: [textPart('2')], ts: 5 });
    const c = makeMessage({ id: 'c', role: 'user', parts: [textPart('0')], ts: 1 });
    expect(upsertMessage(upsertMessage(upsertMessage([], a), b), c).map((m) => m.id)).toEqual(['c', 'a', 'b']);
  });
});
