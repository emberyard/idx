import { describe, expect, it, vi } from 'vitest';
import { layoutFromWire, layoutToWire } from '../host/client';
import { createFakeHost } from '../test/fakeHost';
import { getPreloadMock as pm } from '../test/preloadMock';
import { makeAttention, makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { createActions } from './actions';
import { hydrate } from './hydrate';
import { DEFAULT_NAV, navFromSaved } from './nav';
import { homeProjectList, projectLabel, projectSummary, sessionLabel } from './selectors';
import { createIdxStore } from './store';

const ready = { status: 'ready' as const, error: null };

/** ticket 66: one quick chat = one conversation. */
function quickChatSetup() {
  const store = createIdxStore('w1', {
    activeProjectId: 'c1', windowProjectIds: ['c1'],
    projects: { c1: makeProject({ id: 'c1', name: 'Fix the build', kind: 'sandbox' }) },
    sessions: { s1: makeSession({ id: 's1', projectId: 'c1', title: 'Fix the build', providerSessionId: 'prov' }) },
    messages: { s1: [makeMessage({ id: 'm1', sessionId: 's1', role: 'user', parts: [textPart('fix the build')] })] },
    messagesLoad: { s1: ready },
    activeSessionByProject: { c1: 's1' },
    draft: { model: null, mode: 'ask', profileId: 'personal' },
    boot: ready,
  });
  const host = createFakeHost({
    'session.create': (p) => makeSession({ id: 'new', projectId: p.projectId }),
    'session.fork': () => makeSession({ id: 'fork', projectId: 'c1', title: 'Fix the build (fork)' }),
  });
  return { store, host, actions: createActions(host, store) };
}

describe('ticket 108/110: a quick chat is a project: ⌘T and Fork just work', () => {
  it('⌘T starts a second chat right away (no dialog); the host lists the quick chat under Projects', async () => {
    const { store, host, actions } = quickChatSetup();
    // The tab in front is the quick chat's only (non-blank) chat: ⌘T adds another one.
    await actions.newSession();
    await actions.send({ text: 'hi', attachments: [], mode: 'send' });
    expect(host.calls.find((c) => c.method === 'session.create')?.params).toMatchObject({ projectId: 'c1' });
    expect(store.getState().activeSessionByProject.c1).toBe('new');
    expect(host.calls.map((c) => c.method)).not.toContain('project.saveAsProject');
    actions.dispose();
  });

  it('Fork forks at once', async () => {
    const { host, actions } = quickChatSetup();
    expect((await actions.forkSession('s1'))?.id).toBe('fork');
    expect(host.calls.find((c) => c.method === 'session.fork')?.params).toEqual({ sessionId: 's1' });
    actions.dispose();
  });

  it('Keep as project: the folder dialog starts in ~/code (purpose keep); cancelling changes nothing', async () => {
    const { store, host, actions } = quickChatSetup();
    vi.mocked(pm().pickFolder).mockResolvedValueOnce(null);
    await actions.keepProject('c1');
    expect(vi.mocked(pm().pickFolder)).toHaveBeenLastCalledWith(expect.objectContaining({ purpose: 'keep', buttonLabel: 'Keep Here' }));
    expect(store.getState().projects.c1?.kind).toBe('sandbox');
    expect(host.calls.map((c) => c.method)).not.toContain('project.promote');
    actions.dispose();
  });

  it('typing in a quick chat whose view was closed continues its one conversation', async () => {
    const { store, host, actions } = quickChatSetup();
    store.setState({ activeSessionByProject: { c1: null } });
    expect(await actions.send({ text: 'and the tests', attachments: [], mode: 'send' })).toMatchObject({ sent: true });
    expect(host.calls.find((c) => c.method === 'session.send')?.params).toMatchObject({ sessionId: 's1' });
    expect(host.calls.map((c) => c.method)).not.toContain('session.create');
    actions.dispose();
  });

  it('a real project still gets a new chat on ⌘T', async () => {
    const { store, host, actions } = quickChatSetup();
    store.setState((s) => ({ projects: { c1: { ...s.projects.c1!, kind: 'repo' } } }));
    await actions.newSession();
    expect(host.calls.some((c) => c.method === 'session.create')).toBe(false); // a draft until the first send
    await actions.send({ text: 'hi', attachments: [], mode: 'send' });
    expect(host.calls.some((c) => c.method === 'session.create')).toBe(true);
    actions.dispose();
  });
});

describe('ticket 66: navigation state persists per window', () => {
  it('nav round-trips through the window layout, and junk falls back to the default', () => {
    const nav = { expanded: ['p1', 'p2'], quickOpen: true, quickAll: true, homeSort: 'name' as const, homeFilter: 'web', otherOpen: false, order: { projects: ['p2'], chats: { p1: ['a', 'b'] } }, projectSort: 'manual' as const, chatSort: null, sidebarOpenOnly: true };
    const wire = layoutToWire({ sidebarOpen: true, rightPanel: { open: false, tab: 'files' }, nav });
    expect(layoutFromWire(wire).nav).toEqual(nav);
    expect(navFromSaved({ expanded: [1, 'x'], homeSort: 'weird', quickOpen: 'yes' })).toEqual({ ...DEFAULT_NAV, expanded: ['x'], sidebarOpenOnly: false });
    expect(navFromSaved(null)).toEqual(DEFAULT_NAV);
    // ticket 415: a layout saved before the flag is a legacy window: its sidebar-only projects stay open once (sidebar/openOnlyMigration.ts).
    expect(navFromSaved({ expanded: [] }).sidebarOpenOnly).toBe(false);
    expect(DEFAULT_NAV.sidebarOpenOnly).toBe(true);
  });

  it('every nav change is persisted, and opening a project leaves the expanded list alone (it is This project)', async () => {
    const store = createIdxStore('w1', {
      projects: { p1: makeProject({ id: 'p1', kind: 'repo' }), p2: makeProject({ id: 'p2', kind: 'repo' }) },
      boot: ready, draft: { model: null, mode: 'ask', profileId: 'personal' },
    });
    const actions = createActions(createFakeHost(), store);
    actions.setNav({ quickOpen: true, homeSort: 'name', homeFilter: 'id' });
    actions.toggleExpanded('p2');
    expect(pm().persistWindow).toHaveBeenLastCalledWith(expect.objectContaining({
      layout: expect.objectContaining({ nav: { expanded: ['p2'], quickOpen: true, quickAll: false, homeSort: 'name', homeFilter: 'id', otherOpen: true, order: { projects: [], chats: {} }, projectSort: null, chatSort: null, sidebarOpenOnly: true } }),
    }));
    await actions.openProject('p1');
    expect(store.getState().nav.expanded).toEqual(['p2']);
    actions.openProjects();
    expect(pm().persistWindow).toHaveBeenLastCalledWith(expect.objectContaining({ activeProjectId: null }));
    actions.dispose();
  });

  it('hydrate restores the saved nav (relaunch)', async () => {
    const nav = { expanded: ['p1'], quickOpen: true, quickAll: false, homeSort: 'name', homeFilter: 'site', otherOpen: false, order: { projects: ['p1'], chats: {} }, projectSort: 'manual', chatSort: null, sidebarOpenOnly: true };
    const client = createFakeHost({
      'project.list': () => [makeProject({ id: 'p1', kind: 'repo' })],
      'window.list': () => [{ id: 'w1', bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds: [], activeProjectId: null, layout: { nav, emptyHome: true } } as never],
    });
    const store = createIdxStore('w1');
    const off = await hydrate(client, store);
    expect(store.getState().nav).toEqual(nav);
    expect(store.getState().activeProjectId).toBeNull();
    off();
  });
});

describe('ticket 66: selectors', () => {
  const now = 10_000;
  const projects = {
    a: makeProject({ id: 'a', name: 'alpha', kind: 'repo', lastOpenedAt: 100, createdAt: 1 }),
    b: makeProject({ id: 'b', name: 'beta', kind: 'repo', path: '/x/site', lastOpenedAt: 50, createdAt: 1 }),
    q: makeProject({ id: 'q', name: 'quick', kind: 'sandbox' }),
  };
  const sessions = {
    a1: makeSession({ id: 'a1', projectId: 'a', lastEventAt: 200 }),
    b1: makeSession({ id: 'b1', projectId: 'b', lastEventAt: now, status: 'working' }),
    b2: makeSession({ id: 'b2', projectId: 'b', lastEventAt: 300, status: 'needs_you' }),
    b3: makeSession({ id: 'b3', projectId: 'b', lastEventAt: 400, kind: 'shell' }),
    b4: makeSession({ id: 'b4', projectId: 'b', lastEventAt: 400, archived: true }),
  };
  const s = { projects, sessions, pendingArchive: {}, attention: [makeAttention({ sessionId: 'b2', projectId: 'b', kind: 'permission' })] };
  it('summarises status, waiting count, chat count (no terminals, no archived) and last activity', () => {
    expect(projectSummary(s, projects.b)).toMatchObject({ status: 'waiting', waiting: 1, chats: 2, lastAt: now });
    expect(projectSummary(s, projects.a)).toMatchObject({ status: 'idle', waiting: 0, chats: 1, lastAt: 200 });
  });
  it('home list: projects only, by recent activity or name, filtered by name or path', () => {
    expect(homeProjectList(s, '', 'recent').map((p) => p.project.id)).toEqual(['b', 'a']);
    expect(homeProjectList(s, '', 'name').map((p) => p.project.id)).toEqual(['a', 'b']);
    expect(homeProjectList(s, 'SITE', 'recent').map((p) => p.project.id)).toEqual(['b']);
  });
  it('last activity is the newest chat, even when an older chat is pinned', () => {
    const st = { ...s, sessions: { old: makeSession({ id: 'old', projectId: 'a', lastEventAt: 100, pinned: true }), fresh: makeSession({ id: 'fresh', projectId: 'a', lastEventAt: 9999 }) } };
    expect(projectSummary(st, projects.a).lastAt).toBe(9999);
  });
  it('a project saved from an untitled quick chat never shows its chat-<id> name', () => {
    expect(projectLabel(makeProject({ name: 'chat-abc234', kind: 'repo' }))).toBe('Untitled project');
    expect(projectLabel(makeProject({ name: 'chat-abc234', kind: 'sandbox' }))).toBe('New chat');
    expect(projectLabel(makeProject({ name: 'site', kind: 'repo' }))).toBe('site');
  });
  it('a legacy "New session" title reads "New chat"', () => {
    expect(sessionLabel({ title: 'New session' })).toBe('New chat');
    expect(sessionLabel({ title: '  ' })).toBe('New chat');
    expect(sessionLabel({ title: 'hi' })).toBe('hi');
  });
});
