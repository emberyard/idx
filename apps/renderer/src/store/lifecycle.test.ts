import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { getPreloadMock as pm } from '../test/preloadMock';
import { makeProject, makeSession } from '../test/fixtures';
import { activeChats, createActions } from './actions';
import { savedChats } from './hydrate';
import { stripOrder } from './selectors';
import { createIdxStore } from './store';

/** Polish A: close tab ≠ archive; ⌘⇧T reopens tabs, popped views, then windows; the chat in front is persisted. */
function setup() {
  const store = createIdxStore('w1', {
    activeProjectId: 'p2', windowProjectIds: ['p1', 'p2', 'p3'],
    projects: { p1: makeProject({ id: 'p1', kind: 'repo' }), p2: makeProject({ id: 'p2', kind: 'repo' }), p3: makeProject({ id: 'p3', kind: 'repo' }) },
    sessions: { s2: makeSession({ id: 's2', projectId: 'p2', status: 'working' }) },
    activeSessionByProject: { p2: 's2' },
    draft: { model: null, mode: 'ask', profileId: 'personal' },
    boot: { status: 'ready', error: null },
  });
  const host = createFakeHost({});
  return { store, host, actions: createActions(host, store) };
}

describe('close tab vs archive (Polish A)', () => {
  it('closing a tab only leaves this strip: nothing archived, the chat is not stopped, the neighbour comes forward', () => {
    const { store, host, actions } = setup();
    actions.closeProjectNow('p2');
    const s = store.getState();
    expect(s.windowProjectIds).toEqual(['p1', 'p3']);
    expect(s.projects.p2?.archived).toBe(false);
    expect(s.activeProjectId).toBe('p3');
    expect(host.calls.map((c) => c.method)).not.toContain('project.archive');
    expect(host.calls.map((c) => c.method)).not.toContain('session.archive');
    expect(host.calls.map((c) => c.method)).not.toContain('session.interrupt');
    // ticket 299: the tab's idle chats are released quietly (the host never stops a busy one); the threads stay
    expect(host.calls).toContainEqual({ method: 'project.releaseIdle', params: { projectIds: ['p2'] } });
    expect(s.closedTabs).toEqual([{ kind: 'tab', projectId: 'p2', index: 1, sessionId: 's2' }]);
  });

  it('⌘⇧T puts the tab back in its slot with its chat in front', async () => {
    const { store, actions } = setup();
    actions.closeProjectNow('p2');
    await actions.reopenClosed();
    const s = store.getState();
    expect(s.windowProjectIds).toEqual(['p1', 'p2', 'p3']);
    expect(s.activeProjectId).toBe('p2');
    expect(s.activeSessionByProject.p2).toBe('s2');
    expect(s.closedTabs).toEqual([]);
  });

  it('reopens in LIFO order, skips a project archived since, and falls back to the last closed window', async () => {
    const { store, actions } = setup();
    actions.closeProjectNow('p1');
    actions.closeProjectNow('p3');
    store.setState((s) => ({ projects: { ...s.projects, p3: { ...s.projects.p3!, archived: true } } }));
    await actions.reopenClosed();
    expect(store.getState().windowProjectIds).toEqual(['p1', 'p2']);
    await actions.reopenClosed();
    expect(pm().reopenClosedWindow).toHaveBeenCalledOnce();
  });

  it('ticket 108: a closed sandbox project tab comes back with ⌘⇧T like any project', async () => {
    const { store, actions } = setup();
    store.setState((s) => ({ projects: { ...s.projects, c1: makeProject({ id: 'c1', kind: 'sandbox', quick: false }) }, windowProjectIds: [...s.windowProjectIds, 'c1'] }));
    actions.closeProjectNow('c1');
    expect(store.getState().windowProjectIds).not.toContain('c1');
    await actions.reopenClosed();
    expect(store.getState().windowProjectIds).toContain('c1');
    expect(stripOrder(store.getState())).toContain('c1');
  });

  it('a popped-out view of this window that goes away can be popped out again with ⌘⇧T', async () => {
    const { store, actions } = setup();
    const view = { id: 'v1', kind: 'session' as const, projectId: 'p2', ref: { sessionId: 's2' }, windowId: 'vw', homeWindowId: 'w1', createdAt: 1 };
    store.setState({ views: { v1: view } });
    store.setState({ views: {} });
    expect(store.getState().closedTabs.at(-1)).toEqual({ kind: 'view', spec: { kind: 'session', projectId: 'p2', ref: { sessionId: 's2' } } });
    await actions.reopenClosed();
    expect(pm().views.popOut).toHaveBeenCalledWith({ kind: 'session', projectId: 'p2', ref: { sessionId: 's2' } });
  });

  it('the chat in front of every tab is persisted with the window layout (selection restore)', () => {
    const { actions } = setup();
    actions.openPanel('files');
    expect(pm().persistWindow).toHaveBeenLastCalledWith(expect.objectContaining({ layout: expect.objectContaining({ activeSessionByProject: { p2: 's2' } }) }));
  });
});

describe('a window with every tab closed', () => {
  it('stays open on Home and is saved as such (it restores after ⌘Q)', () => {
    const { store, actions } = setup();
    for (const p of ['p1', 'p2', 'p3']) actions.closeProjectNow(p);
    expect(store.getState().activeProjectId).toBeNull();
    expect(pm().persistWindow).toHaveBeenLastCalledWith(expect.objectContaining({ projectIds: [], layout: expect.objectContaining({ emptyHome: true }) }));
  });
});

describe('selection restore helpers', () => {
  it('activeChats keeps only this window\'s tabs with a chat in front', () => {
    expect(activeChats({ windowProjectIds: ['a', 'b'], activeSessionByProject: { a: 's1', b: null, c: 's3' } })).toEqual({ a: 's1' });
  });
  it('savedChats drops junk and projects the window no longer holds', () => {
    expect(savedChats({ a: 's1', b: 3, c: 's3', d: '' }, ['a', 'b', 'd'])).toEqual({ a: 's1' });
    expect(savedChats(null, ['a'])).toEqual({});
  });
});

describe('⌘N creates nothing until the first prompt (Polish A)', () => {
  it('newChat() without a prompt goes to the Home composer, focused, with no host call', async () => {
    const { store, host, actions } = setup();
    store.setState({ activeProjectId: null }); // IDX-1162: with a project in front New chat is that project's chat
    const focus = store.getState().composerFocus;
    expect(await actions.newChat()).toBeNull();
    expect(store.getState().activeProjectId).toBeNull();
    expect(store.getState().composerFocus).toBeGreaterThan(focus);
    expect(host.calls).toEqual([]);
  });
  it('the first prompt sent from there starts the quick chat with that prompt (its folder is named from it)', async () => {
    const store = createIdxStore('w1', { draft: { model: null, mode: 'ask', profileId: 'personal' }, boot: { status: 'ready', error: null } });
    const host = createFakeHost({
      'session.quickStart': () => ({ project: makeProject({ id: 'c1', kind: 'sandbox' }), session: makeSession({ id: 'sq', projectId: 'c1' }) }),
    });
    const actions = createActions(host, store);
    await actions.newChat();
    expect(host.calls).toEqual([]);
    await actions.send({ text: 'fix the login redirect', attachments: [], mode: 'send' });
    expect(host.calls.find((c) => c.method === 'session.quickStart')?.params).toMatchObject({ firstPrompt: 'fix the login redirect' });
    expect(host.calls.some((c) => c.method === 'session.send')).toBe(true);
  });
});
