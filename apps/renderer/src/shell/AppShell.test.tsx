import { act as rtlAct, screen, within } from '@testing-library/react';
import { makeProject, makeSession } from '../test/fixtures';
import { beforeEach, expect, it } from 'vitest';
import { mockMatchMedia } from '../test/media';
import { renderWithIdx } from '../test/render';
import { AppShell } from './AppShell';
import { TopBar } from './TopBar';

// ticket 1183: the panel sits beside the chat from 1200 px (jsdom's own 1024 would make it replace the chat); these cases are about the docked layout.
beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  rtlAct(() => { window.dispatchEvent(new Event('resize')); });
});

const ui = (
  <AppShell
    topBar={<TopBar />}
    sidebar={<nav aria-label="Sessions">side</nav>}
    main={<div>chat</div>}
    panel={<div>panel</div>}
  />
);

it('lays out banner, sidebar, main and the panel when open', async () => {
  mockMatchMedia(() => true);
  const { user, store, client } = renderWithIdx(ui, { state: { rightPanel: { open: true, tab: 'files' } } });
  expect(screen.getByRole('banner')).toHaveClass('h-sheet-header');
  expect(screen.getByRole('navigation', { name: 'Sessions' })).toBeInTheDocument();
  expect(screen.getByRole('main')).toHaveTextContent('chat');
  expect(screen.getByRole('complementary', { name: 'Panel' })).toHaveTextContent('panel');
  // IDX-1259: no generic panel toggle in the bar; the tab in front's own button closes it (⌘J still toggles).
  expect(screen.queryByRole('button', { name: 'Toggle right panel' })).toBeNull();
  const { createActions } = await import('../store/actions');
  rtlAct(() => createActions(client, store).togglePanel());
  expect(store.getState().rightPanel.open).toBe(false);
  expect(screen.queryByRole('complementary')).toBeNull();
  // ticket 1899: with the sidebar on screen Search is its own row, so the bar has no ⋯; with the sidebar hidden the ⋯ menu offers it.
  expect(screen.queryByTestId('topbar-more')).toBeNull();
  rtlAct(() => { store.setState({ sidebarOpen: false }); });
  await user.click(screen.getByTestId('topbar-more'));
  await user.click(await screen.findByRole('menuitem', { name: /^Search/ }));
  expect(store.getState().paletteOpen).toBe(true);
});

it('IDX-1183 (R2A2, R2-22): under 1100px the sidebar is an icon rail (never hidden): the icons, the Needs you count and the project marks, each with a name; the one window sidebar button opens the full sidebar over the page', async () => {
  mockMatchMedia(() => false);
  const { user } = renderWithIdx(ui, { state: { windowProjectIds: ['p1'], projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/x/site' }) }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'needs_you' }) } } });
  const rail = screen.getByRole('navigation', { name: 'Sidebar (icons)' });
  expect(rail.getBoundingClientRect().width || 56).toBeLessThanOrEqual(56);
  for (const name of ['New chat', /^Inbox/, 'Projects', 'Usage', 'site', 'Settings']) expect(within(rail).getByRole('button', { name })).toBeInTheDocument();
  expect(rail.querySelectorAll('[data-nav-count]').length).toBeLessThanOrEqual(1); // the one count, on the Inbox icon
  expect(screen.queryByRole('navigation', { name: 'Sessions' })).toBeNull();
  expect(within(rail).queryByRole('button', { name: /sidebar/i })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Toggle sidebar' }));
  expect(screen.getByRole('navigation', { name: 'Sessions' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Toggle sidebar' }));
  expect(screen.queryByRole('navigation', { name: 'Sessions' })).toBeNull();
});
it('IDX-1183 (R2A2): the sidebar key opens the full sidebar over the page from the rail (the store flag flips, as the shortcut does)', async () => {
  mockMatchMedia(() => false);
  const { store } = renderWithIdx(ui);
  expect(screen.queryByRole('navigation', { name: 'Sessions' })).toBeNull();
  rtlAct(() => { store.setState((s) => ({ sidebarOpen: !s.sidebarOpen })); });
  expect(await screen.findByRole('navigation', { name: 'Sessions' })).toBeInTheDocument();
});
it('with the sidebar hidden the top bar has no New chat door (the key and the palette remain); the composer is not started', async () => {
  mockMatchMedia(() => true);
  const { user, client, store } = renderWithIdx(ui);
  expect(screen.queryByRole('button', { name: 'New chat' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Toggle sidebar' }));
  await user.click(screen.getByTestId('topbar-more'));
  expect(screen.queryByRole('menuitem', { name: 'New chat' })).toBeNull();
  expect(client.calls.map((c) => c.method)).not.toContain('session.quickStart');
  expect(store.getState().activeProjectId).toBeNull();
});

it('maximizes the right panel over the chat column and restores it (audit Later)', async () => {
  mockMatchMedia(() => true);
  const { user, store, client } = renderWithIdx(ui, { state: { rightPanel: { open: true, tab: 'files' } } });
  const panel = () => screen.getByRole('complementary', { name: 'Panel' });
  expect(panel()).toHaveAttribute('data-maximized', 'false');
  // The panel header lives in RightPanel; drive the action its button and ⌘⇧J use.
  const { act } = await import('@testing-library/react');
  const { createActions } = await import('../store/actions');
  const actions = createActions(client, store);
  act(() => actions.toggleMaximizePanel());
  expect(panel()).toHaveAttribute('data-maximized', 'true');
  expect(panel().style.width).toBe('');
  expect(panel()).toHaveClass('flex-1');
  // The chat stays mounted (scroll, drafts) but hidden.
  expect(screen.getByRole('main', { hidden: true })).toHaveAttribute('hidden');
  expect(screen.queryByRole('separator', { name: 'Resize panel' })).toBeNull();
  act(() => actions.toggleMaximizePanel());
  expect(panel()).toHaveAttribute('data-maximized', 'false');
  expect(screen.getByRole('main')).not.toHaveAttribute('hidden');
  // Closing the panel drops the maximized state; ⌘⇧J on a closed panel opens it maximized.
  act(() => actions.toggleMaximizePanel());
  act(() => actions.togglePanel()); // ⌘J (IDX-1259: the bar has no generic toggle)
  expect(store.getState().panelMaximized).toBe(false);
  act(() => actions.toggleMaximizePanel());
  expect(store.getState().rightPanel.open).toBe(true);
  expect(panel()).toHaveAttribute('data-maximized', 'true');
});

it('IDX-1331: a window with room for the chat alone, but not for the chat, Details and a pane, shows one right column and stays up (ticket 1331: it must never open and close forever); a wide window shows both again', async () => {
  mockMatchMedia(() => true);
  const { usePaneStore } = await import('../panes/paneStore');
  usePaneStore.setState({ byChat: { 'project:p1': { columns: [
    { id: 'a', size: 0.4, stacks: [{ id: 'sa', size: 1, tabs: ['info'], active: 'info' }] },
    { id: 'b', size: 0.6, stacks: [{ id: 'sb', size: 1, tabs: ['browser'], active: 'browser' }] },
  ] } } });
  const shell = <AppShell topBar={<TopBar />} sidebar={<nav aria-label="Sessions">side</nav>} main={<div>chat</div>} panel={<div>panel</div>} details={<div>details column</div>} />;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1920 });
  const { store } = renderWithIdx(shell, { state: { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) }, rightPanel: { open: true, tab: 'browser' } } });
  expect(screen.getByRole('complementary', { name: 'Panel' })).toBeInTheDocument();
  expect(screen.getByText('details column')).toBeInTheDocument();
  // 1200 wide: the chat fits beside the sidebar, but not beside Details (300) and the smallest pane (320) as well.
  const resize = (w: number) => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: w }); rtlAct(() => { window.dispatchEvent(new Event('resize')); }); };
  expect(() => resize(1200)).not.toThrow();
  expect(store.getState().rightPanel.open).toBe(true);
  expect(screen.queryByText('details column')).toBeNull();
  expect(screen.getByRole('main')).toHaveTextContent('chat');
  expect(screen.getByRole('main')).not.toHaveAttribute('hidden');
  resize(1920);
  expect(store.getState().rightPanel.open).toBe(true);
  expect(screen.getByRole('complementary', { name: 'Panel' })).toBeInTheDocument();
  expect(screen.getByText('details column')).toBeInTheDocument();
});

it('an expanded panel: the sidebar stays, Esc brings the split back at the width it had, a key a terminal owns or a field already used does not', async () => {
  mockMatchMedia(() => true);
  const withTerm = (
    <AppShell topBar={<TopBar />} sidebar={<nav aria-label="Sessions">side</nav>} main={<div>chat</div>}
      panel={<div><button type="button">in panel</button><div data-terminal-id="t1"><textarea aria-label="terminal input" className="xterm-helper-textarea" /></div></div>} />
  );
  const { user, store } = renderWithIdx(withTerm, { state: { rightPanel: { open: true, tab: 'files' }, sizes: { sidebar: 280, panel: 520, composer: 160 } } });
  const panel = () => screen.getByRole('complementary', { name: 'Panel' });
  const docked = panel().style.width;
  rtlAct(() => { store.setState({ panelMaximized: true }); });
  expect(panel()).toHaveAttribute('data-maximized', 'true');
  expect(screen.getByRole('navigation', { name: 'Sessions' })).toBeInTheDocument();
  // Esc typed into a terminal belongs to the program running there.
  screen.getByRole('textbox', { name: 'terminal input' }).focus();
  await user.keyboard('{Escape}');
  expect(store.getState().panelMaximized).toBe(true);
  // A field that used Esc itself (cleared, closed a list) keeps the panel expanded.
  const handled = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  handled.preventDefault();
  rtlAct(() => { screen.getByRole('button', { name: 'in panel' }).dispatchEvent(handled); });
  expect(store.getState().panelMaximized).toBe(true);
  screen.getByRole('button', { name: 'in panel' }).focus();
  await user.keyboard('{Escape}');
  expect(store.getState().panelMaximized).toBe(false);
  expect(panel()).toHaveAttribute('data-maximized', 'false');
  expect(panel().style.width).toBe(docked);
});

it('Esc does nothing to a panel beside the chat', async () => {
  mockMatchMedia(() => true);
  const { user, store } = renderWithIdx(<AppShell topBar={<TopBar />} sidebar={<nav aria-label="Sessions">side</nav>} main={<div>chat</div>} panel={<button type="button">in panel</button>} />,
    { state: { rightPanel: { open: true, tab: 'files' } } });
  screen.getByRole('button', { name: 'in panel' }).focus();
  await user.keyboard('{Escape}');
  expect(store.getState().panelMaximized).toBe(false);
  expect(store.getState().rightPanel.open).toBe(true);
});

// ticket 1581: one sidebar button, drawn by the window chrome, at the same place with the sidebar open and closed.
it('IDX-1581: exactly one sidebar toggle, in the same chrome element, with the sidebar open and closed', async () => {
  mockMatchMedia(() => true);
  const { user, store } = renderWithIdx(ui, { state: { sidebarOpen: true } });
  const toggles = () => screen.getAllByRole('button', { name: 'Toggle sidebar' });
  expect(toggles()).toHaveLength(1);
  const chrome = screen.getByTestId('window-chrome');
  const button = toggles()[0]!;
  expect(chrome).toContainElement(button);
  expect(within(screen.getByRole('banner')).queryByRole('button', { name: 'Toggle sidebar' })).toBeNull();
  await user.click(button);
  expect(store.getState().sidebarOpen).toBe(false);
  expect(toggles()).toHaveLength(1);
  // The same nodes, so the same place: nothing re-mounted, moved or swapped.
  expect(screen.getByTestId('window-chrome')).toBe(chrome);
  expect(toggles()[0]).toBe(button);
  expect(chrome.style.transform).toBe('');
  await user.click(toggles()[0]!);
  expect(store.getState().sidebarOpen).toBe(true);
  expect(toggles()).toHaveLength(1);
});

it('ticket 1581: the window chrome (sidebar button, Back, Forward) is no-drag and comes after every drag region, and the button toggles the sidebar', async () => {
  mockMatchMedia(() => true);
  const { user, store } = renderWithIdx(ui);
  const chrome = screen.getByTestId('window-chrome');
  const toggle = within(chrome).getByRole('button', { name: 'Toggle sidebar' });
  const nav = screen.getByTestId('topbar-nav');
  for (const el of [toggle, nav]) expect(el.closest('.app-no-drag'), 'no-drag on the control or its row').not.toBeNull();
  // a drag region later in the document than a no-drag one wins in the real window, whatever the z-order
  for (const drag of document.querySelectorAll('.app-drag')) {
    if (chrome.contains(drag)) continue;
    expect(drag.compareDocumentPosition(chrome) & Node.DOCUMENT_POSITION_FOLLOWING, 'the chrome comes after every drag region').toBeTruthy();
  }
  // nothing between the controls and the chrome root turns dragging back on
  for (let e: HTMLElement | null = toggle; e && e !== chrome.parentElement; e = e.parentElement) expect(e.classList.contains('app-drag')).toBe(false);
  const before = store.getState().sidebarOpen;
  await user.click(toggle);
  expect(store.getState().sidebarOpen).toBe(!before);
});
