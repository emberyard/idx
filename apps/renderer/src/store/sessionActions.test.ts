import { describe, expect, it, vi } from 'vitest';
import { createFakeHost, type FakeHost } from '../test/fakeHost';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { useToasts } from '../ui/Toast';
import { createIdxStore } from './store';
import { createSessionActions, PIN_AVAILABLE, SESSION_ACTIONS } from './sessionActions';

type Handler = (p: Record<string, unknown>) => unknown;
/** These protocol methods are not in the renderer's RpcMap yet; the fake host answers them by wire name. */
const wire = (host: FakeHost, method: string, h: Handler) => { (host.handlers as Record<string, Handler>)[method] = h; };

function setup(state = {}) {
  const host = createFakeHost();
  const s1 = makeSession({ id: 's1', projectId: 'p1', title: 'Old title' });
  const store = createIdxStore('w1', { activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: s1 }, ...state });
  const selectSession = vi.fn((projectId: string, sessionId: string | null) => {
    store.setState((st) => ({ activeSessionByProject: { ...st.activeSessionByProject, [projectId]: sessionId } }));
  });
  return { host, store, s1, selectSession, sa: createSessionActions(host, store, { selectSession }) };
}

describe('session actions', () => {
  it('exposes stable ids for key bindings', () => {
    expect(SESSION_ACTIONS.map((a) => a.id)).toContain('session.rename');
    expect(new Set(SESSION_ACTIONS.map((a) => a.id)).size).toBe(SESSION_ACTIONS.length);
  });
  it('rename: optimistic, sends the wire call, keeps the host result', async () => {
    const { host, store, s1, sa } = setup();
    wire(host, 'session.rename', (p) => ({ ...s1, title: p.title as string, updatedAt: s1.updatedAt + 1 }));
    const pending = sa.renameSession('s1', '  New title ');
    expect(store.getState().sessions.s1?.title).toBe('New title');
    await pending;
    expect(host.calls.at(-1)).toEqual({ method: 'session.rename', params: { id: 's1', title: 'New title' } });
    expect(store.getState().sessions.s1?.updatedAt).toBe(s1.updatedAt + 1);
  });
  it('rename: rolls back and toasts on failure; blank or unchanged titles send nothing', async () => {
    const { host, store, sa } = setup();
    wire(host, 'session.rename', () => Promise.reject(new Error('nope')));
    await sa.renameSession('s1', 'Other');
    expect(store.getState().sessions.s1?.title).toBe('Old title');
    expect(useToasts.getState().items.at(-1)?.title).toBe("Couldn't rename the session");
    const n = host.calls.length;
    await sa.renameSession('s1', '   ');
    await sa.renameSession('s1', 'Old title');
    expect(host.calls.length).toBe(n);
  });
  it('fork: stores and opens the new session', async () => {
    const { host, store, s1, sa, selectSession } = setup();
    wire(host, 'session.fork', () => ({ ...s1, id: 's2', title: 'Old title (fork)' }));
    const fork = await sa.forkSession('s1');
    expect(host.calls.at(-1)).toEqual({ method: 'session.fork', params: { id: 's1' } });
    expect(fork?.id).toBe('s2');
    expect(store.getState().sessions.s2?.title).toBe('Old title (fork)');
    expect(selectSession).toHaveBeenCalledWith('p1', 's2');
  });
  it('archive: marks it archived and moves the view off the active session', async () => {
    const { host, store, s1, sa, selectSession } = setup();
    wire(host, 'session.archive', () => ({ ...s1, archived: true }));
    await sa.archiveSession('s1');
    expect(store.getState().sessions.s1?.archived).toBe(true);
    expect(selectSession).toHaveBeenCalledWith('p1', null);
  });
  it('pin: not offered by the host yet, so nothing is sent', async () => {
    const { host, sa } = setup();
    expect(PIN_AVAILABLE).toBe(false);
    expect(await sa.pinSession('s1', true)).toBeNull();
    expect(host.calls).toHaveLength(0);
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
});
