import { FOCUS_KEYS, GROK_ERRORS, LAYOUT, RENDERER } from '#config';
import { useToasts } from '../ui/Toast';
import { paneKey, usePaneStore } from '../panes/paneStore';
import { describe, expect, it, vi } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { getPreloadMock as pm } from '../test/preloadMock';
import { makeAttention, makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { createActions } from './actions';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { adoptFromMain } from './adoptEcho';
import { DEFAULT_SIZES } from '../shell/layout';
import { createIdxStore } from './store';
import { homeTargetProject, stripOrder } from './selectors';

const CLOSED_DRAWER = { open: false, height: LAYOUT.drawer.default };

function setup(status: 'idle' | 'working' | null) {
  const sessions = status ? { s1: makeSession({ id: 's1', projectId: 'p1', status }) } : {};
  const store = createIdxStore('w1', {
    activeProjectId: 'p1', windowProjectIds: ['p1'], sessions, projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
    activeSessionByProject: { p1: status ? 's1' : null },
    draft: { model: null, mode: 'ask', profileId: 'personal' },
    boot: { status: 'ready', error: null },
  });
  const host = createFakeHost({ 'session.create': (p) => makeSession({ id: 'new', projectId: p.projectId }) });
  return { store, host, actions: createActions(host, store) };
}

describe('actions', () => {
  it('ticket 1265: opening the panel lands on this chat\'s own panes, else on Details; never on Changes by default', () => {
    const { store, actions } = setup('idle');
    usePaneStore.setState({ byChat: {} });
    store.setState({ rightPanel: { open: false, tab: 'diff' }, messages: { s1: [makeMessage({ id: 'm1', sessionId: 's1', role: 'system', parts: [{ type: 'files_changed', files: [{ path: 'a.ts', add: 1, del: 0 }], diff: true }] })] } });
    actions.togglePanel();
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'info' });
    actions.togglePanel();
    const key = paneKey(store.getState())!;
    usePaneStore.getState().set(key, { columns: [{ id: 'c', size: 1, stacks: [{ id: 's', size: 1, tabs: ['terminal', 'files'], active: 'terminal' }] }] });
    actions.togglePanel();
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'terminal' });
    usePaneStore.setState({ byChat: {} });
  });
  it('IDX-104: New chat in a project open in another window asks main to start it THERE (newChat), nothing here', async () => {
    const { store, host, actions } = setup(null);
    store.setState((s) => ({ projects: { ...s.projects, p2: makeProject({ id: 'p2', kind: 'repo' }) } }));
    vi.mocked(pm().openPlace).mockResolvedValueOnce({ here: false });
    await actions.newChatInProject('p2');
    expect(pm().openPlace).toHaveBeenCalledWith('p2', { newChat: true });
    expect(host.calls.some((c) => c.method === 'session.create')).toBe(false);
    expect(store.getState().activeProjectId).toBe('p1');
  });
  it('IDX-104: the window asked to start the chat brings the project forward, creates it and focuses the composer once booted', async () => {
    const { store, host, actions } = setup(null);
    store.setState((s) => ({ boot: { status: 'loading', error: null }, projects: { ...s.projects, p2: makeProject({ id: 'p2', kind: 'repo' }) }, windowProjectIds: ['p1', 'p2'] }));
    const pending = actions.startNewChatHere('p2');
    await Promise.resolve();
    expect(store.getState().activeProjectId).not.toBe('p2'); // still booting: waits
    const focus = store.getState().composerFocus;
    store.setState({ boot: { status: 'ready', error: null } });
    await pending;
    // ticket 166: a draft, nothing created until the first send
    expect(host.calls.some((c) => c.method === 'session.create')).toBe(false);
    expect(store.getState().activeProjectId).toBe('p2');
    expect(store.getState().activeSessionByProject.p2 ?? null).toBeNull();
    expect(store.getState().composerFocus).toBeGreaterThan(focus);
  });
  it('an already-error boot resolves the new-chat wait immediately', async () => {
    vi.useFakeTimers();
    try {
      const { store, actions } = setup('idle');
      store.setState({ boot: { status: 'error', error: 'down' } });
      let settled = false;
      const pending = actions.startNewChatHere('p1').then(() => { settled = true; });
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      expect(settled).toBe(true);
      expect(store.getState().activeProjectId).toBe('p1');
      expect(store.getState().activeSessionByProject.p1).toBe('s1');
      await pending;
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });
  it('dispose cancels an in-flight boot wait so a later ready does not open a draft', async () => {
    vi.useFakeTimers();
    try {
      const { store, actions } = setup('idle');
      store.setState({ boot: { status: 'loading', error: null } });
      const pending = actions.startNewChatHere('p1');
      actions.dispose();
      store.setState({ boot: { status: 'ready', error: null } });
      await pending;
      expect(store.getState().activeSessionByProject.p1).toBe('s1');
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });
  it('IDX-53 / ticket 633 ⌘W by area: Settings, the chat view, then nothing in the chat area; the drawer, panel and project tab only from their own area; ⌘⇧T undoes each', async () => {
    const { store, actions } = setup('idle');
    store.setState((s) => ({ view: 'settings', rightPanel: { open: true, tab: 'diff' }, drawer: { ...s.drawer, open: true },
      projects: { ...s.projects, p2: makeProject({ id: 'p2', kind: 'repo' }) }, windowProjectIds: ['p1', 'p2'] }));
    const steps: string[] = [];
    for (let i = 0; i < 4; i++) steps.push(await actions.closeFocused('main'));
    expect(steps).toEqual(['settings', 'chat', 'none', 'none']); // never falls through to the drawer, the panel or the project
    expect(store.getState().drawer.open).toBe(true);
    expect(store.getState().rightPanel.open).toBe(true);
    expect(store.getState().windowProjectIds).toEqual(['p1', 'p2']);
    steps.push(await actions.closeFocused('drawer'), await actions.closeFocused('panel'), await actions.closeFocused('strip'));
    expect(steps.slice(4)).toEqual(['drawer', 'panel', 'project']);
    expect(store.getState().activeSessionByProject.p1).toBeNull(); // deselected, never archived
    expect(store.getState().sessions.s1?.archived).toBeFalsy();
    expect(store.getState().windowProjectIds).toEqual(['p2']);
    expect(store.getState().activeProjectId).toBe('p2');
    // ⌘⇧T brings them back newest first: the tab, the panel, the drawer, the chat.
    await actions.reopenClosed();
    expect(store.getState().windowProjectIds).toEqual(['p1', 'p2']);
    expect(store.getState().activeProjectId).toBe('p1');
    await actions.reopenClosed();
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'diff' });
    await actions.reopenClosed();
    expect(store.getState().drawer.open).toBe(true);
    await actions.reopenClosed();
    expect(store.getState().activeSessionByProject.p1).toBe('s1');
  });
  it('ticket 1514: Reopen says "Nothing to reopen" only after a real attempt, never while the window is still starting', async () => {
    const { store, actions } = setup('idle');
    const said = () => useToasts.getState().items.filter((x) => x.title === FOCUS_KEYS.nothingToReopen).length;
    useToasts.setState({ items: [] });
    store.setState({ boot: { status: 'loading', error: null } });
    await actions.reopenClosed();
    expect(said()).toBe(0);
    store.setState({ boot: { status: 'ready', error: null } });
    await actions.reopenClosed();
    expect(said()).toBe(1);
  });
  it('IDX-53 ⌘W with focus in the panel or drawer closes that pane first, the chat stays', async () => {
    const { store, actions } = setup('idle');
    store.setState((s) => ({ rightPanel: { open: true, tab: 'files' }, drawer: { ...s.drawer, open: true } }));
    expect(await actions.closeFocused('panel')).toBe('panel');
    expect(store.getState().rightPanel.open).toBe(false);
    expect(await actions.closeFocused('drawer')).toBe('drawer');
    expect(store.getState().drawer.open).toBe(false);
    expect(store.getState().activeSessionByProject.p1).toBe('s1');
  });
  it('IDX-53 ⌘W on a Browser / Terminal panel asks that panel to close its tab; the last one takes the panel along', async () => {
    const { registerPanelCloser } = await import('./closeFocused');
    const { store, actions } = setup('idle');
    store.setState({ rightPanel: { open: true, tab: 'terminal' } });
    const results = ['closed', 'last'] as const;
    let n = 0;
    const off = registerPanelCloser('terminal', async () => results[n++]!);
    await actions.closeFocused('panel');
    expect(store.getState().rightPanel.open).toBe(true); // other tabs remain
    await actions.closeFocused('panel');
    expect(store.getState().rightPanel.open).toBe(false); // that was the last one
    off();
    // A pending close (it asked first) changes nothing yet.
    store.setState({ rightPanel: { open: true, tab: 'terminal' } });
    const off2 = registerPanelCloser('terminal', async () => 'pending');
    await actions.closeFocused('panel');
    expect(store.getState().rightPanel.open).toBe(true);
    off2();
  });
  it('IDX-53 a main window stops at Home (never closes); a project window closes once its project tab is gone (from the strip, ticket 633)', async () => {
    const { store, actions } = setup(null);
    expect(await actions.closeFocused('main')).toBe('none'); // ticket 633: the empty chat area never closes the project tab
    expect(store.getState().windowProjectIds).toEqual(['p1']);
    expect(await actions.closeFocused('strip')).toBe('project');
    expect(store.getState().activeProjectId).toBeNull();
    expect(store.getState().windowProjectIds).toEqual([]);
    expect(await actions.closeFocused('main')).toBe('none');
    expect(await actions.closeFocused('strip')).toBe('none');
    expect(pm().closeThisWindow).not.toHaveBeenCalled();
    store.setState({ dedicatedProjectId: 'p1', windowProjectIds: ['p1'], activeProjectId: 'p1', view: 'chat' });
    expect(await actions.closeFocused('main')).toBe('none');
    expect(pm().closeThisWindow).not.toHaveBeenCalled();
    expect(await actions.closeFocused('strip')).toBe('project');
    expect(pm().closeThisWindow).toHaveBeenCalledTimes(1);
    // A pop-out window closes itself (its view docks back).
    store.setState({ windowKind: 'view' });
    expect(await actions.closeFocused('main')).toBe('window');
    expect(pm().closeThisWindow).toHaveBeenCalledTimes(2);
  });
  it('creates a session on first send', async () => {
    const { host, store, actions } = setup(null);
    await actions.send({ text: 'hi', attachments: [], mode: 'send' });
    expect(host.calls.map((c) => c.method)).toEqual(['session.create', 'session.send']);
    expect(host.calls[0]!.params).toMatchObject({ projectId: 'p1', profileId: 'personal', kind: 'claude', permissionMode: 'ask' });
    expect(store.getState().activeSessionByProject.p1).toBe('new');
  });
  it('IDX-726: the ticket loaded into a draft tags the chat the first send creates, once; a failed tag never stops the chat', async () => {
    const { host, store, actions } = setup(null);
    store.setState({ ticketPending: { projectId: 'p1', key: 'IDX-123' } });
    await actions.send({ text: 'IDX-123: Fix it', attachments: [], mode: 'send' });
    expect(host.calls.filter((c) => c.method === 'jira.tag').map((c) => c.params)).toEqual([{ sessionId: 'new', key: 'IDX-123' }]);
    expect(store.getState().ticketPending).toBeNull();
    // another project's pending ticket is not used, and a draft without one tags nothing
    const other = setup(null);
    other.store.setState({ ticketPending: { projectId: 'p9', key: 'IDX-9' } });
    await other.actions.send({ text: 'hi', attachments: [], mode: 'send' });
    expect(other.host.calls.some((c) => c.method === 'jira.tag')).toBe(false);
  });
  it('ticket 63: a send while working goes to the host at once (the host queues it into the turn); nothing is held here', async () => {
    const { host, store, actions } = setup('working');
    await actions.send({ text: 'next', attachments: [], mode: 'queue' });
    expect(host.calls).toEqual([{ method: 'session.send', params: { sessionId: 's1', text: 'next', clientId: expect.any(String), attachments: [] } }]);
    expect(store.getState().queued.s1 ?? []).toEqual([]);
  });
  it('redirect is one send, so the text is never lost between two requests', async () => {
    const { host, actions } = setup('working');
    await actions.send({ text: 'stop that', attachments: [], mode: 'redirect' });
    expect(host.calls.map((c) => c.method)).toEqual(['session.send']);
  });
  it('newChat(prompt) quick-starts a chat, opens it here, selects the session and asks for composer focus', async () => {
    const { host, store, actions } = setup(null);
    host.handlers['session.quickStart'] = () => ({
      project: makeProject({ id: 'chat1', name: 'chat-abc234' }),
      session: makeSession({ id: 'sq', projectId: 'chat1' }),
    });
    const s = await actions.newChat('first prompt');
    expect(s?.id).toBe('sq');
    expect(host.calls.map((c) => c.method)).toEqual(['session.quickStart', 'project.open']); // sessions already known: no session.list
    expect(host.calls[0]!.params).toEqual({ permissionMode: 'ask', asPicked: true, firstPrompt: 'first prompt', profileId: 'personal' });
    const st = store.getState();
    expect(st.windowProjectIds).toEqual(['p1', 'chat1']);
    // D1: the quick chat opens selected without a strip tab (it lives in the sidebar's Chats list).
    expect(stripOrder(st)).toEqual(['p1']);
    expect(st.activeProjectId).toBe('chat1');
    expect(st.activeSessionByProject.chat1).toBe('sq');
    expect(st.projects.chat1?.kind).toBe('sandbox');
    expect(st.composerFocus).toBe(1);
  });
  it('New chat in flight: nothing is sent to the session still in front; Send works again once the new chat is selected', async () => {
    const { host, store, actions } = setup('idle');
    let finish: () => void = () => {};
    host.handlers['session.quickStart'] = () => new Promise((resolve) => {
      finish = () => resolve({ project: makeProject({ id: 'chat1', name: 'chat-abc234' }), session: makeSession({ id: 'sq', projectId: 'chat1' }) });
    });
    const opening = actions.newChat('first prompt');
    expect(store.getState().startingChat).toBe(true);
    await actions.send({ text: 'meant for the new chat', attachments: [], mode: 'send' });
    expect(host.calls.filter((c) => c.method === 'session.send')).toEqual([]);
    finish();
    await opening;
    expect(store.getState().startingChat).toBe(false);
    await actions.send({ text: 'meant for the new chat', attachments: [], mode: 'send' });
    expect(host.calls.filter((c) => c.method === 'session.send').map((c) => (c.params as { sessionId: string }).sessionId)).toEqual(['sq']);
  });
  it('a failed New chat clears the in-flight flag', async () => {
    const { host, store, actions } = setup(null);
    host.handlers['session.quickStart'] = () => Promise.reject(new Error('disk full'));
    await actions.newChat('first prompt');
    expect(store.getState().startingChat).toBe(false);
  });
  it('newChat failure leaves the window as it was', async () => {
    const { host, store, actions } = setup(null);
    host.handlers['session.quickStart'] = () => Promise.reject(new Error('disk full'));
    expect(await actions.newChat('first prompt')).toBeNull();
    expect(store.getState().activeProjectId).toBe('p1');
    expect(store.getState().composerFocus).toBe(0);
  });
  it('ticket 108 keepProject moves a sandbox to the picked folder; cancelling the picker does nothing; a folder project has no Keep', async () => {
    const { host, store, actions } = setup(null);
    store.setState((s) => ({ projects: { ...s.projects, p1: makeProject({ id: 'p1', kind: 'sandbox', quick: false }) } }));
    await actions.keepProject('p1');
    expect(host.calls).toHaveLength(0);
    vi.mocked(pm().pickFolder).mockResolvedValueOnce('/Users/me/Code');
    host.handlers['project.promote'] = (p) => makeProject({ id: p.projectId, kind: 'repo', quick: false, path: `${p.destDir}/notes` });
    await actions.keepProject('p1');
    expect(host.calls.find((c) => c.method === 'project.promote')).toEqual({ method: 'project.promote', params: { projectId: 'p1', destDir: '/Users/me/Code' } });
    expect(store.getState().projects.p1?.kind).toBe('repo');
    vi.mocked(pm().pickFolder).mockClear();
    await actions.keepProject('p1');
    expect(pm().pickFolder).not.toHaveBeenCalled();
  });
  it('answers permissions and jumps to the next attention item', async () => {
    const { host, store, actions } = setup('idle');
    await actions.answerPermission('s1', 'perm1', 'always');
    expect(host.calls[0]).toEqual({ method: 'session.answerPermission', params: { sessionId: 's1', permissionId: 'perm1', decision: 'always' } });
    store.setState((s) => ({ sessions: { ...s.sessions, s9: makeSession({ id: 's9', projectId: 'p1' }) }, attention: [makeAttention({ sessionId: 's9', projectId: 'p1' })] }));
    actions.jumpToNextAttention();
    await vi.waitFor(() => expect(store.getState().activeSessionByProject.p1).toBe('s9'));
  });
  it('jumps to the previous attention item (newest when this chat is not waiting)', async () => {
    const { store, actions } = setup('idle');
    store.setState((s) => ({
      sessions: { ...s.sessions, s8: makeSession({ id: 's8', projectId: 'p1' }), s9: makeSession({ id: 's9', projectId: 'p1' }) },
      attention: [makeAttention({ sessionId: 's8', projectId: 'p1', since: 1 }), makeAttention({ sessionId: 's9', projectId: 'p1', since: 2 })],
    }));
    actions.jumpToPrevAttention();
    await vi.waitFor(() => expect(store.getState().activeSessionByProject.p1).toBe('s9'));
  });
  it('ticket 110: pinning a quick chat makes it a pinned sandbox project at once; another window holding it keeps it', async () => {
    const { host, store, actions } = setup(null);
    store.setState((s) => ({ projects: { ...s.projects, c9: makeProject({ id: 'c9', kind: 'sandbox', quick: true }) }, openByWindow: { [s.windowId]: s.windowProjectIds, other: ['c9'] } }));
    host.handlers['project.setPinned'] = (p) => makeProject({ id: p.projectId, kind: 'sandbox', quick: false, pinned: true, pinRank: 1 });
    await actions.pinProject('c9', true);
    expect(store.getState().projects.c9).toMatchObject({ pinned: true, quick: false });
    expect(store.getState().windowProjectIds).not.toContain('c9');
  });
  it('ticket 76 / IDX-456: New chat (⌘N with no prompt) in a project window is that project\'s blank chat; Projects there opens the switcher', async () => {
    const { store, actions } = setup(null);
    store.setState({ dedicatedProjectId: 'p1', windowProjectIds: ['p1'], activeProjectId: 'p1' });
    await actions.newChat();
    expect(store.getState().activeProjectId).toBe('p1');
    expect(store.getState().activeSessionByProject.p1).toBeNull();
    actions.openProjects();
    expect(store.getState()).toMatchObject({ activeProjectId: 'p1', view: 'chat', paletteOpen: true, paletteScope: 'recent' });
    store.setState({ dedicatedProjectId: null, paletteOpen: false, activeProjectId: 'p1' });
    // ticket 1388: in a main window New chat is always the start screen (no project), also with a project in front; the In chip picks a project.
    await actions.newChat();
    expect(store.getState()).toMatchObject({ activeProjectId: null, homeIn: null, view: 'chat' }); // ticket 1734: a normal chat, the front project is not selected
    expect(homeTargetProject(store.getState())).toBeNull();
    store.setState({ homeIn: 'p1' });
    await actions.newChat(); // again, on the start screen: the choice stays
    expect(store.getState().homeIn).toBe('p1');
    actions.placeNewChat(null);
    expect(store.getState()).toMatchObject({ activeProjectId: null, homeIn: null, view: 'chat' });
    // With nothing in front (Home, Projects) it is the project-less page.
    store.setState({ activeProjectId: null });
    await actions.newChat();
    expect(store.getState()).toMatchObject({ activeProjectId: null, view: 'chat', homeIn: null }); // launch / nothing in front: no project selected
    expect(homeTargetProject(store.getState())).toBeNull();
  });
  it('IDX-456: Projects in a main window is the Projects page (nothing in front, tabs kept); All projects and All quick chats route there', async () => {
    const { store, actions } = setup(null);
    actions.openProjects();
    expect(store.getState()).toMatchObject({ activeProjectId: null, view: 'projects', projectsTab: 'projects', windowProjectIds: ['p1'] });
    await actions.newChat();
    expect(store.getState().view).toBe('chat');
    actions.openBrowser({ kind: 'chats', projectId: null });
    expect(store.getState()).toMatchObject({ view: 'projects', projectsLegacyTab: 'noProject' });
    actions.openBrowser({ kind: 'projects' });
    expect(store.getState()).toMatchObject({ view: 'projects', projectsTab: 'projects' });
    actions.openBrowser({ kind: 'chats', projectId: 'p1' });
    expect(store.getState()).toMatchObject({ view: 'chats', chatsFor: 'p1' });
  });
  it('ticket 76: ⌘⇧U, a ⌘K message hit and Add folder follow the one open rule (another window → nothing opens here)', async () => {
    const { store, actions } = setup(null);
    store.setState((s) => ({ projects: { ...s.projects, p7: makeProject({ id: 'p7', kind: 'repo' }) }, sessions: { ...s.sessions, x7: makeSession({ id: 'x7', projectId: 'p7' }) } }));
    vi.mocked(pm().openPlace).mockResolvedValueOnce({ here: false });
    await actions.revealMessage({ projectId: 'p7', sessionId: 'x7', messageId: 'm1', ts: 1 });
    expect(pm().openPlace).toHaveBeenCalledWith('p7', { sessionId: 'x7' });
    expect(store.getState().windowProjectIds).not.toContain('p7');
  });
  it('persists the window state through the bridge when panels toggle', async () => {
    const { actions } = setup('idle');
    actions.openPanel('diff');
    expect(pm().persistWindow).toHaveBeenLastCalledWith({
      projectIds: ['p1'], activeProjectId: 'p1', layout: expect.objectContaining({ sidebarOpen: true, rightPanel: { open: true, tab: 'diff' }, sizes: DEFAULT_SIZES, drawer: CLOSED_DRAWER }),
      rev: expect.any(Number), seenSeq: expect.any(Number), // ticket 731: numbered changes
    });
  });
  it('an expanded panel is part of the window record, and only while the panel is open', async () => {
    const { actions } = setup('idle');
    actions.openPanel('diff');
    actions.toggleMaximizePanel();
    expect(pm().persistWindow).toHaveBeenLastCalledWith(expect.objectContaining({ layout: expect.objectContaining({ panelExpanded: true }) }));
    actions.closePanel();
    expect(vi.mocked(pm().persistWindow).mock.lastCall?.[0].layout).not.toHaveProperty('panelExpanded');
  });
  it('opening a project persists the full window state (strip + active project) for restore', async () => {
    const { host, actions } = setup('idle');
    await actions.openProject('p2');
    expect(host.calls).toContainEqual({ method: 'project.open', params: { projectId: 'p2' } });
    expect(pm().persistWindow).toHaveBeenCalledWith({
      projectIds: ['p1', 'p2'], activeProjectId: 'p2', layout: expect.objectContaining({ sidebarOpen: true, rightPanel: { open: false, tab: 'files' }, sizes: DEFAULT_SIZES, drawer: CLOSED_DRAWER }),
      rev: expect.any(Number), seenSeq: expect.any(Number),
    });
  });
  it('D1: six ⌘N chats keep the strip short; only the chat in front joins the window record', async () => {
    const { host, store, actions } = setup(null);
    let n = 0;
    host.handlers['session.quickStart'] = () => {
      n += 1;
      return { project: makeProject({ id: `chat${n}`, name: `chat-${n}`, kind: 'sandbox' }), session: makeSession({ id: `sq${n}`, projectId: `chat${n}` }) };
    };
    for (let i = 0; i < 6; i++) await actions.newChat('first prompt');
    const st = store.getState();
    expect(stripOrder(st)).toEqual(['p1']);
    expect(st.windowProjectIds).toEqual(['p1', 'chat6']);
    expect(st.activeProjectId).toBe('chat6');
    expect(pm().persistWindow).toHaveBeenLastCalledWith(expect.objectContaining({ projectIds: ['p1', 'chat6'], activeProjectId: 'chat6' }));
    // Going to Projects or to a folder lets the unpinned chat go (still listed in Chats).
    actions.openProjects();
    expect(store.getState().windowProjectIds).toEqual(['p1']);
  });
  it('ticket 110: a pinned quick chat in front gets a strip tab like any project and keeps it when another place comes forward', async () => {
    const { host, store, actions } = setup(null);
    store.setState((s) => ({ projects: { ...s.projects, c1: makeProject({ id: 'c1', kind: 'sandbox' }), p2: makeProject({ id: 'p2', kind: 'repo' }) } }));
    host.handlers['project.setPinned'] = (p) => makeProject({ id: p.projectId, kind: 'sandbox', quick: false, pinned: p.pinned, ...(p.pinned ? { pinRank: 1 } : {}) });
    await actions.openProject('c1');
    expect(stripOrder(store.getState())).toEqual(['p1']);
    await actions.pinProject('c1', true);
    expect(stripOrder(store.getState())).toEqual(['p1', 'c1']);
    await actions.openProject('p2');
    expect(store.getState().windowProjectIds).toEqual(['p1', 'c1', 'p2']);
    // Unpinned, it stays a sandbox project (one-way): its tab stays too.
    await actions.pinProject('c1', false);
    expect(stripOrder(store.getState())).toEqual(['p1', 'c1', 'p2']);
    expect(pm().persistWindow).toHaveBeenLastCalledWith(expect.objectContaining({ layout: expect.not.objectContaining({ pinnedChats: expect.anything() }) }));
  });
  it('D5: ⌃` drawer opens in the project with its own terminal, persists open + height per window, closes back to the composer', () => {
    const { store, actions } = setup('idle');
    actions.toggleDrawer();
    const st = store.getState();
    expect(st.drawer.open).toBe(true);
    const term = st.drawerTerminals.p1;
    expect(term).toMatch(/^term-/);
    expect(pm().persistWindow).toHaveBeenLastCalledWith(expect.objectContaining({ layout: expect.objectContaining({ drawer: { open: true, height: LAYOUT.drawer.default } }) }));
    actions.setDrawerHeight(300);
    expect(pm().persistWindow).toHaveBeenLastCalledWith(expect.objectContaining({ layout: expect.objectContaining({ drawer: { open: true, height: 300 } }) }));
    const focus = store.getState().composerFocus;
    actions.toggleDrawer();
    expect(store.getState().drawer).toEqual({ open: false, height: 300 });
    expect(store.getState().composerFocus).toBe(focus + 1);
    // Reopening reuses the same terminal (the shell keeps its history).
    actions.toggleDrawer();
    expect(store.getState().drawerTerminals.p1).toBe(term);
  });
  it('D5: the drawer needs a project (Home is a no-op); ⤢ moves its terminal into the right panel as a tab', () => {
    const { store, actions } = setup('idle');
    store.setState({ activeProjectId: null });
    actions.toggleDrawer();
    expect(store.getState().drawer.open).toBe(false);
    store.setState({ activeProjectId: 'p1' });
    actions.toggleDrawer();
    const term = store.getState().drawerTerminals.p1;
    actions.moveDrawerToPanel();
    const st = store.getState();
    expect(st.drawer.open).toBe(false);
    expect(st.drawerTerminals.p1).toBeUndefined();
    expect(st.terminals.p1).toEqual([{ id: term }]);
    expect(st.rightPanel).toEqual({ open: true, tab: 'terminal' });
  });
  it('D1: a chat in front in another window is focused there, never moved here; otherwise it opens with its newest session', async () => {
    const { host, store, actions } = setup(null);
    store.setState((s) => ({
      projects: { ...s.projects, c1: makeProject({ id: 'c1', kind: 'sandbox' }) },
      sessions: { a: makeSession({ id: 'a', projectId: 'c1', lastEventAt: 1 }), b: makeSession({ id: 'b', projectId: 'c1', lastEventAt: 2 }) },
    }));
    vi.mocked(pm().openPlace).mockResolvedValueOnce({ here: false });
    await actions.openChat('c1');
    expect(store.getState().activeProjectId).toBe('p1');
    expect(host.calls.some((c) => c.method === 'project.open')).toBe(false);
    await actions.openChat('c1');
    expect(store.getState().activeProjectId).toBe('c1');
    expect(store.getState().activeSessionByProject.c1).toBe('b');
  });
  it('openChat waits for session.list before it picks the newest chat', async () => {
    const { host, store, actions } = setup('idle');
    store.setState((s) => ({
      projects: { ...s.projects, p2: makeProject({ id: 'p2', kind: 'repo' }) },
      windowProjectIds: ['p1', 'p2'],
      sessions: {},
      sessionsLoad: {},
    }));
    let release: ((rows: ReturnType<typeof makeSession>[]) => void) | null = null;
    host.handlers['session.list'] = () => new Promise((resolve) => { release = resolve; });
    const pending = actions.openChat('p2');
    for (let i = 0; i < 10 && !release; i++) await Promise.resolve();
    expect(typeof release).toBe('function');
    release!([makeSession({ id: 'newest', projectId: 'p2', lastEventAt: 9 })]);
    await pending;
    expect(store.getState().activeSessionByProject.p2).toBe('newest');
    expect(host.calls).toContainEqual({ method: 'project.open', params: { projectId: 'p2' } });
  });
  it('IDX-1572: a chat of a loaded project is selected and its messages asked for before project.open answers', async () => {
    const { host, store, actions } = setup('idle');
    store.setState((s) => ({
      projects: { ...s.projects, p2: makeProject({ id: 'p2', kind: 'repo' }) },
      windowProjectIds: ['p1', 'p2'],
      sessions: { s2: makeSession({ id: 's2', projectId: 'p2' }) },
      sessionsLoad: { p2: { status: 'ready', error: null } },
    }));
    let answer: (() => void) | null = null;
    host.handlers['project.open'] = () => new Promise((resolve) => { answer = () => resolve(makeProject({ id: 'p2', kind: 'repo' })); });
    const pending = actions.openChat('p2', 's2');
    for (let i = 0; i < 10 && !answer; i++) await Promise.resolve();
    expect(typeof answer).toBe('function'); // project.open is still waiting ...
    expect(store.getState().activeSessionByProject.p2).toBe('s2'); // ... and the chat is already in front
    expect(host.calls.some((c) => c.method === 'session.messages')).toBe(true); // ... and its messages are already asked for
    answer!();
    await pending;
  });
  it('ticket 108: keeping the quick chat in front gives it a strip tab; one kept from the sidebar is listed under Projects (no tab pulled in)', async () => {
    const { host, store, actions } = setup(null);
    store.setState((s) => ({ projects: { ...s.projects, c2: makeProject({ id: 'c2', kind: 'sandbox' }), c3: makeProject({ id: 'c3', kind: 'sandbox' }) } }));
    host.handlers['project.promote'] = (p) => makeProject({ id: p.projectId, kind: 'repo', quick: false, path: `${p.destDir}/notes` });
    await actions.openProject('c2');
    vi.mocked(pm().pickFolder).mockResolvedValueOnce('/Users/me/Code');
    await actions.keepProject('c2');
    expect(stripOrder(store.getState())).toEqual(['p1', 'c2']);
    vi.mocked(pm().pickFolder).mockResolvedValueOnce('/Users/me/Code');
    await actions.keepProject('c3');
    expect(stripOrder(store.getState())).toEqual(['p1', 'c2']);
    expect(store.getState().projects.c3?.kind).toBe('repo');
  });
  it('IDX-53: ⌘W on an unpinned quick chat\'s tab closes it like a tab (a neighbour, else Home); from the chat area it does nothing (ticket 633)', async () => {
    const { store, actions } = setup(null);
    store.setState((s) => ({ projects: { ...s.projects, c1: makeProject({ id: 'c1', kind: 'sandbox' }) }, activeProjectId: 'c1', windowProjectIds: ['p1', 'c1'], activeSessionByProject: { c1: null } }));
    expect(await actions.closeFocused('main')).toBe('none');
    expect(store.getState().activeProjectId).toBe('c1');
    await actions.closeFocused('strip');
    expect(store.getState().activeProjectId).toBe('p1');
    store.setState({ windowProjectIds: ['c1'], activeProjectId: 'c1' });
    await actions.closeFocused('strip');
    expect(store.getState().activeProjectId).toBeNull();
  });
  it('does not echo window state while booting', () => {
    const store = createIdxStore('w1');
    const host = createFakeHost();
    createActions(host, store);
    store.setState({ windowProjectIds: ['p9'], activeProjectId: 'p9' });
    expect(pm().persistWindow).not.toHaveBeenCalled();
    expect(host.calls).toHaveLength(0);
  });
  it('IDX-569: a window state main pushed is not written back, a real change after it is', () => {
    const { store } = setup('idle');
    vi.mocked(pm().persistWindow).mockClear();
    adoptFromMain(() => store.setState({ windowProjectIds: ['p1', 'p2'], activeProjectId: 'p2' }));
    expect(pm().persistWindow).not.toHaveBeenCalled();
    store.setState({ activeProjectId: 'p1' });
    expect(pm().persistWindow).toHaveBeenLastCalledWith(expect.objectContaining({ projectIds: ['p1', 'p2'], activeProjectId: 'p1' }));
  });
  it('retries a failed window persist once, and an adopted change is not written back', async () => {
    const { store, actions } = setup('idle');
    const persist = vi.mocked(pm().persistWindow);
    persist.mockClear();
    adoptFromMain(() => store.setState({ windowProjectIds: ['p1', 'p9'], activeProjectId: 'p9' }));
    expect(persist).not.toHaveBeenCalled();
    persist.mockRejectedValueOnce(new Error('disk')).mockResolvedValueOnce(undefined);
    store.setState({ activeProjectId: 'p1', windowProjectIds: ['p1'] });
    await Promise.resolve();
    await Promise.resolve();
    expect(persist).toHaveBeenCalledTimes(2);
    expect(persist.mock.calls[1]![0]).toEqual(expect.objectContaining({
      projectIds: ['p1'], activeProjectId: 'p1', layout: expect.objectContaining({ sidebarOpen: true }),
    }));
    await Promise.resolve();
    persist.mockReset();
    persist.mockRejectedValue(new Error('no'));
    actions.toggleSidebar();
    for (let i = 0; i < 8; i++) await Promise.resolve();
    expect(persist).toHaveBeenCalledTimes(2);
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

describe('project + session quick actions', () => {
  it('renameProject updates the strip at once and keeps the host result; a failure restores the old name', async () => {
    const { host, store, actions } = setup(null);
    store.setState({ projects: { p1: makeProject({ id: 'p1', name: 'old' }) } });
    host.handlers['project.rename'] = (p) => makeProject({ id: p.projectId, name: p.name });
    await actions.renameProject('p1', 'new');
    expect(host.calls).toEqual([{ method: 'project.rename', params: { projectId: 'p1', name: 'new' } }]);
    expect(store.getState().projects.p1?.name).toBe('new');
    host.handlers['project.rename'] = () => Promise.reject(new Error('nope'));
    await actions.renameProject('p1', 'newer');
    expect(store.getState().projects.p1?.name).toBe('new');
  });
});
describe('archiveProject', () => {
  it('a host failure puts the tab back and keeps the window as it was', async () => {
    const { host, store, actions } = setup(null);
    store.setState({ projects: { p1: makeProject({ id: 'p1', name: 'one' }) } });
    host.handlers['project.archive'] = () => Promise.reject(new Error('nope'));
    await actions.archiveProject('p1');
    expect(store.getState().projects.p1?.archived).toBe(false);
    expect(store.getState().activeProjectId).toBe('p1');
  });
  it('ticket 89: archiving a project from its own project window closes that window (never a Home window)', async () => {
    const { host, store, actions } = setup(null);
    store.setState({ dedicatedProjectId: 'p1', windowProjectIds: ['p1'], activeProjectId: 'p1' });
    await actions.archiveProject('p1');
    expect(host.calls).toContainEqual({ method: 'project.archive', params: { projectId: 'p1' } });
    expect(pm().closeThisWindow).toHaveBeenCalledTimes(1);
    // Nothing flips to Home before the window goes.
    expect(store.getState().activeProjectId).toBe('p1');
    expect(store.getState().windowProjectIds).toEqual(['p1']);
  });
  it('ticket 89: a host failure keeps the project window open and unchanged', async () => {
    const { host, store, actions } = setup(null);
    store.setState({ dedicatedProjectId: 'p1', windowProjectIds: ['p1'], activeProjectId: 'p1' });
    host.handlers['project.archive'] = () => Promise.reject(new Error('nope'));
    await actions.archiveProject('p1');
    expect(pm().closeThisWindow).not.toHaveBeenCalled();
    expect(store.getState().projects.p1?.archived).toBe(false);
    expect(store.getState().activeProjectId).toBe('p1');
  });
  it('ticket 89: a main window, or a project window that also holds another live project, stays open', async () => {
    const { store, actions } = setup(null);
    store.setState((s) => ({ projects: { ...s.projects, p2: makeProject({ id: 'p2', kind: 'repo' }) }, windowProjectIds: ['p1', 'p2'] }));
    await actions.archiveProject('p1');
    expect(pm().closeThisWindow).not.toHaveBeenCalled();
    store.setState((s) => ({ projects: { ...s.projects, p1: { ...s.projects.p1!, archived: false } }, dedicatedProjectId: 'p1', windowProjectIds: ['p1', 'p2'], activeProjectId: 'p1' }));
    await actions.archiveProject('p1');
    expect(pm().closeThisWindow).not.toHaveBeenCalled();
    expect(store.getState().activeProjectId).toBe('p2');
  });
  it('archiving the last tab leaves no active project', async () => {
    const { store, actions } = setup(null);
    store.setState({ projects: { p1: makeProject({ id: 'p1', name: 'one' }) } });
    await actions.archiveProject('p1');
    expect(store.getState().activeProjectId).toBeNull();
  });
  it('a host failure keeps a newer name and puts the front tab back', async () => {
    const { host, store, actions } = setup(null);
    store.setState({
      projects: {
        p1: makeProject({ id: 'p1', kind: 'repo', name: 'one' }),
        p2: makeProject({ id: 'p2', kind: 'repo', name: 'two' }),
      },
      windowProjectIds: ['p1', 'p2'],
      activeProjectId: 'p1',
    });
    let reject!: (e: unknown) => void;
    host.handlers['project.archive'] = () => new Promise((_r, rej) => { reject = rej; });
    const pending = actions.archiveProject('p1');
    store.setState((s) => ({ projects: { ...s.projects, p1: { ...s.projects.p1!, name: 'renamed' } } }));
    reject(new Error('nope'));
    await pending;
    expect(store.getState().projects.p1?.archived).toBe(false);
    expect(store.getState().projects.p1?.name).toBe('renamed');
    expect(store.getState().windowProjectIds).toEqual(['p1', 'p2']);
    expect(store.getState().activeProjectId).toBe('p1');
  });
  it('a host failure leaves a project the user opened while the archive was in flight', async () => {
    const { host, store, actions } = setup(null);
    store.setState({
      projects: {
        p1: makeProject({ id: 'p1', kind: 'repo', name: 'one' }),
        p2: makeProject({ id: 'p2', kind: 'repo', name: 'two' }),
        p3: makeProject({ id: 'p3', kind: 'repo', name: 'three' }),
      },
      windowProjectIds: ['p1', 'p2', 'p3'],
      activeProjectId: 'p1',
    });
    let reject!: (e: unknown) => void;
    host.handlers['project.archive'] = () => new Promise((_r, rej) => { reject = rej; });
    const pending = actions.archiveProject('p1');
    store.setState({ activeProjectId: 'p3' });
    reject(new Error('nope'));
    await pending;
    expect(store.getState().projects.p1?.archived).toBe(false);
    expect(store.getState().windowProjectIds).toEqual(['p1', 'p2', 'p3']);
    expect(store.getState().activeProjectId).toBe('p3');
  });
});
describe('closeProject on a locked window', () => {
  it('ticket 165: closing the only project of a locked window closes that window and leaves the chats', () => {
    const { store, actions } = setup('idle');
    store.setState({ dedicatedProjectId: 'p1', windowProjectIds: ['p1'], activeProjectId: 'p1' });
    actions.closeProject('p1');
    expect(pm().closeThisWindow).toHaveBeenCalledTimes(1);
    expect(store.getState().windowProjectIds).toEqual([]);
    expect(store.getState().sessions.s1?.archived).toBe(false);
  });
  it('an unlocked window stays open when its last project closes', () => {
    const { store, actions } = setup('idle');
    actions.closeProject('p1');
    expect(pm().closeThisWindow).not.toHaveBeenCalled();
  });
});
describe('ticket 166: a new chat is a draft until the first send', () => {
  it('⌘T opens a blank draft in front of the chat: no host call, focus on the composer', async () => {
    const { host, store, actions } = setup('idle');
    expect(await actions.newSession()).toBeNull();
    expect(host.calls).toHaveLength(0);
    expect(store.getState().activeSessionByProject.p1).toBeNull();
    expect(store.getState().composerFocus).toBe(1);
    await actions.newSession(); // already a draft: still nothing created
    expect(host.calls).toHaveLength(0);
  });
  it('the first send creates the session once, with the draft values', async () => {
    const { host, store, actions } = setup('idle');
    await actions.newSession();
    await actions.send({ text: 'hi', attachments: [], mode: 'send' });
    expect(host.calls.filter((c) => c.method === 'session.create')).toHaveLength(1);
    expect(store.getState().activeSessionByProject.p1).toBe('new');
  });
});
describe('dismissAttention', () => {
  it('drops the item at once; a host failure puts it back', async () => {
    const { host, store, actions } = setup(null);
    const a = makeAttention({ sessionId: 's1', projectId: 'p1' });
    store.setState({ attention: [a] });
    host.handlers['attention.dismiss'] = () => Promise.reject(new Error('nope'));
    await actions.dismissAttention('s1');
    expect(store.getState().attention).toEqual([a]);
  });
  it('a host failure puts the dismissed item back without dropping one that arrived', async () => {
    const { host, store, actions } = setup(null);
    const a = makeAttention({ sessionId: 's1', projectId: 'p1' });
    const b = makeAttention({ sessionId: 's2', projectId: 'p1' });
    store.setState({ attention: [a] });
    let reject!: (e: unknown) => void;
    host.handlers['attention.dismiss'] = () => new Promise((_r, rej) => { reject = rej; });
    const pending = actions.dismissAttention('s1');
    store.setState({ attention: [b] });
    reject(new Error('nope'));
    await pending;
    const items = store.getState().attention;
    expect(items).toContainEqual(b);
    expect(items).toContainEqual(a);
  });
});
describe('session quick actions', () => {
  it('renameSession shows the new title at once; a failure restores it', async () => {
    const { host, store, actions } = setup('idle');
    host.handlers['session.rename'] = (p) => makeSession({ id: p.sessionId, projectId: 'p1', title: p.title });
    await actions.renameSession('s1', 'Fix login');
    expect(host.calls).toEqual([{ method: 'session.rename', params: { sessionId: 's1', title: 'Fix login' } }]);
    expect(store.getState().sessions.s1?.title).toBe('Fix login');
    host.handlers['session.rename'] = () => Promise.reject(new Error('nope'));
    await actions.renameSession('s1', 'Other');
    expect(store.getState().sessions.s1?.title).toBe('Fix login');
  });
  it('forkSession adds the fork, opens it and loads its copied history (not left blank)', async () => {
    const { host, store, actions } = setup('idle');
    host.handlers['session.fork'] = (p) => makeSession({ id: 'f1', projectId: 'p1', title: `${p.sessionId} (fork)` });
    const copied = makeMessage({ id: 'f1:m1', sessionId: 'f1', role: 'user', parts: [textPart('hi')] });
    host.handlers['session.messages'] = (p) => ({ messages: p.sessionId === 'f1' ? [copied] : [], pendingPermissions: [] });
    const f = await actions.forkSession('s1');
    await vi.waitFor(() => expect(store.getState().messages.f1).toEqual([copied]));
    expect(store.getState().messagesLoad.f1?.status).toBe('ready');
    expect(f?.id).toBe('f1');
    expect(host.calls[0]).toEqual({ method: 'session.fork', params: { sessionId: 's1' } });
    expect(store.getState().sessions.f1?.title).toBe('s1 (fork)');
    expect(store.getState().activeSessionByProject.p1).toBe('f1');
  });
  it('archiveSession hides the row now, archives on the host only after the Undo window', async () => {
    vi.useFakeTimers();
    try {
      const { host, store, actions } = setup('idle');
      host.handlers['session.archive'] = (p) => makeSession({ id: p.sessionId, projectId: 'p1', archived: true });
      actions.archiveSession('s1');
      expect(store.getState().pendingArchive).toEqual({ s1: true });
      expect(store.getState().activeSessionByProject.p1).toBeNull();
      expect(host.calls).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(RENDERER.archiveToastMs);
      expect(host.calls).toEqual([{ method: 'session.archive', params: { sessionId: 's1' } }]);
      expect(store.getState().sessions.s1?.archived).toBe(true);
      expect(store.getState().pendingArchive).toEqual({});
    } finally {
      vi.useRealTimers();
    }
  });
  it('Undo inside the window keeps the session (nothing reaches the host) and reselects it', async () => {
    vi.useFakeTimers();
    try {
      const { useToasts } = await import('../ui/Toast');
      const { host, store, actions } = setup('idle');
      actions.archiveSession('s1');
      const t = useToasts.getState().items.at(-1);
      expect(t?.action?.label).toBe('Undo');
      t?.action?.onClick();
      await vi.advanceTimersByTimeAsync(RENDERER.toastDurationMs * 2);
      expect(host.calls.filter((c) => c.method === 'session.archive')).toHaveLength(0);
      expect(store.getState().pendingArchive).toEqual({});
      expect(store.getState().activeSessionByProject.p1).toBe('s1');
    } finally {
      vi.useRealTimers();
    }
  });
  it('ticket 174: the toast stays 8 s, offers Undo and View archived, and View archived archives now and opens the page', async () => {
    vi.useFakeTimers();
    try {
      const { useToasts } = await import('../ui/Toast');
      const { host, store, actions } = setup('idle');
      host.handlers['session.archive'] = (p) => makeSession({ id: p.sessionId, projectId: 'p1', archived: true });
      actions.archiveSession('s1');
      const t = useToasts.getState().items.at(-1);
      expect(t?.durationMs).toBe(RENDERER.archiveToastMs);
      expect(t?.action?.label).toBe('Undo');
      expect(t?.secondaryAction?.label).toBe('Archive');
      t?.secondaryAction?.onClick();
      await vi.advanceTimersByTimeAsync(0);
      expect(store.getState().view).toBe('archive');
      expect(host.calls).toEqual([{ method: 'session.archive', params: { sessionId: 's1' } }]);
      expect(store.getState().archiveRev).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });
  it('dispose flushes a pending archive instead of dropping it', () => {
    const { host, actions } = setup('idle');
    actions.archiveSession('s1');
    actions.dispose();
    expect(host.calls).toEqual([{ method: 'session.archive', params: { sessionId: 's1' } }]);
  });
});
describe('setPinned', () => {
  it('flips at once and rolls back when the host refuses', async () => {
    const { host, store, actions } = setup('idle');
    host.handlers['session.setPinned'] = () => Promise.reject(new Error('nope'));
    const p = actions.setPinned('s1', true);
    expect(store.getState().sessions.s1?.pinned).toBe(true);
    await p;
    expect(store.getState().sessions.s1?.pinned).toBe(false);
  });
});
describe('renameSession input', () => {
  it('trims; blank or unchanged titles send nothing', async () => {
    const { host, actions } = setup('idle');
    host.handlers['session.rename'] = (p) => makeSession({ id: p.sessionId, projectId: 'p1', title: p.title });
    await actions.renameSession('s1', '   ');
    await actions.renameSession('s1', ' Add farewell() ');
    expect(host.calls).toHaveLength(0);
    await actions.renameSession('s1', '  New  ');
    expect(host.calls).toEqual([{ method: 'session.rename', params: { sessionId: 's1', title: 'New' } }]);
  });
});

describe('pinned reorder failure', () => {
  it('restores pinRank on the current projects and keeps one added during the await', async () => {
    const { host, store, actions } = setup(null);
    store.setState({
      projects: {
        p1: makeProject({ id: 'p1', kind: 'repo', name: 'a', pinned: true, pinRank: 1 }),
        p2: makeProject({ id: 'p2', kind: 'repo', name: 'b', pinned: true, pinRank: 2 }),
      },
      windowProjectIds: ['p1', 'p2'],
      activeProjectId: 'p1',
    });
    let reject!: (e: unknown) => void;
    host.handlers['project.reorderPinned'] = () => new Promise((_r, rej) => { reject = rej; });
    const pending = actions.movePinnedProject('p2', -1);
    store.setState((s) => ({ projects: { ...s.projects, p3: makeProject({ id: 'p3', kind: 'repo', name: 'added' }) } }));
    reject(new Error('nope'));
    await pending;
    expect(store.getState().projects.p3?.name).toBe('added');
    expect(store.getState().projects.p1?.pinRank).toBe(1);
    expect(store.getState().projects.p2?.pinRank).toBe(2);
  });
});
describe('auto-retry into signed-out', () => {
  it('puts the earlier failed text and attachments back when the retry is not kept', async () => {
    const { host, store, actions } = setup('idle');
    host.handlers['session.send'] = () => { throw new Error('connection lost'); };
    await actions.send({ text: 'first', attachments: [{ path: '/a.png', kind: 'image' }], mode: 'send' });
    host.handlers['session.send'] = () => { throw new Error(GROK_ERRORS.not_signed_in); };
    await actions.send({ text: 'second', attachments: [], mode: 'send' });
    expect(store.getState().composerPut).toMatchObject({ key: 's1', text: 'first' });
    expect(store.getState().composerAttach?.paths).toEqual(['/a.png']);
    expect(store.getState().outgoing['s1']?.some((o) => o.text === 'first')).toBeFalsy();
  });
});
describe('rewind resend', () => {
  it('does not rename or toast success when the resent send fails', async () => {
    const { host, store, actions } = setup('idle');
    host.handlers['session.rewind'] = () => ({
      mode: 'conversation',
      session: makeSession({ id: 's2', projectId: 'p1', title: 'old' }),
      previousSessionId: 's1',
      prompt: '',
      filesRestored: 0,
    });
    host.handlers['session.send'] = () => Promise.reject(new Error('nope'));
    await expect(actions.rewindTo('s1', 'm1', 'conversation', { resend: 'edited text' })).resolves.toBeNull();
    expect(store.getState().composerPut).toMatchObject({ key: 's2', text: 'edited text' });
    expect(store.getState().sessions.s2?.title).toBe('old');
    expect(useToasts.getState().items.some((t) => t.title === 'Resent in a new chat')).toBe(false);
  });
});
describe('addFolders errors', () => {
  it('toasts the host error unless every refusal is not a folder', async () => {
    const { host, actions } = setup(null);
    useToasts.setState({ items: [] });
    host.handlers['project.create'] = () => Promise.reject(new Error('disk full'));
    await actions.addFolders(['/code/site']);
    expect(useToasts.getState().items[0]).toMatchObject({ title: "Couldn't add site", description: 'disk full' });
  });

  it('ticket 1834: a dismiss that hits a closed socket waits for the reconnect and retries once, with no toast', async () => {
    const { store, host, actions } = setup('idle');
    store.setState({ attention: [makeAttention({ sessionId: 's1' })] });
    let n = 0;
    host.handlers['attention.dismiss'] = () => { n += 1; if (n === 1) throw new RpcError(RpcErrorCode.Closed, 'Connection closed'); return undefined as never; };
    useToasts.setState({ items: [] });
    const p = actions.dismissAttention('s1');
    await new Promise((r) => setTimeout(r, 0));
    host.setStatus('open');
    await p;
    expect(n).toBe(2);
    expect(useToasts.getState().items).toHaveLength(0);
    expect(store.getState().attention).toHaveLength(0);
  });

  it('ticket 1834: a dismiss that fails again after the reconnect restores the item and toasts once', async () => {
    const { store, host, actions } = setup('idle');
    store.setState({ attention: [makeAttention({ sessionId: 's1' })] });
    host.handlers['attention.dismiss'] = () => { throw new RpcError(RpcErrorCode.Closed, 'Connection closed'); };
    useToasts.setState({ items: [] });
    const p = actions.dismissAttention('s1');
    await new Promise((r) => setTimeout(r, 0));
    host.setStatus('open');
    await p;
    expect(store.getState().attention).toHaveLength(1);
    expect(useToasts.getState().items.map((t) => t.title)).toEqual(["Couldn't dismiss"]);
  });
});
