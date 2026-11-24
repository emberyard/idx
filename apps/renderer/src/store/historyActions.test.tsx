import { describe, expect, it, vi } from 'vitest';
import { getPreloadMock as pm } from '../test/preloadMock';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { createActions } from './actions';
import { adoptFromMain } from './adoptEcho';
import { createIdxStore } from './store';

function setup() {
  const sessions = Object.fromEntries(['a', 'b', 'c'].map((id) => [id, makeSession({ id, projectId: id === 'c' ? 'p2' : 'p1' })]));
  const ready = { status: 'ready', error: null } as const;
  const store = createIdxStore('w1', {
    activeProjectId: 'p1', windowProjectIds: ['p1', 'p2'], sessions,
    projects: { p1: makeProject({ id: 'p1', kind: 'repo' }), p2: makeProject({ id: 'p2', kind: 'repo' }) },
    activeSessionByProject: { p1: 'a', p2: null },
    sessionsLoad: { p1: ready, p2: ready },
    messagesLoad: { a: ready, b: ready, c: ready },
    boot: { status: 'idle', error: null },
  });
  const actions = createActions(createFakeHost(), store);
  // Boot finishing records the place the window opens on.
  store.setState({ boot: ready });
  return { store, actions };
}
const trail = (store: ReturnType<typeof setup>['store']) => store.getState().chatHistory.places.map((p) => `${p.projectId}/${p.sessionId}`);

describe('IDX-697: Back / Forward in the store', () => {
  it('records chats and project switches, steps Back and Forward, and never records its own steps', async () => {
    const { store, actions } = setup();
    expect(trail(store)).toEqual(['p1/a']);
    actions.selectSession('p1', 'b');
    await actions.openProject('p2');
    expect(trail(store)).toEqual(['p1/a', 'p1/b', 'p2/null']);
    expect(actions.historyStep(-1)).toBe(true);
    expect(store.getState().activeProjectId).toBe('p1');
    expect(store.getState().activeSessionByProject.p1).toBe('b');
    expect(actions.historyStep(-1)).toBe(true);
    expect(store.getState().activeSessionByProject.p1).toBe('a');
    expect(trail(store)).toHaveLength(3);
    expect(actions.historyStep(1)).toBe(true);
    expect(actions.historyStep(1)).toBe(true);
    expect(store.getState()).toMatchObject({ activeProjectId: 'p2', view: 'chat' });
    expect(store.getState().activeSessionByProject.p2).toBeNull();
    expect(actions.historyStep(1)).toBe(false);
  });
  it('opening something new from the middle cuts off what was ahead', () => {
    const { store, actions } = setup();
    actions.selectSession('p1', 'b');
    actions.historyStep(-1);
    actions.selectSession('p1', 'c');
    expect(trail(store)).toEqual(['p1/a', 'p1/c']);
    expect(actions.historyStep(1)).toBe(false);
  });
  it('does nothing at the ends', () => {
    const { store, actions } = setup();
    expect(actions.historyStep(-1)).toBe(false);
    expect(actions.historyStep(1)).toBe(false);
    expect(trail(store)).toEqual(['p1/a']);
  });
  it('never reorders the sidebar: chats, manual order and the project strip are untouched', async () => {
    const { store, actions } = setup();
    actions.selectSession('p1', 'b');
    await actions.openProject('p2');
    const before = { sessions: store.getState().sessions, order: store.getState().nav.order, strip: [...store.getState().windowProjectIds] };
    actions.historyStep(-1);
    actions.historyStep(-1);
    actions.historyStep(1);
    const st = store.getState();
    expect(st.sessions).toBe(before.sessions);
    expect(st.nav.order).toBe(before.order);
    expect(st.windowProjectIds).toEqual(before.strip);
  });
  it('skips a chat archived since and a project removed since', async () => {
    const { store, actions } = setup();
    actions.selectSession('p1', 'b');
    await actions.openProject('p2');
    store.setState((s) => ({ sessions: { ...s.sessions, b: { ...s.sessions.b!, archived: true } } }));
    expect(actions.historyStep(-1)).toBe(true);
    expect(store.getState().chatHistory.places[store.getState().chatHistory.index]).toEqual({ projectId: 'p1', sessionId: 'a' });
    store.setState((s) => ({ projects: { ...s.projects, p2: { ...s.projects.p2!, archived: true } } }));
    expect(actions.historyStep(1)).toBe(false);
  });
  it('from Settings, Back returns to the chat you left', () => {
    const { store, actions } = setup();
    actions.selectSession('p1', 'b');
    actions.openSettings();
    expect(store.getState().view).toBe('settings');
    expect(actions.historyStep(-1)).toBe(true);
    expect(store.getState()).toMatchObject({ view: 'chat', activeProjectId: 'p1' });
    expect(store.getState().activeSessionByProject.p1).toBe('b');
  });
  it('a blank composer that becomes a chat leaves no blank stop behind', () => {
    const { store, actions } = setup();
    actions.selectSession('p1', null);
    actions.selectSession('p1', 'b');
    expect(trail(store)).toEqual(['p1/a', 'p1/b']);
  });
  it('every window state saved while it moves already names the place it moves TO (main echoes saved states back; an old project there would flip the window back)', async () => {
    const { store, actions } = setup();
    actions.selectSession('p1', 'b');
    await actions.openProject('p2');
    vi.mocked(pm().persistWindow).mockClear();
    actions.historyStep(-1);
    const saved = vi.mocked(pm().persistWindow).mock.calls.map(([w]) => w);
    expect(saved.length).toBeGreaterThan(0);
    for (const w of saved) expect(w.activeProjectId).toBe('p1');
    expect(store.getState().chatHistory.index).toBe(1);
  });
  it('IDX-715: a late echo of an older window state (main sends every save back) is not recorded as a new place', async () => {
    const { store, actions } = setup();
    actions.selectSession('p1', 'b');
    await actions.openProject('p2');
    store.setState((s) => ({ activeSessionByProject: { ...s.activeSessionByProject, p2: 'c' } }));
    expect(trail(store)).toEqual(['p1/a', 'p1/b', 'p2/c']);
    actions.historyStep(-1); // Back across the project switch to p1/b
    // A busy Mac: main's echo of a state saved before the step arrives after it (front project p2), then the echo of the latest (p1).
    adoptFromMain(() => store.setState({ activeProjectId: 'p2' }));
    adoptFromMain(() => store.setState({ activeProjectId: 'p1' }));
    expect(trail(store)).toEqual(['p1/a', 'p1/b', 'p2/c']);
    expect(store.getState().chatHistory.index).toBe(1);
    // So Back goes on to p1/a (not back to p2/c, where you came from), and Forward still reaches p2/c.
    expect(actions.historyStep(-1)).toBe(true);
    expect(store.getState().activeSessionByProject.p1).toBe('a');
    actions.historyStep(1);
    expect(actions.historyStep(1)).toBe(true);
    expect(store.getState()).toMatchObject({ activeProjectId: 'p2' });
  });
});

describe('ticket 1388: the start screen is a place in the trail', () => {
  it('New chat leads to the start screen, and Back / Forward reach it from a chat and return', () => {
    const { store, actions } = setup();
    actions.selectSession('p1', 'b');
    void actions.newChat();
    expect(store.getState()).toMatchObject({ activeProjectId: null, view: 'chat', homeIn: 'p1' });
    expect(trail(store)).toEqual(['p1/a', 'p1/b', '~start/null']);
    expect(actions.historyStep(-1)).toBe(true);
    expect(store.getState().activeProjectId).toBe('p1');
    expect(store.getState().activeSessionByProject.p1).toBe('b');
    expect(actions.historyStep(1)).toBe(true);
    expect(store.getState()).toMatchObject({ activeProjectId: null, view: 'chat' });
    expect(trail(store)).toHaveLength(3);
  });
});
