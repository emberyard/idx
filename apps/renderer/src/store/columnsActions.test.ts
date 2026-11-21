import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { createActions } from './actions';
import { createIdxStore, READY } from './store';

function setup(fit = 3) {
  const sessions = Object.fromEntries(['a', 'b', 'c', 'd'].map((id) => [id, makeSession({ id, projectId: 'p1' })]));
  const store = createIdxStore('w1', {
    activeProjectId: 'p1', windowProjectIds: ['p1'], sessions, projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
    sessionsLoad: { p1: READY }, messagesLoad: { a: READY, b: READY, c: READY, d: READY },
    activeSessionByProject: { p1: 'a' }, columnFit: fit,
    draft: { model: null, mode: 'ask', profileId: 'personal' }, boot: { status: 'ready', error: null },
  });
  const actions = createActions(createFakeHost({}), store);
  return { store, actions };
}

describe('ticket 217 chat columns: actions', () => {
  it('Open in new column: the chat joins right of the focus and takes it; the focused chat is that chat', () => {
    const { store, actions } = setup();
    actions.openInColumn('b');
    expect(store.getState().columns.p1).toEqual({ slots: ['a', 'b'], focus: 1 });
    expect(store.getState().activeSessionByProject.p1).toBe('b');
  });
  it('ticket 1274: also takes (projectId, sessionId), the shape a script reaching for it used; the chat id decides', () => {
    const { store, actions } = setup();
    actions.openInColumn('p1', 'b');
    expect(store.getState().columns.p1).toEqual({ slots: ['a', 'b'], focus: 1 });
  });
  it('without room for two columns it opens like a normal click', () => {
    const { store, actions } = setup(1);
    actions.openInColumn('b');
    expect(store.getState().columns.p1).toBeUndefined();
    expect(store.getState().activeSessionByProject.p1).toBe('b');
  });
  it('a sidebar click (selectSession) replaces the focused column; clicking a chat in another column focuses that column', () => {
    const { store, actions } = setup();
    actions.openInColumn('b');
    actions.selectSession('p1', 'c');
    expect(store.getState().columns.p1).toEqual({ slots: ['a', 'c'], focus: 1 });
    actions.selectSession('p1', 'a');
    expect(store.getState().columns.p1).toEqual({ slots: ['a', 'c'], focus: 0 });
  });
  it('focusing a column makes its chat the focused one (what Send, Stop and the keys act on)', () => {
    const { store, actions } = setup();
    actions.openInColumn('b');
    actions.focusColumn(0);
    expect(store.getState().activeSessionByProject.p1).toBe('a');
    expect(store.getState().columns.p1?.focus).toBe(0);
  });
  it('⌥⌘← / ⌥⌘→ move focus across the columns on screen and put the caret in the composer', () => {
    const { store, actions } = setup();
    actions.openInColumn('b');
    actions.openInColumn('c');
    expect(store.getState().columns.p1?.slots).toEqual(['a', 'b', 'c']);
    const nonce = store.getState().composerFocus;
    actions.moveColumnFocus(-1);
    expect(store.getState().activeSessionByProject.p1).toBe('b');
    expect(store.getState().composerFocus).toBeGreaterThan(nonce);
    actions.moveColumnFocus(1); actions.moveColumnFocus(1);
    expect(store.getState().activeSessionByProject.p1).toBe('a'); // wraps
  });
  it('a new column is a draft: focused, composer ready, nothing created until the first send', () => {
    const { store, actions } = setup();
    actions.newColumn();
    expect(store.getState().columns.p1).toEqual({ slots: ['a', null], focus: 1 });
    expect(store.getState().activeSessionByProject.p1).toBeNull();
  });
  it('closing a column keeps the chat (running, in the sidebar), focuses the neighbour, and the last column never closes', () => {
    const { store, actions } = setup();
    actions.openInColumn('b');
    actions.closeColumn();
    expect(store.getState().columns.p1).toBeUndefined(); // back to one chat: the default
    expect(store.getState().activeSessionByProject.p1).toBe('a');
    expect(store.getState().sessions.b?.archived).toBeFalsy();
    actions.closeColumn();
    expect(store.getState().activeSessionByProject.p1).toBe('a');
  });
  it('⌘W closes the focused column first, then the chat', async () => {
    const { store, actions } = setup();
    actions.openInColumn('b');
    expect(await actions.closeFocused('main')).toBe('column');
    expect(store.getState().activeSessionByProject.p1).toBe('a');
    expect(await actions.closeFocused('main')).toBe('chat');
  });
  it('archiving a chat that sits in a column closes that column; the others stay', () => {
    const { store, actions } = setup();
    actions.openInColumn('b');
    actions.openInColumn('c');
    actions.archiveSession('c');
    expect(store.getState().columns.p1?.slots).toEqual(['a', 'b']);
    expect(store.getState().activeSessionByProject.p1).toBe('b');
  });
  it('a chat archived elsewhere (another window, the host) leaves its column too', () => {
    const { store, actions } = setup();
    actions.openInColumn('b');
    actions.openInColumn('c');
    store.setState((s) => ({ sessions: { ...s.sessions, b: { ...s.sessions.b!, archived: true } } }));
    expect(store.getState().columns.p1?.slots).toEqual(['a', 'c']);
  });
  it('a divider drag stores the weights with the columns', () => {
    const { store, actions } = setup();
    actions.openInColumn('b');
    actions.setColumnWeights([1, 2]);
    expect(store.getState().columns.p1).toEqual({ slots: ['a', 'b'], focus: 1, weights: [1, 2] });
  });
});
