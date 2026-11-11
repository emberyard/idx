import { act as rtlAct, screen } from '@testing-library/react';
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
    topBar={<TopBar strip={<div>strip</div>} />}
    sidebar={<nav aria-label="Sessions">side</nav>}
    main={<div>chat</div>}
    panel={<div>panel</div>}
  />
);

it('lays out banner, sidebar, main and the panel when open', async () => {
  mockMatchMedia(() => true);
  const { user, store } = renderWithIdx(ui, { state: { rightPanel: { open: true, tab: 'files' } } });
  expect(screen.getByRole('banner')).toHaveClass('h-topbar');
  expect(screen.getByRole('navigation', { name: 'Sessions' })).toBeInTheDocument();
  expect(screen.getByRole('main')).toHaveTextContent('chat');
  expect(screen.getByRole('complementary', { name: 'Panel' })).toHaveTextContent('panel');
  await user.click(screen.getByRole('button', { name: 'Toggle right panel' }));
  expect(store.getState().rightPanel.open).toBe(false);
  expect(screen.queryByRole('complementary')).toBeNull();
  await user.click(screen.getByTestId('topbar-more'));
  await user.click(await screen.findByRole('menuitem', { name: /^Search/ }));
  expect(store.getState().paletteOpen).toBe(true);
});

it('collapses the sidebar below 1000px and shows it as an overlay on toggle', async () => {
  mockMatchMedia(() => false);
  const { user } = renderWithIdx(ui);
  expect(screen.queryByRole('navigation', { name: 'Sessions' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Toggle sidebar' }));
  expect(screen.getByRole('navigation', { name: 'Sessions' })).toBeInTheDocument();
});
it('ticket 456: the top bar New chat shows only while the sidebar is hidden; it opens the composer and creates nothing yet (Polish A)', async () => {
  mockMatchMedia(() => true);
  const { user, client, store } = renderWithIdx(ui);
  expect(screen.queryByRole('button', { name: 'New chat' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Toggle sidebar' }));
  await user.click(screen.getByRole('button', { name: 'New chat' }));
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
  await user.click(screen.getByRole('button', { name: 'Toggle right panel' }));
  expect(store.getState().panelMaximized).toBe(false);
  act(() => actions.toggleMaximizePanel());
  expect(store.getState().rightPanel.open).toBe(true);
  expect(panel()).toHaveAttribute('data-maximized', 'true');
});
