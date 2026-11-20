import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockMatchMedia } from '../test/media';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { createActions } from '../store/actions';
import { notePane } from '../store/closeFocused';
import { hydrate } from '../store/hydrate';
import { applyWindowChanged } from '../store/reduce';
import { getPreloadMock as pm } from '../test/preloadMock';
import { createIdxStore } from '../store/store';
import { NEW_CHAT_TITLE } from './HomeHero';
import { PROJECTS_PAGE } from '#config';
import { HOME_PAGE } from '@idx/protocol/config-home';
import { usePrefs } from '../theme/prefs';

// ticket 879: these tests drive the tab strip (on by default again, ticket 964) and set it explicitly.
beforeEach(() => usePrefs.setState({ showProjectTabs: true, projectTabsChosen: true }));

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { App } = await import('../app/App');

const p1 = makeProject({ id: 'p1', name: 'idx', kind: 'repo', lastOpenedAt: 2 });
const p2 = makeProject({ id: 'p2', name: 'website', kind: 'repo', lastOpenedAt: 1 });
const win = (projectIds: string[], activeProjectId: string | null) =>
  [{ id: 'w1', bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds, activeProjectId, layout: {} } as never];
const host = (windows: never[]) => createFakeHost({
  'project.list': () => [p1, p2], 'window.list': () => windows, 'profile.list': () => [makeProfile()],
  'session.list': ({ projectId }) => (projectId === 'p1' || projectId === undefined ? [makeSession({ id: 's1', projectId: 'p1', title: 'Refactor store' })] : []),
});

describe('restore (IDX-25)', () => {
  it('a fresh launch with nothing to restore (no window record) opens on Home, not the most recent project', async () => {
    const store = createIdxStore('w1');
    await hydrate(host([]), store);
    expect(store.getState().windowProjectIds).toEqual([]);
    expect(store.getState().activeProjectId).toBeNull();
  });
  it('a window record with no projects opens on Home', async () => {
    const store = createIdxStore('w1');
    await hydrate(host(win([], null)), store);
    expect(store.getState().activeProjectId).toBeNull();
  });
  it('a window saved on Home (projects, activeProjectId null) restores to Home with its tabs', async () => {
    const store = createIdxStore('w1');
    await hydrate(host(win(['p1', 'p2'], null)), store);
    expect(store.getState().windowProjectIds).toEqual(['p1', 'p2']);
    expect(store.getState().activeProjectId).toBeNull();
  });
  it('window.changed keeps an explicit null (Home); a stale active id falls back to the first tab', () => {
    const s = createIdxStore('w1', { windowProjectIds: ['p1'], activeProjectId: 'p1' }).getState();
    expect(applyWindowChanged(s, { id: 'w1', projectIds: ['p1', 'p2'], activeProjectId: null } as never)).toEqual({ windowProjectIds: ['p1', 'p2'], activeProjectId: null });
    expect(applyWindowChanged(s, { id: 'w1', projectIds: ['p1', 'p2'], activeProjectId: 'gone' } as never).activeProjectId).toBe('p1');
  });
  it('a window with projects restores them as before, with its active tab', async () => {
    const store = createIdxStore('w1');
    await hydrate(host(win(['p1', 'p2'], 'p2')), store);
    expect(store.getState().windowProjectIds).toEqual(['p1', 'p2']);
    expect(store.getState().activeProjectId).toBe('p2');
  });
  it('App: nothing to restore → Home (ticket 727), then Projects one click away, the project-first sidebar and an empty strip', async () => {
    mockMatchMedia(() => true);
    render(<App client={host([])} store={createIdxStore('w1')} />);
    expect(await screen.findByRole('heading', { name: HOME_PAGE.copy.title })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Projects/ }));
    expect(await screen.findByRole('heading', { name: PROJECTS_PAGE.title })).toBeInTheDocument();
    expect(screen.queryByText('No projects yet')).toBeNull();
    expect(screen.getByRole('navigation', { name: 'Sidebar' })).toHaveAttribute('data-projects');
    expect(screen.queryByTestId('topbar-project')).toBeNull();
    // ticket 456: Projects lists every project with its chat count in one table.
    expect(await screen.findByRole('table', { name: 'Projects' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Project actions: idx' })).toBeInTheDocument(); // ticket 565: Open in new window is in this menu, not a button
    expect(screen.queryByRole('button', { name: /Open in new window/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /All projects…/ })).toBeNull();
  });
  it('App: a window with projects opens on the Inbox; its saved tab stays selected and the chat is one click away (IDX-1163)', async () => {
    mockMatchMedia(() => true);
    const store = createIdxStore('w1');
    render(<App client={host(win(['p1'], 'p1'))} store={store} />);
    expect(await screen.findByTestId('inbox-page')).toBeInTheDocument();
    expect(store.getState().activeProjectId).toBe('p1');
    expect(screen.queryByRole('heading', { name: NEW_CHAT_TITLE })).toBeNull();
  });
});

describe('Home holds through the host round trip (IDX-25)', () => {
  it('⌘0 with projects open: the saved window comes back as window.changed with activeProjectId null and Home stays', async () => {
    mockMatchMedia(() => true);
    const client = host(win(['p1', 'p2'], 'p1'));
    // Like main + host: every persisted window record is echoed back to the renderer as window.changed.
    // IDX-668: count echoes still in flight so the test waits for them to land (a condition) instead of sleeping a guessed time.
    let inFlight = 0;
    const echoesLanded = (): Promise<void> => waitFor(() => expect(inFlight).toBe(0), { timeout: 5000 });
    vi.mocked(pm().persistWindow).mockImplementation(async (w) => {
      inFlight++;
      setTimeout(() => {
        client.emit('window.changed', { window: { id: 'w1', bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds: w.projectIds, activeProjectId: w.activeProjectId, layout: {} } as never });
        inFlight--;
      }, 20);
    });
    const store = createIdxStore('w1');
    render(<App client={client} store={store} />);
    // ticket 1259: the open projects are the sidebar's project rows (the header no longer repeats them as tabs).
    await waitFor(() => expect(document.querySelector('[data-project-row]')).not.toBeNull());
    // Let boot-time saves echo back first (on a loaded machine they can land after the key press and win).
    await waitFor(() => expect(pm().persistWindow).toHaveBeenCalled(), { timeout: 5000 });
    await echoesLanded();
    act(() => { fireEvent.keyDown(window, { key: '0', metaKey: true }); });
    await waitFor(() => expect(pm().persistWindow).toHaveBeenLastCalledWith(expect.objectContaining({ activeProjectId: null, projectIds: ['p1', 'p2'] })));
    await echoesLanded(); // the Home save's echo has come back; Home must hold
    await act(async () => { await Promise.resolve(); });
    expect(store.getState().activeProjectId).toBeNull();
    expect(screen.getByRole('heading', { name: PROJECTS_PAGE.title })).toBeInTheDocument();
    expect(store.getState().windowProjectIds).toEqual(['p1', 'p2']); // both projects stay open in this window
    vi.mocked(pm().persistWindow).mockReset();
  });
});

describe('⌘W and closing tabs (IDX-25)', () => {
  // ticket 633: the last focused area is module state; each test starts in the chat area.
  beforeEach(() => notePane('main'));
  // IDX-668: closeFocused('strip') / ('panel') queues a two-frame focus move (focusAreaItem) that outlives these store-only tests.
  // Under load it fired during a LATER test's App, put focus on its project tab, and the next ⌘W closed the project (view 'projects').
  // Drain the frames queued by the test that just ended so nothing leaks into the next one.
  afterEach(async () => { for (let i = 0; i < 2; i++) await new Promise<void>((r) => requestAnimationFrame(() => r())); });
  const setup = (windowProjectIds: string[]) => {
    const store = createIdxStore('w1', {
      boot: { status: 'ready', error: null }, windowProjectIds, activeProjectId: 'p1', projects: { p1, p2 },
      activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) },
      rightPanel: { open: true, tab: 'files' },
    });
    return { store, actions: createActions(createFakeHost(), store) };
  };
  it('ticket 633 on the last tab ⌘W closes the chat view, then nothing; the tab closes from the strip: Home (nothing archived; ⌘⇧T brings it back)', async () => {
    const { store, actions } = setup(['p1']);
    await actions.closeFocused('main');
    expect(store.getState().activeProjectId).toBe('p1');
    expect(store.getState().activeSessionByProject.p1).toBeNull();
    expect(store.getState().rightPanel.open).toBe(true);
    expect(await actions.closeFocused('main')).toBe('none');
    expect(store.getState().rightPanel.open).toBe(true);
    expect(store.getState().activeProjectId).toBe('p1');
    await actions.closeFocused('strip');
    expect(store.getState().activeProjectId).toBeNull();
    expect(store.getState().projects.p1?.archived).toBe(false);
    await actions.reopenClosed();
    expect(store.getState().windowProjectIds).toEqual(['p1']);
  });
  it('with other tabs open ⌘W on a tab goes to its neighbour, never Home', async () => {
    const { store, actions } = setup(['p1', 'p2']);
    for (let i = 0; i < 3; i++) await actions.closeFocused('main');
    expect(store.getState().activeProjectId).toBe('p1'); // ticket 633: the chat area never closes the project tab
    await actions.closeFocused('strip');
    expect(store.getState().activeProjectId).toBe('p2');
  });
  it('archiving the last tab removes it from the window and lands on Home; Undo puts it back in front', async () => {
    const { useToasts } = await import('../ui/Toast');
    const store = createIdxStore('w1', { windowProjectIds: ['p1'], activeProjectId: 'p1', projects: { p1 } });
    const client = createFakeHost({ 'project.archive': () => ({ ...p1, archived: true }), 'project.open': () => p1 });
    await createActions(client, store).archiveProject('p1');
    expect(store.getState().activeProjectId).toBeNull();
    expect(store.getState().windowProjectIds).toEqual([]);
    await act(async () => { useToasts.getState().items.at(-1)?.action?.onClick(); });
    expect(store.getState().windowProjectIds).toEqual(['p1']);
    expect(store.getState().activeProjectId).toBe('p1');
    expect(store.getState().projects.p1?.archived).toBe(false);
  });
  it('archiving one of several tabs removes it from the strip, the neighbour comes forward; Undo restores its place', async () => {
    const { useToasts } = await import('../ui/Toast');
    const p3 = makeProject({ id: 'p3', name: 'docs', kind: 'repo' });
    const store = createIdxStore('w1', { windowProjectIds: ['p1', 'p2', 'p3'], activeProjectId: 'p2', projects: { p1, p2, p3 } });
    const client = createFakeHost({ 'project.archive': () => ({ ...p2, archived: true }), 'project.open': () => p2 });
    await createActions(client, store).archiveProject('p2');
    expect(store.getState().windowProjectIds).toEqual(['p1', 'p3']);
    expect(store.getState().activeProjectId).toBe('p3');
    await act(async () => { useToasts.getState().items.at(-1)?.action?.onClick(); });
    expect(store.getState().windowProjectIds).toEqual(['p1', 'p2', 'p3']);
    expect(store.getState().activeProjectId).toBe('p2');
  });
  it('a failed archive keeps the tab where it was', async () => {
    const store = createIdxStore('w1', { windowProjectIds: ['p1', 'p2'], activeProjectId: 'p1', projects: { p1, p2 } });
    const client = createFakeHost({ 'project.archive': () => Promise.reject(new Error('nope')) });
    await createActions(client, store).archiveProject('p1');
    expect(store.getState().windowProjectIds).toEqual(['p1', 'p2']);
    expect(store.getState().activeProjectId).toBe('p1');
  });
  it('App: ⌘W twice on the only tab closes the chat, then nothing: the project tab stays (ticket 633; was Projects, ticket 456)', async () => {
    mockMatchMedia(() => true);
    const store = createIdxStore('w1');
    render(<App client={host(win(['p1'], 'p1'))} store={store} />);
    await screen.findByTestId('inbox-page');
    act(() => { store.setState((s) => ({ view: 'chat', activeSessionByProject: { ...s.activeSessionByProject, p1: 's1' } })); });
    await screen.findByTestId('topbar-project');
    act(() => { fireEvent.keyDown(window, { key: 'w', metaKey: true }); });
    expect(screen.queryByRole('heading', { name: NEW_CHAT_TITLE })).toBeNull();
    act(() => { fireEvent.keyDown(window, { key: 'w', metaKey: true }); });
    expect(store.getState().view).toBe('chat');
    expect(store.getState().windowProjectIds).toEqual(['p1']);
  });
});
