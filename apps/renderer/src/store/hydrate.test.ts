import { describe, expect, it } from 'vitest';
import { getPreloadMock as pm } from '../test/preloadMock';
import { HISTORY, PERF } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { fullHistory, hydrate, loadMessages, loadOlderMessages, legacyStripPins, storeSources } from './hydrate';
import { runResync } from './resync';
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
  (await hydrate(host, store))();
  expect(store.getState().boot).toEqual({ status: 'error', error: 'host down', detail: 'host down' });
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

it('a catch-up after a reconnect re-syncs without touching boot', async () => {
  const host = createFakeHost({ 'attention.list': () => [], 'session.list': () => [makeSession({ id: 'fresh', projectId: 'p1' })] });
  const store = createIdxStore('w1', { boot: { status: 'ready', error: null }, windowProjectIds: ['p1'] });
  const offs = storeSources(host, store);
  await runResync();
  offs.forEach((off) => off());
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

it('an expanded panel comes back expanded after a reload; a closed panel never comes back expanded', async () => {
  for (const [open, want] of [[true, true], [false, false]] as const) {
    const host = createFakeHost({
      'project.list': () => [makeProject({ id: 'p1' })],
      'window.list': () => [{ id: 'w1', bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds: ['p1'], activeProjectId: 'p1',
        layout: { sidebarOpen: true, rightPanel: { open, tab: 'files' }, panelExpanded: true } } as never],
      'session.list': () => [],
      'profile.list': () => [makeProfile()],
    });
    const store = createIdxStore('w1');
    await hydrate(host, store);
    expect(store.getState().panelMaximized).toBe(want);
  }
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

describe('mergePage: streamed text is not replaced by a shorter page', () => {
  it('keeps a strict text extension and a live-only message', async () => {
    const store = createIdxStore('w1', {
      messages: {
        s1: [
          makeMessage({ id: 'a', sessionId: 's1', role: 'assistant', parts: [textPart('Hello world')], ts: 5 }),
          makeMessage({ id: 'live', sessionId: 's1', role: 'user', parts: [textPart('new')], ts: 6 }),
        ],
      },
    });
    const host = createFakeHost({
      'session.messages': () => ({ messages: [makeMessage({ id: 'a', sessionId: 's1', role: 'assistant', parts: [textPart('Hello')], ts: 5 })], pendingPermissions: [] }),
    });
    await loadMessages(host, store, 's1');
    const rows = store.getState().messages.s1 ?? [];
    expect(rows.find((m) => m.id === 'a')?.parts).toEqual([textPart('Hello world')]);
    expect(rows.some((m) => m.id === 'live')).toBe(true);
  });

  it('joins text parts before treating live text as an extension', async () => {
    const live = makeMessage({ id: 'a', sessionId: 's1', role: 'assistant', parts: [textPart('ABCD!')], ts: 5 });
    const store = createIdxStore('w1', { messages: { s1: [live] } });
    const host = createFakeHost({
      'session.messages': () => ({
        messages: [makeMessage({ id: 'a', sessionId: 's1', role: 'assistant', parts: [textPart('AB'), textPart('CD')], ts: 5 })],
        pendingPermissions: [],
      }),
    });
    await loadMessages(host, store, 's1');
    expect(store.getState().messages.s1?.[0]?.parts).toEqual([textPart('ABCD!')]);
  });

  it('keeps the page when its text is longer, different, or equal', async () => {
    const longer = createIdxStore('w1', { messages: { s1: [makeMessage({ id: 'a', sessionId: 's1', role: 'assistant', parts: [textPart('Hello')], ts: 5 })] } });
    await loadMessages(createFakeHost({
      'session.messages': () => ({ messages: [makeMessage({ id: 'a', sessionId: 's1', role: 'assistant', parts: [textPart('Hello world')], ts: 5 })], pendingPermissions: [] }),
    }), longer, 's1');
    expect(longer.getState().messages.s1?.find((m) => m.id === 'a')?.parts).toEqual([textPart('Hello world')]);

    const different = createIdxStore('w1', { messages: { s1: [makeMessage({ id: 'a', sessionId: 's1', role: 'assistant', parts: [textPart('Hello world')], ts: 5 })] } });
    await loadMessages(createFakeHost({
      'session.messages': () => ({ messages: [makeMessage({ id: 'a', sessionId: 's1', role: 'assistant', parts: [textPart('Goodbye')], ts: 5 })], pendingPermissions: [] }),
    }), different, 's1');
    expect(different.getState().messages.s1?.find((m) => m.id === 'a')?.parts).toEqual([textPart('Goodbye')]);

    const page = makeMessage({ id: 'a', sessionId: 's1', role: 'assistant', parts: [textPart('Hello')], ts: 5, checkpointId: 'cp' });
    const equal = createIdxStore('w1', { messages: { s1: [makeMessage({ id: 'a', sessionId: 's1', role: 'assistant', parts: [textPart('Hello')], ts: 5 })] } });
    await loadMessages(createFakeHost({ 'session.messages': () => ({ messages: [page], pendingPermissions: [] }) }), equal, 's1');
    expect(equal.getState().messages.s1?.[0]?.checkpointId).toBe('cp');
  });

  it('keeps live when thinking grew and live text is at least as long; otherwise the page', async () => {
    const live = makeMessage({
      id: 'a', sessionId: 's1', role: 'assistant', ts: 5,
      parts: [{ type: 'thinking', text: 'considering more' }, textPart('Hi')],
    });
    const store = createIdxStore('w1', { messages: { s1: [live] } });
    await loadMessages(createFakeHost({
      'session.messages': () => ({
        messages: [makeMessage({ id: 'a', sessionId: 's1', role: 'assistant', ts: 5, parts: [{ type: 'thinking', text: 'considering' }, textPart('Hi')] })],
        pendingPermissions: [],
      }),
    }), store, 's1');
    expect(store.getState().messages.s1?.[0]?.parts).toEqual(live.parts);

    const page = makeMessage({
      id: 'b', sessionId: 's2', role: 'assistant', ts: 5,
      parts: [{ type: 'thinking', text: 'considering' }, textPart('Hi there')],
    });
    const store2 = createIdxStore('w1', {
      messages: { s2: [makeMessage({ id: 'b', sessionId: 's2', role: 'assistant', ts: 5, parts: [{ type: 'thinking', text: 'considering more' }, textPart('Hi')] })] },
    });
    await loadMessages(createFakeHost({ 'session.messages': () => ({ messages: [page], pendingPermissions: [] }) }), store2, 's2');
    expect(store2.getState().messages.s2?.[0]?.parts).toEqual(page.parts);
  });
});

describe('loadOlderMessages order and hasMore', () => {
  it('sorts by ts when a live row lands between the older page and the cursor head', async () => {
    const head = makeMessage({ id: 'c5', sessionId: 's1', role: 'assistant', parts: [textPart('five')], ts: 5 });
    const live = makeMessage({ id: 'live', sessionId: 's1', role: 'user', parts: [textPart('three')], ts: 3 });
    const page = [1, 2, 4].map((ts) => makeMessage({ id: `p${ts}`, sessionId: 's1', role: 'assistant', parts: [textPart(String(ts))], ts }));
    let release: (v: { messages: ReturnType<typeof makeMessage>[]; pendingPermissions: [] }) => void = () => {};
    const host = createFakeHost({ 'session.messages': () => new Promise((r) => { release = r; }) });
    const store = createIdxStore('w1', { messages: { s1: [head] }, history: { s1: { hasMore: true, loadingOlder: false } } });
    const pending = loadOlderMessages(host, store, 's1');
    expect(host.calls.at(-1)).toMatchObject({ method: 'session.messages', params: { beforeTs: 5, beforeId: 'c5' } });
    store.setState({ messages: { s1: [live, head] } });
    release({ messages: page, pendingPermissions: [] });
    expect(await pending).toBe(3);
    expect(store.getState().messages.s1?.map((m) => m.ts)).toEqual([1, 2, 3, 4, 5]);
  });

  it('sorts by ts only, so equal timestamps keep the order they already had', async () => {
    const head = makeMessage({ id: 'c', sessionId: 's1', role: 'assistant', parts: [textPart('c')], ts: 1 });
    const later = makeMessage({ id: 'd', sessionId: 's1', role: 'user', parts: [textPart('d')], ts: 2 });
    const older = [
      makeMessage({ id: 'b', sessionId: 's1', role: 'assistant', parts: [textPart('b')], ts: 2 }),
      makeMessage({ id: 'a', sessionId: 's1', role: 'assistant', parts: [textPart('a')], ts: 2 }),
    ];
    let release: (v: { messages: ReturnType<typeof makeMessage>[]; pendingPermissions: [] }) => void = () => {};
    const host = createFakeHost({ 'session.messages': () => new Promise((r) => { release = r; }) });
    const store = createIdxStore('w1', { messages: { s1: [head] }, history: { s1: { hasMore: true, loadingOlder: false } } });
    const pending = loadOlderMessages(host, store, 's1');
    store.setState({ messages: { s1: [head, later] } });
    release({ messages: older, pendingPermissions: [] });
    await pending;
    expect(store.getState().messages.s1?.map((m) => m.id)).toEqual(['c', 'b', 'a', 'd']);
  });

  it('a full page of rows already loaded clears hasMore and returns 0', async () => {
    const page = Array.from({ length: HISTORY.pageSize }, (_, i) => makeMessage({
      id: `p${i}`, sessionId: 's1', role: 'assistant', parts: [textPart(String(i))], ts: i + 1,
    }));
    const head = makeMessage({ id: 'head', sessionId: 's1', role: 'user', parts: [textPart('head')], ts: 100_000 });
    const host = createFakeHost({ 'session.messages': () => ({ messages: page, pendingPermissions: [] }) });
    const store = createIdxStore('w1', {
      messages: { s1: [head, ...page] },
      history: { s1: { hasMore: true, loadingOlder: false } },
    });
    expect(await loadOlderMessages(host, store, 's1')).toBe(0);
    expect(store.getState().history.s1).toMatchObject({ hasMore: false, loadingOlder: false });
    expect(store.getState().messages.s1?.[0]?.id).toBe('head');
    expect(store.getState().messages.s1).toHaveLength(HISTORY.pageSize + 1);
  });
});

it('fullHistory sorts by ts when an older page runs past the loaded head', async () => {
  const head = makeMessage({ id: 'head', sessionId: 's1', role: 'assistant', parts: [textPart('h')], ts: 10 });
  const host = createFakeHost({
    'session.messages': () => ({
      messages: [
        makeMessage({ id: 'a', sessionId: 's1', role: 'assistant', parts: [textPart('a')], ts: 1 }),
        makeMessage({ id: 'b', sessionId: 's1', role: 'assistant', parts: [textPart('b')], ts: 12 }),
      ],
      pendingPermissions: [],
    }),
  });
  const store = createIdxStore('w1', { messages: { s1: [head] }, history: { s1: { hasMore: true, loadingOlder: false } } });
  expect((await fullHistory(host, store, 's1')).map((m) => m.ts)).toEqual([1, 10, 12]);
  expect(store.getState().messages.s1).toEqual([head]);
});

describe('ticket 110 migration: quick chats pinned to a strip become pinned sandbox projects', () => {
  const f = makeProject({ id: 'f', kind: 'repo', name: 'idx', quick: false });
  const c1 = makeProject({ id: 'c1', kind: 'sandbox', name: 'chat-one', quick: true });
  const c2 = makeProject({ id: 'c2', kind: 'sandbox', name: 'chat-two', quick: true });
  const c3 = makeProject({ id: 'c3', kind: 'sandbox', name: 'chat-three', quick: true });
  const sessions = [makeSession({ id: 's1', projectId: 'c1' }), makeSession({ id: 's2', projectId: 'c2' }), makeSession({ id: 's3', projectId: 'c3' })];
  const host = (layout: Record<string, unknown>) => {
    const pinned = new Set<string>();
    const h = createFakeHost({
      'project.list': () => [f, c1, c2, c3],
      'window.list': () => [{ id: 'w1', bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds: ['f', 'c1', 'c2', 'c3'], activeProjectId: 'c3', layout } as never],
      'session.list': ({ projectId }) => sessions.filter((x) => !projectId || x.projectId === projectId),
      'project.setPinned': ({ projectId }) => { pinned.add(projectId); return { ...[c1, c2, c3].find((p) => p.id === projectId)!, pinned: true, pinRank: pinned.size, quick: false }; },
    });
    return { h, pinned };
  };

  it('a strip-pinned quick chat is pinned on the host and keeps its tab; unpinned quick chats leave the window list (nothing lost)', async () => {
    const store = createIdxStore('w1');
    const { h, pinned } = host({ pinnedChats: ['c1'] });
    await hydrate(h, store);
    const s = store.getState();
    expect([...pinned]).toEqual(['c1']);
    expect(s.projects.c1).toMatchObject({ pinned: true, quick: false });
    expect(s.windowProjectIds).toEqual(['f', 'c1', 'c3']);
    expect(s.activeProjectId).toBe('c3');
    expect(stripOrder(s)).toEqual(['f', 'c1']);
    expect(sidebarChats(s).map((r) => r.project.id).sort()).toEqual(['c2', 'c3']);
  });

  it('no saved pins: nothing is pinned; a window list never keeps quick chats that are not in front', async () => {
    const store = createIdxStore('w1');
    const { h, pinned } = host({});
    await hydrate(h, store);
    expect(pinned.size).toBe(0);
    expect(store.getState().windowProjectIds).toEqual(['f', 'c3']);
    expect(legacyStripPins(['c1', 'gone', 'f'], ['f', 'c1'], { f, c1 })).toEqual(['c1']);
  });
});

it('project.removed drops that project\'s transcripts and keeps another project\'s', async () => {
  const p1 = makeProject({ id: 'p1', kind: 'repo' });
  const p2 = makeProject({ id: 'p2', kind: 'repo' });
  const host = createFakeHost({
    'project.list': () => [p1, p2],
    'window.list': () => [{ id: 'w1', bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds: ['p1', 'p2'], activeProjectId: 'p1', layout: {} } as never],
    'session.list': ({ projectId = '' }) => [makeSession({ id: `s-${projectId}`, projectId })],
  });
  const store = createIdxStore('w1');
  const off = await hydrate(host, store);
  const stay = makeMessage({ id: 'keep', sessionId: 's-p2', role: 'assistant', parts: [textPart('stay')] });
  store.setState({
    messages: {
      's-p1': [makeMessage({ id: 'gone', sessionId: 's-p1', role: 'assistant', parts: [textPart('gone')] })],
      's-p2': [stay],
    },
    messagesLoad: { 's-p1': { status: 'ready', error: null }, 's-p2': { status: 'ready', error: null } },
    history: { 's-p1': { hasMore: false, loadingOlder: false }, 's-p2': { hasMore: true, loadingOlder: false } },
    permissions: { 's-p1': [makePermission({ id: 'perm-p1', sessionId: 's-p1' })], 's-p2': [makePermission({ id: 'perm-p2', sessionId: 's-p2' })] },
    live: { 's-p1': true, 's-p2': true },
    activity: { 's-p1': { kind: 'compacting' }, 's-p2': { kind: 'compacting' } },
    liveUsage: { 's-p1': { inputTokens: 3 }, 's-p2': { inputTokens: 4 } },
    sending: { 's-p1': 1, 's-p2': 2 },
    outgoing: { 's-p1': [], 's-p2': [] },
    columns: { p1: { slots: ['s-p1'], focus: 0 }, p2: { slots: ['s-p2'], focus: 0 } },
    activeSessionByProject: { p1: 's-p1', p2: 's-p2' },
  });
  host.emit('project.removed', { id: 'p1' });
  const s = store.getState();
  expect(s.messages['s-p1']).toBeUndefined();
  expect(s.messages['s-p2']).toEqual([stay]);
  expect(s.messagesLoad['s-p1']).toBeUndefined();
  expect(s.messagesLoad['s-p2']?.status).toBe('ready');
  expect(s.history['s-p1']).toBeUndefined();
  expect(s.history['s-p2']?.hasMore).toBe(true);
  expect(s.permissions['s-p1']).toBeUndefined();
  expect(s.permissions['s-p2']).toHaveLength(1);
  expect(s.live['s-p1']).toBeUndefined();
  expect(s.live['s-p2']).toBe(true);
  expect(s.activity['s-p1']).toBeUndefined();
  expect(s.activity['s-p2']).toEqual({ kind: 'compacting' });
  expect(s.liveUsage['s-p1']).toBeUndefined();
  expect(s.liveUsage['s-p2']).toEqual({ inputTokens: 4 });
  expect(s.sending['s-p1']).toBeUndefined();
  expect(s.sending['s-p2']).toBe(2);
  expect(s.outgoing['s-p1']).toBeUndefined();
  expect(s.outgoing['s-p2']).toEqual([]);
  expect(s.columns.p1).toBeUndefined();
  expect(s.columns.p2).toEqual({ slots: ['s-p2'], focus: 0 });
  expect(s.activeSessionByProject.p1).toBeUndefined();
  expect(s.activeSessionByProject.p2).toBe('s-p2');
  expect(s.sessions['s-p1']).toBeUndefined();
  expect(s.sessions['s-p2']).toBeDefined();
  expect(s.projects.p1).toBeUndefined();
  expect(s.windowProjectIds).toEqual(['p2']);
  off();
});
