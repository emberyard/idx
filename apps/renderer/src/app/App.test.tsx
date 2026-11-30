import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockMatchMedia } from '../test/media';
import { createFakeHost } from '../test/fakeHost';
import { makeAttention, makeProfile, makeProject, makeSession } from '../test/fixtures';
import { createIdxStore } from '../store/store';
import { HOST_WINDOW, PRODUCT_NAME } from '#config';
import { HOME_PAGE } from '@idx/protocol/config-home';
import { getPreloadMock as pm } from '../test/preloadMock';


vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { App } = await import('./App');

const populated = () => createFakeHost({
  'project.list': () => [makeProject({ id: 'p1', name: 'idx', kind: 'repo' }), makeProject({ id: 'p2', name: 'site', kind: 'repo' })],
  'window.list': () => [{ id: 'w1', bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds: ['p1', 'p2'], activeProjectId: 'p1', layout: {} } as never],
  'session.list': ({ projectId }) => (projectId === 'p2' ? [makeSession({ id: 's2', projectId: 'p2', title: 'Deploy' })] : []),
  'attention.list': () => [makeAttention({ sessionId: 's2', projectId: 'p2' })],
  'profile.list': () => [makeProfile()],
});

describe('App', () => {
  it('shows boot skeleton, then the shell', async () => {
    mockMatchMedia(() => true);
    render(<App client={populated()} store={createIdxStore('w1')} />);
    expect(screen.getByRole('status', { name: `Starting ${PRODUCT_NAME}` })).toBeInTheDocument();
    // ticket 1259: the header no longer repeats the open projects as tabs while the sidebar lists them.
    await waitFor(() => expect(document.querySelector('[data-project-row]')).not.toBeNull());
    expect(screen.getByRole('navigation', { name: 'Sidebar' })).toBeInTheDocument();
    // IDX-1163: a main window opens on the Inbox, not on the chat; the project's chat is one click on its tab.
    expect(screen.getByTestId('inbox-page')).toBeInTheDocument();
  });
  it('ticket 1504: All chats is not a chat, so the chat Details column is not drawn beside it and is back with the chat', async () => {
    mockMatchMedia(() => true);
    const store = createIdxStore('w1');
    render(<App client={populated()} store={store} />);
    await waitFor(() => expect(document.querySelector('[data-project-row]')).not.toBeNull());
    act(() => { store.setState({ view: 'chat', activeProjectId: 'p1', rightPanel: { open: true, tab: 'info' } }); });
    await waitFor(() => expect(document.querySelector('[data-details-column]')).not.toBeNull());
    act(() => { store.setState({ view: 'chats' }); });
    await waitFor(() => expect(document.querySelector('[data-details-column]')).toBeNull());
    expect(await screen.findByTestId('all-chats-page')).toBeInTheDocument();
    expect(store.getState().rightPanel.open).toBe(true);
    act(() => { store.setState({ view: 'chat' }); });
    await waitFor(() => expect(document.querySelector('[data-details-column]')).not.toBeNull());
  });
  it('a page that is not a chat (Activity, Projects, Home, Archive) draws no Details column; the chat brings it back unchanged', async () => {
    mockMatchMedia(() => true);
    const store = createIdxStore('w1');
    render(<App client={populated()} store={store} />);
    await waitFor(() => expect(document.querySelector('[data-project-row]')).not.toBeNull());
    act(() => { store.setState({ view: 'chat', activeProjectId: 'p1', rightPanel: { open: true, tab: 'info' } }); });
    await waitFor(() => expect(document.querySelector('[data-details-column]')).not.toBeNull());
    for (const view of ['activity', 'projects', 'home', 'archive'] as const) {
      act(() => { store.setState({ view }); });
      await waitFor(() => expect(document.querySelector('[data-details-column]')).toBeNull());
      expect(store.getState().rightPanel).toEqual({ open: true, tab: 'info' });
    }
    act(() => { store.setState({ view: 'chat' }); });
    await waitFor(() => expect(document.querySelector('[data-details-column]')).not.toBeNull());
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'info' });
  });
  it('boot error offers retry', async () => {
    let fail = true;
    const client = createFakeHost({ 'project.list': () => (fail ? Promise.reject(new Error('ECONNREFUSED')) : []) });
    render(<App client={client} store={createIdxStore('w1')} />);
    const down = await screen.findByTestId('host-down');
    expect(down.querySelector('.app-drag')).not.toBeNull();
    await waitFor(() => expect(down.querySelector('[data-traffic-inset]')).not.toBeNull());
    expect(down).toHaveTextContent('The background service stopped');
    expect(down).toHaveTextContent('Try again to connect');
    // The raw error is behind one toggle, never in the sentence.
    expect(down).not.toHaveTextContent('ECONNREFUSED');
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }));
    expect(down).toHaveTextContent('ECONNREFUSED');
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    // No projects: the window launches into Home (ticket 727), not an empty state.
    expect(await screen.findByRole('heading', { name: HOME_PAGE.copy.title })).toBeInTheDocument();
  });
  it('host down: the window retries by itself on a countdown, offers the logs and lists the chats it last saw', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      localStorage.setItem(HOST_WINDOW.lastKnown.storageKey, JSON.stringify([{ id: 's1', title: 'Rename the column', project: 'Site' }]));
      let calls = 0;
      const client = createFakeHost({ 'project.list': () => { calls += 1; return Promise.reject(new Error('ECONNREFUSED')); } });
      render(<App client={client} store={createIdxStore('w1')} />);
      const down = await screen.findByTestId('host-down');
      expect(within(down).getByText(HOST_WINDOW.nextTry(HOST_WINDOW.retryEverySec))).toBeInTheDocument();
      expect(within(down).getByRole('region', { name: HOST_WINDOW.lastKnown.title })).toHaveTextContent('Rename the column');
      // IDX-1419: the logs open here, readable (main reads them; the service is down), never a folder of .jsonl files in Finder.
      vi.mocked(pm().obs.readLog).mockImplementation(async (name: string) => ({ name, text: `${JSON.stringify({ ts: new Date().toISOString(), level: 'error', component: 'main', msg: 'host exited code=1' })}\n`, bytes: 90, found: true, cut: false, files: [name] }));
      fireEvent.click(within(down).getByRole('button', { name: HOST_WINDOW.showLogs }));
      const logs = await within(down).findByTestId('log-viewer-lines');
      expect(logs).toHaveTextContent('host exited code=1');
      expect(pm().obs.revealLogs).not.toHaveBeenCalled();
      const before = calls;
      await act(async () => { await vi.advanceTimersByTimeAsync(HOST_WINDOW.retryEverySec * 1000 + 100); });
      expect(calls).toBeGreaterThan(before);
      expect(screen.getByTestId('host-down')).toBeInTheDocument(); // still the same screen, not the Starting skeleton
    } finally { vi.useRealTimers(); localStorage.removeItem(HOST_WINDOW.lastKnown.storageKey); }
  });
  it('global shortcuts: ⌘K, ⌘2, ⌘⇧U, ⌘,', async () => {
    mockMatchMedia(() => true);
    const store = createIdxStore('w1');
    render(<App client={populated()} store={store} />);
    await waitFor(() => expect(document.querySelector('[data-project-row]')).not.toBeNull());
    act(() => { fireEvent.keyDown(window, { key: 'k', metaKey: true }); });
    expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeInTheDocument();
    act(() => { fireEvent.keyDown(window, { key: 'Escape' }); });
    await act(async () => { fireEvent.keyDown(window, { key: '2', metaKey: true }); });
    expect(store.getState().activeProjectId).toBe('p2');
    await act(async () => { fireEvent.keyDown(window, { key: 'u', metaKey: true, shiftKey: true }); });
    expect(store.getState().activeSessionByProject.p2).toBe('s2');
    act(() => { fireEvent.keyDown(window, { key: ',', metaKey: true }); });
    // ticket 1165: a window narrower than LAYOUT.settingsTopNavBelow (jsdom is 1024) has the list at the top of the page instead of in the sidebar slot.
    expect(await screen.findByTestId('settings-column', undefined, { timeout: 5000 })).toBeInTheDocument(); // Settings loads lazily; under load the chunk can take over a second
  });
  it('⌘N creates nothing until the first prompt; sending it makes the quick chat (named from the prompt) and docks', async () => {
    mockMatchMedia(() => true);
    const client = populated();
    client.handlers['session.quickStart'] = () => ({
      project: makeProject({ id: 'chat1', name: 'chat-k3x9q2', kind: 'sandbox' }),
      session: makeSession({ id: 'sq', projectId: 'chat1', title: 'New session' }),
    });
    const store = createIdxStore('w1');
    render(<App client={client} store={store} />);
    await waitFor(() => expect(document.querySelector('[data-project-row]')).not.toBeNull());
    act(() => { store.setState({ activeProjectId: null, homeIn: null }); }); // IDX-1162: with a project in front ⌘N is that project's chat; this is the project-less page. IDX-1183: No project chosen under "In:" (otherwise the project last in front is preselected)
    await act(async () => { fireEvent.keyDown(window, { key: 'n', metaKey: true }); });
    // Polish A: the Home composer, focused; no host call, no chat, no folder.
    expect(client.calls.some((c) => c.method === 'session.quickStart' || c.method === 'project.createSandbox' || c.method === 'session.create')).toBe(false);
    expect(store.getState().activeProjectId).toBeNull();
    const box = screen.getByRole('textbox', { name: 'Message' });
    expect(box).toHaveFocus();
    await act(async () => { fireEvent.change(box, { target: { value: 'fix the login redirect' } }); });
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }); });
    expect(client.calls.find((c) => c.method === 'session.quickStart')?.params).toMatchObject({ permissionMode: 'accept-edits', firstPrompt: 'fix the login redirect' });
    expect(store.getState().activeProjectId).toBe('chat1');
    expect(store.getState().activeSessionByProject.chat1).toBe('sq');
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(true);
  });
  it('an abandoned ⌘N leaves nothing behind (no chat, no folder)', async () => {
    mockMatchMedia(() => true);
    const client = populated();
    const store = createIdxStore('w1');
    render(<App client={client} store={store} />);
    await waitFor(() => expect(document.querySelector('[data-project-row]')).not.toBeNull());
    await act(async () => { fireEvent.keyDown(window, { key: 'n', metaKey: true }); });
    await act(async () => { fireEvent.keyDown(window, { key: 'n', metaKey: true }); });
    await act(async () => { fireEvent.keyDown(window, { key: '1', metaKey: true }); }); // ⌘1 switches to the first project (the header tabs moved out, ticket 1259)
    expect(client.calls.map((c) => c.method).filter((m) => /quickStart|createSandbox|session\.create/.test(m))).toEqual([]);
  });
  it('a notification click focuses that session', async () => {
    mockMatchMedia(() => true);
    let focus: (t: { projectId: string; sessionId: string }) => void = () => {};
    vi.mocked(pm().onFocusSession).mockImplementation((cb) => { focus = cb; return () => {}; });
    const store = createIdxStore('w1');
    render(<App client={populated()} store={store} />);
    await waitFor(() => expect(document.querySelector('[data-project-row]')).not.toBeNull());
    await act(async () => { focus({ projectId: 'p2', sessionId: 's2' }); });
    expect(store.getState().activeProjectId).toBe('p2');
    expect(store.getState().activeSessionByProject.p2).toBe('s2');
  });
});
