import { expect, it } from 'vitest';
import { HISTORY, PERF } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { fullHistory, hydrate, loadMessages, refresh } from './hydrate';
import { makePermission } from '../test/fixtures';
import { createIdxStore } from './store';

it('hydrates window projects, sessions, attention, profiles and applies events', async () => {
  const p1 = makeProject({ id: 'p1' });
  const p2 = makeProject({ id: 'p2' });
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
    'project.list': () => [makeProject({ id: 'p1' }), makeProject({ id: 'p2' })],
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
