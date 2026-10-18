import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { keysFor, LAYOUT, SHORTCUTS, shortcutInfo } from '#config';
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
      projectId: 'p1', cwd: '/work/idx', cols: 80, rows: 24, scrollbackLines: 5000, terminalId: id,
    }));
    act(() => { ctrlBacktick(); });
    expect(screen.queryByTestId('terminal-drawer')).toBeNull();
    expect(store.getState().drawer.open).toBe(false);
  });

  it('Esc belongs to the shell (vim, fzf, less, TUIs): not swallowed, no composer jump, never the stop-turn key', () => {
    const { store } = setup({ drawer: { open: true, height: 200 }, drawerTerminals: { p1: 'term-x' } });
    const before = store.getState().composerFocus;
    const input = document.createElement('textarea'); // stands in for xterm's input
    screen.getByRole('region', { name: 'Terminal drawer' }).appendChild(input);
    input.focus();
    const ev = fireEvent.keyDown(input, { key: 'Escape' });
    expect(ev).toBe(true); // not default-prevented: xterm sends it to the PTY
    expect(store.getState().composerFocus).toBe(before);
    expect(store.getState().drawer.open).toBe(true);
  });
  it('from inside the drawer, ⌃` hides it and hands focus to the composer; ⌘L returns to the composer and keeps it open', () => {
    const { store } = setup({ drawer: { open: true, height: 200 }, drawerTerminals: { p1: 'term-x' } });
    const input = document.createElement('textarea');
    screen.getByRole('region', { name: 'Terminal drawer' }).appendChild(input);
    input.focus();
    const before = store.getState().composerFocus;
    act(() => { fireEvent.keyDown(input, { key: 'l', code: 'KeyL', metaKey: true }); });
    expect(store.getState().composerFocus).toBe(before + 1);
    expect(store.getState().drawer.open).toBe(true);
    act(() => { fireEvent.keyDown(input, { key: '`', code: 'Backquote', ctrlKey: true }); });
    expect(store.getState().drawer.open).toBe(false);
    expect(store.getState().composerFocus).toBe(before + 2);
  });
  it('the hint names ⌃` and ⌘L from the shortcut table (no Esc), and ⌘L does not clash with any other key', () => {
    setup({ drawer: { open: true, height: 200 }, drawerTerminals: { p1: 'term-x' } });
    expect(screen.getByRole('region', { name: 'Terminal drawer' })).toHaveTextContent('⌃` to hide · ⌘L to the chat');
    const owners = SHORTCUTS.filter((s) => s.scope === 'app' && (s.keys as readonly string[]).includes(keysFor('composer.focus')));
    expect(owners.map((s) => s.id)).toEqual(['composer.focus']);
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
