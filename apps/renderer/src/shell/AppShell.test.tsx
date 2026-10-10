import { screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { mockMatchMedia } from '../test/media';
import { renderWithIdx } from '../test/render';
import { AppShell } from './AppShell';
import { TopBar } from './TopBar';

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
  await user.click(screen.getByRole('button', { name: 'Search projects, sessions and commands' }));
  expect(store.getState().paletteOpen).toBe(true);
});

it('collapses the sidebar below 1000px and shows it as an overlay on toggle', async () => {
  mockMatchMedia(() => false);
  const { user } = renderWithIdx(ui);
  expect(screen.queryByRole('navigation', { name: 'Sessions' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Toggle sidebar' }));
  expect(screen.getByRole('navigation', { name: 'Sessions' })).toBeInTheDocument();
});
it('the top bar has a New chat button that quick-starts a chat', async () => {
  mockMatchMedia(() => true);
  const { user, client } = renderWithIdx(ui);
  await user.click(screen.getByRole('button', { name: 'New chat' }));
  expect(client.calls.map((c) => c.method)).toContain('session.quickStart');
});
