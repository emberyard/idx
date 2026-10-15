import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { createActions } from './actions';
import { createIdxStore, READY } from './store';

function setup(windowProjectIds = ['p1', 'p2', 'p3'], activeProjectId = 'p2') {
  const sessions = Object.fromEntries(['a', 'b', 'c'].map((id) => [id, makeSession({ id, projectId: activeProjectId })]));
  const projects = Object.fromEntries(['p1', 'p2', 'p3'].map((id) => [id, makeProject({ id, kind: 'repo' })]));
  const store = createIdxStore('w1', {
    activeProjectId, windowProjectIds, sessions, projects, sessionsLoad: { [activeProjectId]: READY }, activeSessionByProject: { [activeProjectId]: 'a' }, columnFit: 3,
    draft: { model: null, mode: 'ask', profileId: 'personal' }, boot: { status: 'ready', error: null },
  });
  return { store, actions: createActions(createFakeHost({}), store) };
}

describe('ticket 298 moveTab (⌥⇧⌘← / →)', () => {
  it('moves the project tab in front one place and stops at the ends; nothing is closed', () => {
    const { store, actions } = setup();
    actions.moveTab(-1);
    expect(store.getState().windowProjectIds).toEqual(['p2', 'p1', 'p3']);
    actions.moveTab(-1);
    expect(store.getState().windowProjectIds).toEqual(['p2', 'p1', 'p3']);
    actions.moveTab(1);
    expect(store.getState().windowProjectIds).toEqual(['p1', 'p2', 'p3']);
    expect(store.getState().activeProjectId).toBe('p2');
    actions.dispose();
  });

  it('with columns open, it moves the focused column (its width goes with it) instead of the tab', () => {
    const { store, actions } = setup();
    store.setState({ columns: { p2: { slots: ['a', 'b'], focus: 0, weights: [1, 2] } } });
    actions.moveTab(1);
    expect(store.getState().columns.p2).toEqual({ slots: ['b', 'a'], focus: 1, weights: [2, 1] });
    expect(store.getState().windowProjectIds).toEqual(['p1', 'p2', 'p3']);
    actions.moveTab(1);
    expect(store.getState().columns.p2!.slots).toEqual(['b', 'a']);
    actions.dispose();
  });

  it('in the right panel it moves the open Terminal tab', () => {
    const { store, actions } = setup();
    document.body.insertAdjacentHTML('beforeend', '<div data-close-pane="panel"><button role="tab" data-tab-id="t1" aria-selected="false"></button><button role="tab" data-tab-id="t2" aria-selected="true"></button></div>');
    store.setState({ terminals: { p2: [{ id: 't1' }, { id: 't2' }] }, rightPanel: { open: true, tab: 'terminal' } });
    actions.moveTab(-1, 'panel');
    expect(store.getState().terminals.p2!.map((t) => t.id)).toEqual(['t2', 't1']);
    document.body.querySelector('[data-close-pane="panel"]')!.remove();
    actions.dispose();
  });
});
