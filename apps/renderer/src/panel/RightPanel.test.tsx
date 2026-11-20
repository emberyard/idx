import { act, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { makeProject, makeSession } from '../test/fixtures';
import { getPreloadMock } from '../test/preloadMock';
import { usePanelPopOut } from './panelPopOut';
import { renderWithIdx } from '../test/render';
import { RightPanel } from './RightPanel';
import { AppShell } from '../shell/AppShell';

it('switches tabs and closes', async () => {
  const views = { files: <p>files view</p>, browser: <p>browser view</p>, diff: <p>diff view</p>, terminal: <p>terminal view</p>, details: <p>details view</p> };
  const { user, store } = renderWithIdx(<RightPanel views={views} />, { state: { rightPanel: { open: true, tab: 'files' } } });
  expect(screen.getByRole('tabpanel')).toHaveTextContent('files view');
  await user.click(screen.getByRole('tab', { name: 'Changes' }));
  expect(store.getState().rightPanel.tab).toBe('diff');
  expect(screen.getByRole('tabpanel')).toHaveTextContent('diff view');
  await user.click(screen.getByRole('button', { name: 'Close panel' }));
  expect(store.getState().rightPanel.open).toBe(false);
});

it('the header button maximizes and restores the panel (audit Later)', async () => {
  const views = { files: <p>files view</p>, browser: <p>browser view</p>, diff: <p>diff view</p>, terminal: <p>terminal view</p>, details: <p>details view</p> };
  const { user, store } = renderWithIdx(<RightPanel views={views} />, { state: { rightPanel: { open: true, tab: 'files' } } });
  await user.click(screen.getByRole('button', { name: 'Maximize panel' }));
  expect(store.getState().panelMaximized).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Restore panel' }));
  expect(store.getState().panelMaximized).toBe(false);
});

// IDX-565 (supersedes ticket 639's header button): Pop out is a row of the panel menu, never a header button; the row is left out when
// the tab has nothing to pop out; Maximize and Close stay where they were.
it('Pop out is in the panel menu, not a header button, and only when the tab has something to pop out', async () => {
  const views = { files: <p>files view</p>, browser: <p>browser view</p>, diff: <p>diff view</p>, terminal: <p>terminal view</p>, details: <p>details view</p> };
  const { user, store } = renderWithIdx(<RightPanel views={views} />, { state: { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) }, rightPanel: { open: true, tab: 'diff' } } });
  expect(screen.queryByRole('button', { name: 'Pop out to new window' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Panel menu' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Pop out to new window' }));
  expect(getPreloadMock().views.popOut).toHaveBeenCalledWith({ kind: 'diff', projectId: 'p1', ref: {} });
  // ticket 1247: Opened (was Details) is a tab only while something is open or it is in front (the ⌃⌘5 shortcut).
  expect(screen.queryByRole('tab', { name: 'Opened' })).toBeNull();
  act(() => store.setState({ rightPanel: { open: true, tab: 'details' } }));
  expect(screen.getByRole('tab', { name: 'Opened' })).toHaveAttribute('aria-selected', 'true');
  await user.click(screen.getByRole('button', { name: 'Panel menu' }));
  expect(await screen.findByRole('menuitem', { name: /Maximize panel/ })).toBeInTheDocument();
  expect(screen.queryByRole('menuitem', { name: 'Pop out to new window' })).toBeNull();
  await user.keyboard('{Escape}');
  const run = vi.fn();
  act(() => usePanelPopOut.getState().set('details', run));
  await user.click(screen.getByRole('button', { name: 'Panel menu' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Pop out to new window' }));
  expect(run).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: 'Pop out to new window' })).toBeNull();
  act(() => usePanelPopOut.getState().set('details', null));
});

it('the panel menu closes and maximizes the panel too', async () => {
  const views = { files: <p>files view</p>, browser: <p>browser view</p>, diff: <p>diff view</p>, terminal: <p>terminal view</p>, details: <p>details view</p> };
  const { user, store } = renderWithIdx(<RightPanel views={views} />, { state: { rightPanel: { open: true, tab: 'files' } } });
  await user.click(screen.getByRole('button', { name: 'Panel menu' }));
  await user.click(await screen.findByRole('menuitem', { name: /Maximize panel/ }));
  expect(store.getState().panelMaximized).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Panel menu' }));
  await user.click(await screen.findByRole('menuitem', { name: /Close panel/ }));
  expect(store.getState().rightPanel.open).toBe(false);
});

// IDX-1183 UX-39: the Changes tab of a chat with no changes used to fold the whole panel into a 28 px icon rail. It opens like every tab now.
it('UX-39: clicking Changes in a chat with no changes keeps the panel open on that tab (no rail)', async () => {
  const views = { files: <p>files view</p>, browser: <p>browser view</p>, diff: <p>No changes in this chat yet</p>, terminal: <p>terminal view</p>, details: <p>details view</p> };
  const { user, store } = renderWithIdx(
    <AppShell topBar={<div>top</div>} sidebar={null} main={<div>chat</div>} panel={<RightPanel views={views} />} />,
    { state: { boot: { status: 'ready' as const, error: null }, activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) }, rightPanel: { open: true, tab: 'files' } } },
  );
  await user.click(screen.getByRole('tab', { name: 'Changes' }));
  expect(store.getState().rightPanel).toMatchObject({ open: true, tab: 'diff' });
  expect(screen.getByRole('tabpanel')).toHaveTextContent('No changes in this chat yet');
  expect(screen.queryByTestId('panel-rail')).toBeNull();
  expect(screen.getByRole('complementary', { name: 'Panel' })).toBeInTheDocument();
});

it('IDX-1183 r3: under 1200px the Chat tab says Writing while a reply is running', () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1100 });
  const views = { files: <p>files</p>, browser: <p>b</p>, diff: <p>d</p>, terminal: <p>t</p>, details: <p>e</p> };
  renderWithIdx(
    <AppShell topBar={<div>top</div>} sidebar={null} main={<div>chat</div>} panel={<RightPanel views={views} />} />,
    { state: {
      boot: { status: 'ready', error: null },
      activeProjectId: 'p1',
      projects: { p1: makeProject({ id: 'p1' }) },
      activeSessionByProject: { p1: 's1' },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) },
      rightPanel: { open: true, tab: 'files' },
    } },
  );
  const back = screen.getByRole('button', { name: /Writing/ });
  expect(back).toHaveAttribute('data-live', 'true');
});

it('ticket 1247: the tabs are words in a fixed order (Changes, Files, Browser, Reports, Terminal); Reports is its own tab', async () => {
  const views = { files: <p>files view</p>, browser: <p>browser view</p>, diff: <p>diff view</p>, terminal: <p>terminal view</p>, details: <p>details view</p>, reports: <p>reports view</p> };
  const { user, store } = renderWithIdx(<RightPanel views={views} />, { state: { rightPanel: { open: true, tab: 'files' } } });
  const tabs = screen.getAllByRole('tab');
  expect(tabs.map((t) => t.textContent)).toEqual(['Changes', 'Files', 'Browser', 'Reports', 'Terminal']);
  for (const t of tabs) expect(t.querySelector('svg')).toBeNull();
  await user.click(screen.getByRole('tab', { name: 'Reports' }));
  expect(store.getState().rightPanel.tab).toBe('reports');
  expect(screen.getByRole('tabpanel')).toHaveTextContent('reports view');
});

it('ticket 1247 r2: an open from the chat brings Opened to the front with a brief highlight; otherwise it waits under More', async () => {
  const views = { files: <p>files view</p>, browser: <p>b</p>, diff: <p>d</p>, terminal: <p>t</p>, details: <p>opened view</p>, reports: <p>r</p> };
  const { store } = renderWithIdx(<RightPanel views={views} />, { state: { rightPanel: { open: true, tab: 'files' } } });
  expect(screen.queryByRole('tab', { name: 'Opened' })).toBeNull();
  act(() => store.setState({ rightPanel: { open: true, tab: 'details' } }));
  const tab = screen.getByRole('tab', { name: 'Opened' });
  expect(tab).toHaveAttribute('aria-selected', 'true');
  expect(tab.closest('[data-just-opened]')).not.toBeNull();
});
