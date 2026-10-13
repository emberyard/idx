import { describe, expect, it } from 'vitest';
import { getPreloadMock as pm } from '../test/preloadMock';
import { HISTORY, PERF } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { fullHistory, hydrate, loadMessages, migrateStripChats, refresh } from './hydrate';
import { sidebarChats, stripOrder } from './selectors';
import { adoptWindowState } from './reduce';
import { makePermission } from '../test/fixtures';
import { createIdxStore } from './store';

it('hydrates window projects, sessions, attention, profiles and applies events', async () => {
  const p1 = makeProject({ id: 'p1', kind: 'repo' });
  const p2 = makeProject({ id: 'p2', kind: 'repo' });
  const host = createFakeHost({
    'project.list': () => [p1, p2],
    'window.list': () => [{ id: 'w1', bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds: ['p2', 'p1'], activeProjectId: 'p2', layout: {} } as never],
    'session.list': ({ projectId = '' }) => [makeSession({ id: `s-${projectId}`, projectId })],
    'profile.list': () => [makeProfile()],
  });
  const store = createIdxStore('w1');
  const off = await hydrate(host, store);
  const s = store.getState();
  expect(s.boot.status).toBe('ready');
  expect(s.windowProjectIds).toEqual(['p2', 'p1']);
  expect(s.activeProjectId).toBe('p2');
  expect(Object.keys(s.sessions).sort()).toEqual(['s-p1', 's-p2']);
  expect(s.draft.profileId).toBe('personal');
  host.emit('session.event', { sessionId: 's-p2', type: 'message', message: makeMessage({ id: 'm', sessionId: 's-p2', role: 'assistant', parts: [textPart('ok')] }) });
  await new Promise((r) => setTimeout(r, PERF.deltaFlushFallbackMs + 20)); // messages apply on the next frame
  expect(store.getState().messages['s-p2']).toHaveLength(1);
  host.emit('attention.changed', { items: [] });
  host.setStatus('closed');
  expect(store.getState().connection).toBe('closed');
  off();
});
it('records boot failure', async () => {
  const host = createFakeHost({ 'project.list': () => { throw new Error('host down'); } });
  const store = createIdxStore('w1');
  await hydrate(host, store);
  expect(store.getState().boot).toEqual({ status: 'error', error: 'host down' });
});

it('loads history with pending permissions and restores the window layout', async () => {
  const perm = makePermission({ id: 'pp', sessionId: 's1' });
  const host = createFakeHost({
    'session.messages': () => ({ messages: [makeMessage({ id: 'm1', role: 'user', parts: [textPart('hi')] })], pendingPermissions: [perm] }),
    'project.list': () => [makeProject({ id: 'p1' })],
    'window.list': () => [{ id: 'w1', bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds: ['p1'], activeProjectId: 'p1',
      layout: { sidebarOpen: false, rightPanel: { open: true, tab: 'terminal' } } }],
  });
  const store = createIdxStore('w1');
  await hydrate(host, store);
  expect(store.getState().sidebarOpen).toBe(false);
  expect(store.getState().rightPanel).toEqual({ open: true, tab: 'terminal' });
  await loadMessages(host, store, 's1');
  expect(store.getState().messages.s1).toHaveLength(1);
  expect(store.getState().permissions.s1).toEqual([perm]);
});

it('refresh re-syncs without touching boot', async () => {
  const host = createFakeHost({ 'attention.list': () => [], 'session.list': () => [makeSession({ id: 'fresh', projectId: 'p1' })] });
  const store = createIdxStore('w1', { boot: { status: 'ready', error: null }, windowProjectIds: ['p1'] });
  await refresh(host, store);
  expect(store.getState().boot.status).toBe('ready');
  expect(store.getState().sessions.fresh).toBeDefined();
});

it('applies window.changed for this window: a project moved out disappears from the strip', async () => {
  const host = createFakeHost({
    'project.list': () => [makeProject({ id: 'p1', kind: 'repo' }), makeProject({ id: 'p2', kind: 'repo' })],
    'window.list': () => [{ id: 'w1', bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds: ['p1', 'p2'], activeProjectId: 'p2',
      layout: { sidebarOpen: true, rightPanel: { open: false, tab: 'files' } } }],
  });
  const store = createIdxStore('w1');
  await hydrate(host, store);
  const win = (projectIds: string[], id = 'w1') => ({ window: { id, bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds,
    activeProjectId: projectIds[0] ?? null, layout: { sidebarOpen: true, rightPanel: { open: false, tab: 'files' as const } } } });
  host.emit('window.changed', win(['p9'], 'w2'));
  expect(store.getState().windowProjectIds).toEqual(['p1', 'p2']);
  host.emit('window.changed', win(['p1']));
  expect(store.getState().windowProjectIds).toEqual(['p1']);
  expect(store.getState().activeProjectId).toBe('p1');
});

it('ticket 89: this window\'s own project archived elsewhere closes the project window; a main window just updates', async () => {
  const p1 = makeProject({ id: 'p1', kind: 'repo' });
  const host = createFakeHost({
    'project.list': () => [p1],
    'window.list': () => [{ id: 'w1', bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds: ['p1'], activeProjectId: 'p1', layout: { dedicatedProjectId: 'p1' } } as never],
  });
  const store = createIdxStore('w1');
  await hydrate(host, store);
  expect(store.getState().dedicatedProjectId).toBe('p1');
  host.emit('project.changed', { project: { ...p1, archived: true } });
  expect(pm().closeThisWindow).toHaveBeenCalledTimes(1);
  // The window goes as it is (no frame of an all-projects Home first).
  expect(store.getState().projects.p1?.archived).toBe(false);
  store.setState({ dedicatedProjectId: null });
  host.emit('project.changed', { project: { ...p1, archived: true } });
  expect(pm().closeThisWindow).toHaveBeenCalledTimes(1);
  expect(store.getState().projects.p1?.archived).toBe(true);
});

it('drops projects the host no longer lists (archived by sandbox cleanup) from the restored strip', async () => {
  const host = createFakeHost({
    'project.list': () => [makeProject({ id: 'p1', kind: 'repo' })],
    'window.list': () => [{ id: 'w1', bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds: ['old', 'p1'], activeProjectId: 'old', layout: {} } as never],
  });
  const store = createIdxStore('w1');
  await hydrate(host, store);
  expect(store.getState().windowProjectIds).toEqual(['p1']);
  expect(store.getState().activeProjectId).toBe('p1');
});

it('restores dragged sizes from the saved window layout (clamped)', async () => {
  const host = createFakeHost({
    'project.list': () => [makeProject({ id: 'p1' })],
    'window.list': () => [{ id: 'w1', bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds: ['p1'], activeProjectId: 'p1',
      layout: { sidebarOpen: true, rightPanel: { open: true, tab: 'files' }, sizes: { sidebar: 220, panel: 700, composer: 150 } } } as never],
    'session.list': () => [],
    'profile.list': () => [makeProfile()],
  });
  const store = createIdxStore('w1');
  await hydrate(host, store);
  expect(store.getState().sizes).toEqual({ sidebar: 220, panel: 700, composer: 150 });
});

it('applies streaming deltas and messages in one batch per frame, never after a later status event', async () => {
  const host = createFakeHost({ 'project.list': () => [makeProject({ id: 'p1' })] });
  const store = createIdxStore('w1');
  const off = await hydrate(host, store);
  host.emit('session.event', { sessionId: 's1', type: 'delta', messageId: 'a', kind: 'text', text: 'Hel' });
  host.emit('session.event', { sessionId: 's1', type: 'delta', messageId: 'a', kind: 'text', text: 'lo' });
  expect(store.getState().messages.s1).toBeUndefined();
  await new Promise((r) => setTimeout(r, PERF.deltaFlushFallbackMs + 20));
  expect(store.getState().messages.s1?.[0]?.parts).toEqual([textPart('Hello')]);
  host.emit('session.event', { sessionId: 's1', type: 'delta', messageId: 'a', kind: 'text', text: '!' });
  host.emit('session.event', { sessionId: 's1', type: 'message', message: makeMessage({ id: 'a', sessionId: 's1', role: 'assistant', parts: [textPart('Hello!')] }) });
  // a status event applies at once, after everything queued before it, in order
  host.emit('session.event', { sessionId: 's1', type: 'status', status: 'done' });
  expect(store.getState().messages.s1?.[0]?.parts).toEqual([textPart('Hello!')]);
  off();
});

it('fullHistory returns every older page plus what is loaded, without touching the store', async () => {
  const all = Array.from({ length: 2500 }, (_, i) => makeMessage({ id: `m${String(i).padStart(4, '0')}`, sessionId: 's1', role: 'assistant', parts: [textPart(String(i))], ts: i }));
  const host = createFakeHost({
    'session.messages': ({ beforeId, limit }) => {
      const end = beforeId === undefined ? all.length : all.findIndex((m) => m.id === beforeId);
      return { messages: all.slice(Math.max(0, end - (limit ?? 200)), end), pendingPermissions: [] };
    },
  });
  const loaded = all.slice(-60);
  const store = createIdxStore('w1', { messages: { s1: loaded }, history: { s1: { hasMore: true, loadingOlder: false } } });
  const out = await fullHistory(host, store, 's1');
  expect(out.map((m) => m.id)).toEqual(all.map((m) => m.id));
  expect(store.getState().messages.s1).toBe(loaded);
  expect(host.calls.every((c) => (c.params as { limit: number }).limit === HISTORY.exportPageSize)).toBe(true);
  // nothing older → no request
  const done = createIdxStore('w1', { messages: { s1: loaded }, history: { s1: { hasMore: false, loadingOlder: false } } });
  host.calls.length = 0;
  expect(await fullHistory(host, done, 's1')).toHaveLength(60);
  expect(host.calls).toHaveLength(0);
});

describe('D1 migration: open sandbox tabs become Chats-list rows', () => {
  const f = makeProject({ id: 'f', kind: 'repo', name: 'idx' });
  const c1 = makeProject({ id: 'c1', kind: 'sandbox', name: 'chat-one' });
  const c2 = makeProject({ id: 'c2', kind: 'sandbox', name: 'chat-two' });
  const c3 = makeProject({ id: 'c3', kind: 'sandbox', name: 'chat-three' });
  const sessions = [
    makeSession({ id: 's1', projectId: 'c1', pinned: true }), makeSession({ id: 's2', projectId: 'c2' }), makeSession({ id: 's3', projectId: 'c3' }),
  ];
  const host = (layout: Record<string, unknown>) => createFakeHost({
    'project.list': () => [f, c1, c2, c3],
    'window.list': () => [{ id: 'w1', bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds: ['f', 'c1', 'c2', 'c3'], activeProjectId: 'c3', layout } as never],
    'session.list': ({ projectId }) => sessions.filter((x) => !projectId || x.projectId === projectId),
  });

  it('a window saved before D1: unpinned chat tabs leave the strip (nothing lost), a pinned one stays, the chat in front stays in front', async () => {
    const store = createIdxStore('w1');
    await hydrate(host({ sidebarCollapsed: false }), store);
    const s = store.getState();
    expect(s.pinnedChats).toEqual(['c1']);
    expect(s.windowProjectIds).toEqual(['f', 'c1', 'c3']);
    expect(s.activeProjectId).toBe('c3');
    expect(stripOrder(s)).toEqual(['f', 'c1']);
    // Every chat is still there: the sidebar's Chats list shows all three.
    expect(sidebarChats(s).map((r) => r.project.id).sort()).toEqual(['c1', 'c2', 'c3']);
    expect(migrateStripChats(s)).toEqual({ pinnedChats: ['c1'], windowProjectIds: ['f', 'c1', 'c3'] });
  });

  it('a fresh window (main made it for a moved tab, empty layout) keeps its chats pinned', async () => {
    const store = createIdxStore('w1');
    await hydrate(host({ fresh: true }), store); // client.ts marks an empty wire layout fresh (client.test)
    expect(store.getState().pinnedChats).toEqual(['c1', 'c2', 'c3']);
    expect(stripOrder(store.getState())).toEqual(['f', 'c1', 'c2', 'c3']);
  });
  it('a pinned chat dragged in from another window arrives in front and keeps its tab', async () => {
    const store = createIdxStore('w1');
    await hydrate(host({ pinnedChats: [] }), store);
    expect(stripOrder(store.getState())).toEqual(['f']);
    const c9 = makeProject({ id: 'c9', kind: 'sandbox' });
    store.setState((s) => ({ projects: { ...s.projects, c9 } }));
    const st = store.getState();
    store.setState(adoptWindowState(st, { projectIds: [...st.windowProjectIds, 'c9'], activeProjectId: 'c9' }));
    expect(store.getState().pinnedChats).toEqual(['c9']);
    expect(stripOrder(store.getState())).toEqual(['f', 'c9']);
  });
  it('runs once: a window that already has pinnedChats keeps exactly those (an unpinned chat is not re-pinned)', async () => {
    const store = createIdxStore('w1');
    await hydrate(host({ pinnedChats: ['c2'] }), store);
    expect(store.getState().pinnedChats).toEqual(['c2']);
    expect(stripOrder(store.getState())).toEqual(['f', 'c2']);
    expect(store.getState().windowProjectIds).toEqual(['f', 'c2', 'c3']);
  });
});
