import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { getPreloadMock as pm } from '../test/preloadMock';
import { makeAttention, makeSession } from '../test/fixtures';
import { createActions } from './actions';
import { createIdxStore } from './store';

function setup(status: 'idle' | 'working' | null) {
  const sessions = status ? { s1: makeSession({ id: 's1', projectId: 'p1', status }) } : {};
  const store = createIdxStore('w1', {
    activeProjectId: 'p1', windowProjectIds: ['p1'], sessions,
    activeSessionByProject: { p1: status ? 's1' : null },
    draft: { model: null, mode: 'ask', profileId: 'personal' },
    boot: { status: 'ready', error: null },
  });
  const host = createFakeHost({ 'session.create': (p) => makeSession({ id: 'new', projectId: p.projectId }) });
  return { store, host, actions: createActions(host, store) };
}

describe('actions', () => {
  it('creates a session on first send', async () => {
    const { host, store, actions } = setup(null);
    await actions.send({ text: 'hi', attachments: [], mode: 'send' });
    expect(host.calls.map((c) => c.method)).toEqual(['session.create', 'session.send']);
    expect(host.calls[0]!.params).toMatchObject({ projectId: 'p1', profileId: 'personal', kind: 'claude', permissionMode: 'ask' });
    expect(store.getState().activeSessionByProject.p1).toBe('new');
  });
  it('queues while working and flushes when the turn ends', async () => {
    const { host, store, actions } = setup('working');
    await actions.send({ text: 'next', attachments: [], mode: 'queue' });
    expect(store.getState().queued.s1).toHaveLength(1);
    expect(host.calls).toHaveLength(0);
    store.setState((s) => ({ sessions: { ...s.sessions, s1: { ...s.sessions.s1!, status: 'idle' } } }));
    await Promise.resolve();
    expect(host.calls.map((c) => c.method)).toEqual(['session.send']);
    expect(store.getState().queued.s1).toHaveLength(0);
  });
  it('redirect interrupts then sends', async () => {
    const { host, actions } = setup('working');
    await actions.send({ text: 'stop that', attachments: [], mode: 'redirect' });
    expect(host.calls.map((c) => c.method)).toEqual(['session.interrupt', 'session.send']);
  });
  it('answers permissions and jumps to the next attention item', async () => {
    const { host, store, actions } = setup('idle');
    await actions.answerPermission('s1', 'perm1', 'always');
    expect(host.calls[0]).toEqual({ method: 'session.answerPermission', params: { sessionId: 's1', permissionId: 'perm1', decision: 'always' } });
    store.setState({ attention: [makeAttention({ sessionId: 's9', projectId: 'p1' })] });
    actions.jumpToNextAttention();
    expect(store.getState().activeSessionByProject.p1).toBe('s9');
  });
  it('persists the window state through the bridge when panels toggle', async () => {
    const { actions } = setup('idle');
    actions.openPanel('diff');
    expect(pm().persistWindow).toHaveBeenLastCalledWith({
      projectIds: ['p1'], activeProjectId: 'p1', layout: { sidebarOpen: true, rightPanel: { open: true, tab: 'diff' } },
    });
  });
  it('opening a project persists the full window state (strip + active project) for restore', async () => {
    const { host, actions } = setup('idle');
    await actions.openProject('p2');
    expect(host.calls).toContainEqual({ method: 'project.open', params: { projectId: 'p2' } });
    expect(pm().persistWindow).toHaveBeenCalledWith({
      projectIds: ['p1', 'p2'], activeProjectId: 'p2', layout: { sidebarOpen: true, rightPanel: { open: false, tab: 'files' } },
    });
  });
  it('does not echo window state while booting', () => {
    const store = createIdxStore('w1');
    const host = createFakeHost();
    createActions(host, store);
    store.setState({ windowProjectIds: ['p9'], activeProjectId: 'p9' });
    expect(pm().persistWindow).not.toHaveBeenCalled();
    expect(host.calls).toHaveLength(0);
  });
  it('opens terminal tabs locally, with a claude handoff launch when given a session', async () => {
    const { host, store, actions } = setup('idle');
    const plain = await actions.openTerminal();
    const handoff = await actions.openTerminal('s1');
    expect(host.calls.filter((c) => c.method.startsWith('terminal.'))).toHaveLength(0);
    expect(store.getState().terminals.p1).toEqual([
      { id: plain },
      { id: handoff, launch: { type: 'claude-handoff', sessionId: 's1', remoteControl: false } },
    ]);
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'terminal' });
    actions.closeTerminal('p1', plain!);
    expect(store.getState().terminals.p1).toHaveLength(1);
  });
});
