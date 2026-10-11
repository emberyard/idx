import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { keysFor, LAYOUT, shortcutInfo } from '#config';
import { useGlobalShortcuts } from '../app/useGlobalShortcuts';
import { untypedClient } from '../host/client';
import { shortcutAccelerator } from '@idx/protocol/config';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { createLazyRegistry, TerminalRegistryProvider } from '../terminal';
import { TerminalDrawer } from './TerminalDrawer';

function Keys() { useGlobalShortcuts(); return null; }

function setup(state = {}) {
  const client = createFakeHost();
  const registry = createLazyRegistry(untypedClient(client));
  const utils = renderWithIdx(
    <TerminalRegistryProvider registry={registry}><Keys /><TerminalDrawer /></TerminalRegistryProvider>,
    { client, state: { activeProjectId: 'p1', windowProjectIds: ['p1'], projects: { p1: makeProject({ id: 'p1', kind: 'repo', path: '/work/idx' }) }, boot: { status: 'ready', error: null }, ...state } },
  );
  return utils;
}
const ctrlBacktick = () => fireEvent.keyDown(window, { key: '`', code: 'Backquote', ctrlKey: true });

describe('terminal drawer (D5)', () => {
  it('⌃` is in the one shortcut table with a View menu item', () => {
    expect(keysFor('drawer.toggle')).toBe('ctrl+`');
    expect(shortcutInfo('drawer.toggle')).toMatchObject({ scope: 'app', menu: 'view', menuLabel: 'Toggle Terminal Drawer', command: 'toggle-terminal-drawer' });
    expect(shortcutAccelerator(keysFor('drawer.toggle'))).toBe('Ctrl+`');
  });

  it('⌃` opens a shell in the session\'s project folder under the chat (same terminal registry), ⌃` again hides it', async () => {
    const { client, store } = setup();
    expect(screen.queryByTestId('terminal-drawer')).toBeNull();
    act(() => { ctrlBacktick(); });
    const drawer = screen.getByRole('region', { name: 'Terminal drawer' });
    expect(drawer).toHaveStyle({ height: `${LAYOUT.drawer.default}px` });
    const id = store.getState().drawerTerminals.p1;
    await waitFor(() => expect(client.calls.find((c) => (c.method as string) === 'terminal.open')?.params).toEqual({
      projectId: 'p1', cwd: '/work/idx', cols: 80, rows: 24, terminalId: id,
    }));
    act(() => { ctrlBacktick(); });
    expect(screen.queryByTestId('terminal-drawer')).toBeNull();
    expect(store.getState().drawer.open).toBe(false);
  });

  it('Esc inside the drawer hands focus back to the composer (and never reaches the stop-turn key)', () => {
    const { store } = setup({ drawer: { open: true, height: 200 }, drawerTerminals: { p1: 'term-x' } });
    const before = store.getState().composerFocus;
    const drawer = screen.getByRole('region', { name: 'Terminal drawer' });
    const ev = fireEvent.keyDown(drawer, { key: 'Escape' });
    expect(ev).toBe(false); // default prevented
    expect(store.getState().composerFocus).toBe(before + 1);
    expect(store.getState().drawer.open).toBe(true);
  });

  it('restores open with its saved height (clamped), and ⤢ moves the terminal into the right panel', async () => {
    const { store, user } = setup({ drawer: { open: true, height: 10 }, drawerTerminals: { p1: 'term-x' } });
    expect(screen.getByRole('region', { name: 'Terminal drawer' })).toHaveStyle({ height: `${LAYOUT.drawer.min}px` });
    await user.click(screen.getByRole('button', { name: 'Move terminal to the right panel' }));
    expect(store.getState().terminals.p1).toEqual([{ id: 'term-x' }]);
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'terminal' });
    expect(screen.queryByTestId('terminal-drawer')).toBeNull();
  });

  it('a project without a drawer shell yet gets one when it comes to the front with the drawer open', async () => {
    const { store } = setup({ drawer: { open: true, height: 200 } });
    await waitFor(() => expect(store.getState().drawerTerminals.p1).toMatch(/^term-/));
    expect(screen.getByRole('region', { name: 'Terminal drawer' })).toBeInTheDocument();
  });
});
