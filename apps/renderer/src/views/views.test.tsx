import { usePanelPopOut } from '../panel/panelPopOut';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ChatView } from '../app/ChatView';
import { untypedClient } from '../host/client';
import type { View } from '../host/rpc';
import { TerminalPanel } from '../panel/TerminalPanel';
import { hydrate } from '../store/hydrate';
import { myViews, poppedElsewhere, poppedSession, viewWindowTitle } from '../store/selectors';
import { createIdxStore } from '../store/store';
import { createLazyRegistry, TerminalRegistryProvider } from '../terminal';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { getPreloadMock } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { ViewWindow } from './ViewWindow';
import { MASTER_CHAT } from '@idx/protocol/config-master';
import { useLabsStore } from '../store/labs';

const chatView = (o: Partial<View> = {}): View => ({
  id: 'v1', kind: 'session', projectId: 'p1', ref: { sessionId: 's1' }, windowId: 'vw1', homeWindowId: 'w1', createdAt: 1, ...o,
});
const base = () => ({
  activeProjectId: 'p1', windowProjectIds: ['p1'],
  projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' as const, path: '/work/idx' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'Fix login' }), s2: makeSession({ id: 's2', projectId: 'p1', title: 'Docs' }) },
  sessionsLoad: { p1: { status: 'ready' as const, error: null } },
  messagesLoad: { s1: { status: 'ready' as const, error: null }, s2: { status: 'ready' as const, error: null } },
  activeSessionByProject: { p1: 's1' },
  boot: { status: 'ready' as const, error: null },
});

describe('one window per view (ticket 7)', () => {
  it('a view popped into ANOTHER window is hidden here; in its own window it is the one shown', () => {
    const s = { windowId: 'w1', views: { v1: chatView() } };
    expect(poppedSession(s, 'p1', 's1')?.id).toBe('v1');
    expect(poppedSession(s, 'p1', 's2')).toBeNull();
    expect(poppedSession({ ...s, windowId: 'vw1' }, 'p1', 's1')).toBeNull();
    expect(myViews({ ...s, windowId: 'vw1' })).toHaveLength(1);
    expect(poppedElsewhere(s, { kind: 'diff', projectId: 'p1', ref: {} })).toBeNull();
  });

  it('the source window shows a stub instead of the chat: no second composer or transcript', async () => {
    const { user } = renderWithIdx(<ChatView />, { state: { ...base(), views: { v1: chatView() } } });
    expect(screen.getByTestId('popped-out-stub')).toHaveTextContent('This chat is open in its own window');
    expect(screen.queryByRole('textbox')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Go there' }));
    expect(getPreloadMock().views.focus).toHaveBeenCalledWith('v1');
    await user.click(screen.getByRole('button', { name: 'Dock back' }));
    expect(getPreloadMock().views.dock).toHaveBeenCalledWith('v1');
  });

  it('selecting a popped-out chat (sidebar, ⌘K, Needs-you) focuses its window and changes nothing here', async () => {
    const { store } = renderWithIdx(<ChatView />, { state: { ...base(), activeSessionByProject: { p1: 's2' }, views: { v1: chatView() } } });
    // reach actions through a fresh render's context: the selectSession guard lives in actions
    const { createActions } = await import('../store/actions');
    const actions = createActions(createFakeHost(), store);
    actions.selectSession('p1', 's1');
    expect(getPreloadMock().views.focus).toHaveBeenCalledWith('v1');
    expect(store.getState().activeSessionByProject.p1).toBe('s2');
    actions.dispose();
  });

  it('view.changed keeps every window in sync (pop out, then dock back)', async () => {
    const client = createFakeHost({ 'view.list': () => [chatView()] });
    const store = createIdxStore('w1');
    const off = await hydrate(client, store);
    expect(Object.keys(store.getState().views)).toEqual(['v1']);
    client.emit('view.changed', { view: chatView(), removed: true });
    expect(store.getState().views).toEqual({});
    client.emit('view.changed', { view: chatView({ id: 'v2' }), removed: false });
    expect(Object.keys(store.getState().views)).toEqual(['v2']);
    off();
  });

  it('a popped-out terminal tab is not mounted here (one xterm per PTY: no resize ping-pong)', async () => {
    const client = createFakeHost();
    renderWithIdx(
      <TerminalRegistryProvider registry={createLazyRegistry(untypedClient(client))}><TerminalPanel projectId="p1" /></TerminalRegistryProvider>,
      { client, state: { ...base(), terminals: { p1: [{ id: 't1' }, { id: 't2' }] }, views: { v9: chatView({ id: 'v9', kind: 'terminal', ref: { terminalId: 't2' } }) } } },
    );
    expect(screen.getAllByTestId('terminal-view')).toHaveLength(1);
    expect(screen.getByTestId('popped-out-stub')).toHaveAttribute('data-view-kind', 'terminal');
  });

  it('pop out from the panel header sends the terminal tab id and launch', async () => {
    const client = createFakeHost();
    renderWithIdx(
      <TerminalRegistryProvider registry={createLazyRegistry(untypedClient(client))}><TerminalPanel projectId="p1" /></TerminalRegistryProvider>,
      { client, state: { ...base(), terminals: { p1: [{ id: 't1', launch: { type: 'claude-handoff', sessionId: 's1', remoteControl: false } }] } } },
    );
    // ticket 639: no one-row "Terminal actions" ⋯ any more; the panel header's Pop out runs what the terminal tab registered.
    expect(screen.queryByRole('button', { name: 'Terminal actions' })).toBeNull();
    act(() => usePanelPopOut.getState().byTab.terminal?.());
    expect(getPreloadMock().views.popOut).toHaveBeenCalledWith({ kind: 'terminal', projectId: 'p1', ref: { terminalId: 't1', launch: { type: 'claude-handoff', sessionId: 's1', remoteControl: false } } });
  });

  it('dock back into a window that never had the terminal adds its tab (same PTY id) and opens the panel', async () => {
    const { store } = renderWithIdx(<div />, { state: base() });
    const { createActions } = await import('../store/actions');
    const actions = createActions(createFakeHost(), store);
    await actions.adoptDockedView({ id: 'v3', kind: 'terminal', projectId: 'p1', ref: { terminalId: 't7' }, windowId: 'vw1', homeWindowId: null });
    expect(store.getState().terminals.p1).toEqual([{ id: 't7' }]);
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'terminal' });
    await actions.adoptDockedView({ id: 'v4', kind: 'session', projectId: 'p1', ref: { sessionId: 's2' }, windowId: 'vw1', homeWindowId: 'w1' });
    expect(store.getState().activeSessionByProject.p1).toBe('s2');
    actions.dispose();
  });

  it('a view window never persists a strip or layout', async () => {
    const store = createIdxStore('vw1', { ...base(), windowKind: 'view' });
    const { createActions } = await import('../store/actions');
    const actions = createActions(createFakeHost(), store);
    store.setState({ windowProjectIds: ['p1', 'p2'], sidebarOpen: false });
    expect(getPreloadMock().persistWindow).not.toHaveBeenCalled();
    actions.dispose();
  });
});

describe('the view window (ticket 7)', () => {
  it('shows the chat with its own composer, the chat title as the window title (IDX-159) and Dock back', async () => {
    const { user } = renderWithIdx(<ViewWindow />, {
      store: createIdxStore('vw1', { ...base(), activeProjectId: null, windowProjectIds: [], windowKind: 'view', views: { v1: chatView() } }),
    });
    await waitFor(() => expect(document.title).toBe('Fix login'));
    // ticket 58: the title shows once — the bar holds the session row (rename, menu); no second row under it.
    const banner = screen.getByRole('banner');
    expect(within(banner).getByRole('button', { name: 'Rename chat: Fix login' })).toBeInTheDocument();
    expect(within(banner).getByRole('button', { name: 'Chat menu' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Rename chat/ })).toHaveLength(1);
    expect(screen.getAllByRole('banner')).toHaveLength(1);
    expect(within(banner).getByLabelText('Chat')).toHaveAttribute('data-embedded', 'true');
    expect(screen.getByTestId('view-window')).toHaveAttribute('data-view-kind', 'session');
    expect(await screen.findByRole('textbox', { name: /message/i })).toBeInTheDocument();
    expect(screen.queryByTestId('popped-out-stub')).toBeNull();
    await user.click(screen.getByRole('button', { name: /Dock back/ }));
    expect(getPreloadMock().views.dockThisWindow).toHaveBeenCalled();
  });

  it('ticket 2067: asking for the Work list in a popped-out chat opens it beside the chat, and it closes again', async () => {
    const store = createIdxStore('vw1', { ...base(), activeProjectId: null, windowProjectIds: [], windowKind: 'view', views: { v1: chatView() } });
    const { user } = renderWithIdx(<ViewWindow />, { store });
    await screen.findByRole('textbox', { name: /message/i });
    expect(screen.queryByRole('complementary', { name: 'Details' })).toBeNull();
    act(() => store.setState({ rightPanel: { open: true, tab: 'info' } }));
    const panel = screen.getByRole('complementary', { name: 'Details' });
    await user.click(within(panel).getByRole('button', { name: 'Close Details' }));
    expect(screen.queryByRole('complementary', { name: 'Details' })).toBeNull();
  });

  it('IDX-1587: a Team Lead window shows its chat by role; before the first message it is a draft titled by the role (no chat is made)', async () => {
    const role = chatView({ ref: { master: 'project' } });
    const lead = makeSession({ id: 'm1', projectId: 'p1', title: 'Team Lead \u00b7 idx', role: 'master' });
    const withChat = createIdxStore('vw1', { ...base(), windowKind: 'view', activeProjectId: null, windowProjectIds: [], views: { v1: role }, sessions: { m1: lead }, messagesLoad: { m1: { status: 'ready' as const, error: null } } });
    const { unmount } = renderWithIdx(<ViewWindow />, { store: withChat });
    await waitFor(() => expect(withChat.getState().activeSessionByProject.p1).toBe('m1'));
    await waitFor(() => expect(document.title).toBe('Team Lead \u00b7 idx'));
    unmount();
    const client = createFakeHost({ 'master.get': () => ({ sessionId: null }) });
    const draft = createIdxStore('vw1', { ...base(), windowKind: 'view', activeProjectId: null, windowProjectIds: [], views: { v1: role }, sessions: {}, activeSessionByProject: {} });
    renderWithIdx(<ViewWindow />, { store: draft, client });
    await waitFor(() => expect(draft.getState().masterPending).toEqual({ projectId: 'p1' }));
    expect(document.title).toBe('Team Lead \u00b7 idx');
    expect(client.calls.some((c) => c.method === 'session.create' || c.method === 'master.ensure')).toBe(false);
  });

  const ceoLab = (state: 'on' | 'off') => useLabsStore.setState({ snapshot: { features: [{ id: MASTER_CHAT.labId, name: 'Work list', what: 'w', writes: 'w', since: '0.1.90', ships: 'on' as const, limited: { kind: 'projects' as const }, state, projects: [], cap: null }] }, load: 'ready' });
  const ceoWindow = (extra: Record<string, unknown> = {}) => createIdxStore('vw1', { ...base(), windowKind: 'view', activeProjectId: null, windowProjectIds: [], views: { v1: chatView({ projectId: 'q1', ref: { master: 'app' } }) }, projects: { ...base().projects, q1: makeProject({ id: 'q1', name: 'chat-q1', kind: 'sandbox' as const, path: '/tmp/q1', quick: true }) }, sessions: {}, activeSessionByProject: {}, ...extra });

  it('IDX-1587 / ticket 1602: a CEO window with no chat yet shows the SAME composer as New chat (draft, aimed at the all-projects coordinator), not a chat; with a chat it shows that chat in its own project', async () => {
    ceoLab('on');
    const client = createFakeHost({ 'master.get': () => ({ sessionId: null }), 'work.countsByProject': () => [] });
    renderWithIdx(<ViewWindow />, { store: ceoWindow(), client });
    expect(await screen.findByTestId('composer')).toBeInTheDocument();
    expect(screen.getByTestId('composer-send')).toBeInTheDocument();
    expect(document.querySelector('[data-home-master-box]')).not.toBeNull();
    expect(document.querySelectorAll('textarea')).toHaveLength(1);
    expect(screen.getByPlaceholderText(MASTER_CHAT.home.copy.boxPlaceholder)).toBeInTheDocument();
    expect(document.title).toBe('CEO');
    expect(client.calls.some((c) => c.method === 'session.create' || c.method === 'master.ensure')).toBe(false);
    ceoLab('off');
    useLabsStore.setState({ snapshot: null, load: 'loading' });
  });

  it('ticket 1602: a project card in a popped-out CEO window opens that project where the window rules put it (the main window), and never makes a draft here', async () => {
    ceoLab('on');
    const counts = [{ projectId: 'p1', open: 1, needsYou: 0, working: 0, done: 0, workingChats: [] }];
    // Main says the project is not in this window: it opens elsewhere, and this window stays the CEO window.
    vi.mocked(getPreloadMock().openPlace).mockResolvedValue({ here: false });
    const lead = makeSession({ id: 'm1', projectId: 'p1', title: 'Team Lead \u00b7 idx', role: 'master' });
    // 1. The project has a Team Lead chat: its chat is asked for in main (openPlace with that chat).
    const withLead = ceoWindow({ sessions: { m1: lead } });
    const first = renderWithIdx(<ViewWindow />, { store: withLead, client: createFakeHost({ 'master.get': () => ({ sessionId: 'm1' }), 'work.countsByProject': () => counts }) });
    await waitFor(() => expect(document.querySelector('[data-home-master-card="p1"]')).not.toBeNull());
    await first.user.click(document.querySelector('[data-home-master-card="p1"]')!);
    await waitFor(() => expect(getPreloadMock().openPlace).toHaveBeenCalledWith('p1', expect.objectContaining({ sessionId: 'm1' })));
    expect(withLead.getState().masterPending).toBeNull();
    expect(withLead.getState().windowProjectIds).not.toContain('p1');
    expect(screen.getByTestId('composer')).toBeInTheDocument();
    first.unmount();
    // 2. No Team Lead chat yet: the project opens in main (a new chat there); this window makes no Team Lead draft of its own.
    vi.mocked(getPreloadMock().openPlace).mockClear();
    const noLead = ceoWindow();
    const second = renderWithIdx(<ViewWindow />, { store: noLead, client: createFakeHost({ 'master.get': () => ({ sessionId: null }), 'work.countsByProject': () => counts }) });
    await waitFor(() => expect(document.querySelector('[data-home-master-card="p1"]')).not.toBeNull());
    await second.user.click(document.querySelector('[data-home-master-card="p1"]')!);
    await waitFor(() => expect(getPreloadMock().openPlace).toHaveBeenCalledWith('p1', expect.objectContaining({ newChat: true })));
    expect(noLead.getState().masterPending).toBeNull();
    expect(screen.getByTestId('composer')).toBeInTheDocument();
    vi.mocked(getPreloadMock().openPlace).mockResolvedValue({ here: true });
    ceoLab('off');
    useLabsStore.setState({ snapshot: null, load: 'loading' });
  });

  it('shows its attention dot only for its own view', async () => {
    renderWithIdx(<ViewWindow />, {
      store: createIdxStore('vw1', { ...base(), windowKind: 'view', views: { v1: chatView() },
        sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'Fix login', status: 'needs_you' }) },
        attention: [{ sessionId: 's1', projectId: 'p1', kind: 'permission', since: 1 }] }),
    });
    expect(screen.getByTestId('view-attention')).toBeInTheDocument();
  });

  it('names terminal / diff / file windows', () => {
    const s = { projects: base().projects, sessions: base().sessions };
    expect(viewWindowTitle(s, chatView({ kind: 'terminal', ref: { terminalId: 't' } }), 'X')).toBe('Terminal — idx');
    expect(viewWindowTitle(s, chatView({ kind: 'diff', ref: {} }), 'X')).toBe('Diff — idx');
    expect(viewWindowTitle(s, chatView({ kind: 'file', ref: { path: 'src/a.ts' } }), 'X')).toBe('a.ts — idx');
    expect(viewWindowTitle(s, chatView({ kind: 'browser', ref: { tabId: 't1' } }), 'X')).toBe('Browser — idx');
    // IDX-159: an untitled pop-out chat is never blank or "Untitled".
    expect(viewWindowTitle({ ...s, sessions: {} }, chatView(), 'X')).toBe('Chat — idx');
  });

  it('waits for its view to arrive (pop-out race) and then shows it', async () => {
    const store = createIdxStore('vw1', { ...base(), windowKind: 'view' });
    renderWithIdx(<ViewWindow />, { store });
    expect(screen.getByText('Opening…')).toBeInTheDocument();
    await act(async () => { store.setState({ views: { v1: chatView() } }); });
    expect(screen.getByTestId('view-window')).toHaveAttribute('data-view-kind', 'session');
  });

  it('a popped diff shows the session it was popped from (verify-refute: it used to be empty)', async () => {
    const store = createIdxStore('vw1', { ...base(), activeProjectId: null, activeSessionByProject: {}, windowKind: 'view', views: { v1: chatView({ kind: 'diff', ref: { sessionId: 's1' } }) } });
    renderWithIdx(<ViewWindow />, { store });
    await waitFor(() => expect(store.getState().activeSessionByProject.p1).toBe('s1'));
    expect(screen.getByTestId('view-window')).toHaveAttribute('data-view-kind', 'diff');
  });

  it('a view window whose view went away (archived elsewhere) closes itself', async () => {
    const store = createIdxStore('vw1', { ...base(), windowKind: 'view', views: { v1: chatView() } });
    renderWithIdx(<ViewWindow />, { store });
    await act(async () => { store.setState({ views: {} }); });
    expect(getPreloadMock().views.dockThisWindow).toHaveBeenCalled();
  });

  // IDX-86: moving or resizing a pop-out made main rewrite its (project-less) window record; the echo cleared the
  // front project and the pop-out showed Home ("Ask something quick") instead of the chat.
  it('IDX-86: an echo of the view window\'s own record never sends it to Home', async () => {
    const vw = { id: 'vw1', kind: 'view' as const, bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds: [] as string[], activeProjectId: null, layout: null } as never;
    const client = createFakeHost({
      'project.list': () => [makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/work/idx' })],
      'window.list': () => [vw, { id: 'w1', bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds: ['p1'], activeProjectId: 'p1', layout: {} } as never],
      'view.list': () => [chatView()],
      'session.list': () => [makeSession({ id: 's1', projectId: 'p1', title: 'Fix login' })],
    });
    const store = createIdxStore('vw1', { windowKind: 'view' });
    const off = await hydrate(client, store);
    renderWithIdx(<ViewWindow />, { store, client });
    await waitFor(() => expect(store.getState().activeProjectId).toBe('p1'));
    await act(async () => { client.emit('window.changed', { window: { ...(vw as object), bounds: { x: 40, y: 40, width: 1, height: 1 } } } as never); });
    expect(store.getState().activeProjectId).toBe('p1');
    expect(store.getState().activeSessionByProject.p1).toBe('s1');
    expect(document.querySelector('[data-new-chat-page]')).toBeNull();
    expect(screen.getByTestId('view-window')).toHaveAttribute('data-view-kind', 'session');
    off();
  });

  it('IDX-86: a pop-out whose front drifts away from its view (any cause) puts its chat back in front', async () => {
    const store = createIdxStore('vw1', { ...base(), activeProjectId: null, windowProjectIds: [], windowKind: 'view', views: { v1: chatView() } });
    renderWithIdx(<ViewWindow />, { store });
    await waitFor(() => expect(store.getState().activeProjectId).toBe('p1'));
    await act(async () => { store.setState({ activeProjectId: null, windowProjectIds: [] }); });
    await waitFor(() => expect(store.getState().activeProjectId).toBe('p1'));
    await act(async () => { store.setState((s) => ({ activeSessionByProject: { ...s.activeSessionByProject, p1: 's2' } })); });
    await waitFor(() => expect(store.getState().activeSessionByProject.p1).toBe('s1'));
    expect(document.querySelector('[data-new-chat-page]')).toBeNull();
  });

  it('IDX-86: a project window still adopts its own record (moves in and out keep working)', async () => {
    const client = createFakeHost({
      'project.list': () => [makeProject({ id: 'p1', kind: 'repo' }), makeProject({ id: 'p2', kind: 'repo' })],
      'window.list': () => [{ id: 'w1', bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds: ['p1', 'p2'], activeProjectId: 'p1', layout: {} } as never],
    });
    const store = createIdxStore('w1');
    const off = await hydrate(client, store);
    client.emit('window.changed', { window: { id: 'w1', bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds: ['p2'], activeProjectId: 'p2', layout: {} } } as never);
    expect(store.getState().windowProjectIds).toEqual(['p2']);
    expect(store.getState().activeProjectId).toBe('p2');
    off();
  });

  it('IDX-1000: a pop-out runs the menu chords (palette, new chat key is mounted, settings, projects, sidebar)', () => {
    const store = createIdxStore('vw1', { ...base(), windowKind: 'view', views: { v1: chatView() } });
    renderWithIdx(<ViewWindow />, { store });
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    expect(store.getState().paletteOpen).toBe(true);
    fireEvent.keyDown(window, { key: ',', metaKey: true });
    expect(store.getState().view).toBe('settings');
    store.setState({ sidebarOpen: true });
    fireEvent.keyDown(window, { key: 'b', metaKey: true });
    expect(store.getState().sidebarOpen).toBe(true);
    fireEvent.keyDown(window, { key: '0', metaKey: true });
    // A pop-out cannot hold the Projects page (its view is put back in front), so this opens the switcher.
    expect(store.getState().paletteOpen).toBe(true);
    expect(store.getState().paletteScope).toBe('recent');
    expect(screen.getByRole('dialog', { name: /palette|command|search/i })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.keyDown(window, { key: 'w', metaKey: true });
    expect(getPreloadMock().closeThisWindow).toHaveBeenCalled();
    const session = store.getState().activeSessionByProject.p1;
    fireEvent.keyDown(window, { key: 'n', metaKey: true });
    expect(store.getState().activeSessionByProject.p1).toBe(session);
    expect(getPreloadMock().openPlace).toHaveBeenCalledWith('p1', { newChat: true });
  });
});
