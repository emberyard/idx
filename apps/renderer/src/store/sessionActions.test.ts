import { describe, expect, it, vi } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { createIdxStore } from './store';
import { createSessionActions, PIN_AVAILABLE, SESSION_ACTIONS } from './sessionActions';

function setup(state = {}) {
  const host = createFakeHost();
  const s1 = makeSession({ id: 's1', projectId: 'p1', title: 'Old title' });
  const store = createIdxStore('w1', { activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1 }, ...state });
  const actions = {
    renameSession: vi.fn(async () => {}),
    forkSession: vi.fn(async () => makeSession({ id: 's2', projectId: 'p1' })),
    archiveSession: vi.fn(),
    setPinned: vi.fn(async () => {}),
    withdrawQueued: vi.fn(async () => true),
  };
  return { host, store, actions, sa: createSessionActions(host, store, actions) };
}

describe('session actions facade (one implementation each, in actions.ts)', () => {
  it('exposes stable ids for key bindings', () => {
    expect(SESSION_ACTIONS.map((a) => a.id)).toContain('session.rename');
    expect(new Set(SESSION_ACTIONS.map((a) => a.id)).size).toBe(SESSION_ACTIONS.length);
  });
  it('rename / fork / archive / pin delegate to the store actions and return the current session', async () => {
    const { sa, actions } = setup();
    expect((await sa.renameSession('s1', 'New'))?.id).toBe('s1');
    expect(actions.renameSession).toHaveBeenCalledWith('s1', 'New');
    expect((await sa.forkSession('s1'))?.id).toBe('s2');
    expect(actions.forkSession).toHaveBeenCalledWith('s1');
    await sa.archiveSession('s1');
    expect(actions.archiveSession).toHaveBeenCalledWith('s1');
    await sa.pinSession('s1', true);
    expect(actions.setPinned).toHaveBeenCalledWith('s1', true);
  });
  it('pin is available now that the host persists it', () => {
    expect(PIN_AVAILABLE).toBe(true);
  });
  it('retry: re-sends the prompt text and images as a new turn; never while working', async () => {
    const prompt = makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('add farewell'), { type: 'image', path: '/a.png' }] });
    const { host, store, sa } = setup({ messages: { s1: [prompt] } });
    expect(await sa.retryPrompt('s1', 'u1')).toBe(true);
    expect(host.calls.at(-1)).toEqual({ method: 'session.send', params: { sessionId: 's1', text: 'add farewell', attachments: [{ path: '/a.png', kind: 'image' }] } });
    store.setState((s) => ({ sessions: { ...s.sessions, s1: { ...s.sessions.s1!, status: 'working' } } }));
    expect(await sa.retryPrompt('s1', 'u1')).toBe(false);
    expect(await sa.retryPrompt('s1', 'missing')).toBe(false);
  });
  it('ticket 1774: retry is one send per click burst, and never a second copy of a prompt already waiting', async () => {
    const prompt = makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('rate this video')] });
    const { host, store, sa } = setup({ messages: { s1: [prompt] } });
    const results = await Promise.all([sa.retryPrompt('s1', 'u1'), sa.retryPrompt('s1', 'u1'), sa.retryPrompt('s1', 'u1')]);
    expect(results).toEqual([true, false, false]);
    expect(host.calls.filter((c) => c.method === 'session.send')).toHaveLength(1);
    // The host held the copy (the agent was busy): another click does not queue it again.
    const queued = makeMessage({ id: 'q1', sessionId: 's1', role: 'user', queued: true, parts: [textPart('rate this video')] });
    store.setState((s) => ({ messages: { ...s.messages, s1: [prompt, queued] } }));
    expect(await sa.retryPrompt('s1', 'u1')).toBe(false);
    expect(host.calls.filter((c) => c.method === 'session.send')).toHaveLength(1);
  });
  it('ticket 1797: Retry never sends a message that is still waiting in the queue', async () => {
    const queued = makeMessage({ id: 'q1', sessionId: 's1', role: 'user', queued: true, parts: [textPart('https://example.com/a')] });
    const { host, sa } = setup({ messages: { s1: [queued] } });
    expect(await sa.retryPrompt('s1', 'q1')).toBe(false);
    expect(host.calls.filter((c) => c.method === 'session.send')).toHaveLength(0);
  });
  it('stop puts queued text and images back into the composer', async () => {
    const { host, store, sa } = setup();
    host.handlers['session.takeQueued'] = () => ({ count: 1, returned: [{ text: 'hold', images: ['/tmp/a.png'] }] });
    await sa.stopTurn('s1');
    expect(host.calls.at(-1)).toEqual({ method: 'session.takeQueued', params: { sessionId: 's1', then: 'stop' } });
    expect(store.getState().composerPut).toMatchObject({ key: 's1' });
    expect(store.getState().composerPut?.text).toContain('hold');
    expect(store.getState().composerPut?.text).toContain('@/tmp/a.png');
  });
});
