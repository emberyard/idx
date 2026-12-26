import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { untypedClient } from '../host/client';
import { createFakeHost } from '../test/fakeHost';
import { PANEL_EMPTY } from '#config';
import { makeProfile, makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { createLazyRegistry, TerminalRegistryProvider } from '../terminal';
import { TerminalPanel } from './TerminalPanel';

function setup() {
  const client = createFakeHost();
  const registry = createLazyRegistry(untypedClient(client));
  const utils = renderWithIdx(
    <TerminalRegistryProvider registry={registry}><TerminalPanel projectId="p1" /></TerminalRegistryProvider>,
    { client, state: { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', name: 'idx', path: '/work/idx' }) } } },
  );
  return utils;
}

it('empty → new terminal opens one tab through the terminal registry (cwd = project root)', async () => {
  const { user, client, store } = setup();
  expect(screen.getByRole('status')).toHaveTextContent('No terminal yet');
  await user.click(screen.getByRole('button', { name: 'New terminal' }));
  const [tab] = store.getState().terminals.p1 ?? [];
  expect(screen.getByRole('tab', { name: 'idx' })).toHaveAttribute('aria-selected', 'true');
  await waitFor(() => expect(client.calls.map((c) => c.method as string)).toContain('terminal.open'));
  expect(client.calls.find((c) => (c.method as string) === 'terminal.open')?.params).toEqual({
    projectId: 'p1', cwd: '/work/idx', cols: 80, rows: 24, scrollbackLines: 5000, terminalId: tab?.id,
  });
});

it('hands a session to the CLI, keeps tabs mounted and closes them', async () => {
  const { user, client, store } = setup();
  await user.click(screen.getByRole('button', { name: 'New terminal' }));
  await act(async () => {
    store.setState((s) => ({ terminals: { p1: [...(s.terminals.p1 ?? []), { id: 'h1', launch: { type: 'claude-handoff', sessionId: 's1', remoteControl: false } }] } }));
  });
  expect(screen.getByRole('tab', { name: 'Claude' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getAllByTestId('terminal-view')).toHaveLength(2);
  await waitFor(() => expect(client.calls.some((c) => (c.params as { launch?: unknown }).launch !== undefined)).toBe(true));
  await user.click(screen.getByRole('button', { name: 'Close Claude' }));
  await waitFor(() => expect(store.getState().terminals.p1).toHaveLength(1));
});

it('names tabs by the project or "Claude" for a handoff; repeats get a number', async () => {
  const { store } = setup();
  const handoff = { type: 'claude-handoff' as const, sessionId: 's1', remoteControl: false };
  await act(async () => {
    store.setState({ terminals: { p1: [{ id: 'a' }, { id: 'b' }, { id: 'c', launch: handoff }, { id: 'd', launch: handoff }] } });
  });
  expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['idx', 'idx 2', 'Claude', 'Claude 2']);
});

it('ticket 59: a quick chat\'s shell tab reads the chat title, never its folder id', async () => {
  const { store } = setup();
  await act(async () => {
    store.setState((s) => ({ projects: { ...s.projects, p1: makeProject({ id: 'p1', kind: 'sandbox', name: 'Fix the login bug', path: '/sb/chat-kqn55y' }) }, terminals: { p1: [{ id: 'a' }] } }));
  });
  expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Fix the login bug']);
});

it('ticket 61: before its first prompt a quick chat\'s shell tab reads "New chat", not chat-<id>', async () => {
  const { store } = setup();
  await act(async () => {
    store.setState((s) => ({ projects: { ...s.projects, p1: makeProject({ id: 'p1', kind: 'sandbox', name: 'chat-kqn55y', path: '/sb/chat-kqn55y' }) }, terminals: { p1: [{ id: 'a' }] } }));
  });
  expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['New chat']);
});

it('ticket 69: closing a tab closes its PTY (and saved output) on the host; a restored tab opens with restore', async () => {
  const { user, client, store } = setup();
  await act(async () => {
    store.setState({ terminals: { p1: [{ id: 'r1', launch: { type: 'command', file: '/bin/echo', args: ['x'] }, restored: true }] } });
  });
  await waitFor(() => expect(client.calls.find((c) => (c.method as string) === 'terminal.open')?.params).toMatchObject({ terminalId: 'r1', restore: true }));
  await user.click(screen.getByRole('button', { name: /^Close / }));
  await waitFor(() => expect(client.calls.find((c) => (c.method as string) === 'terminal.close')?.params).toEqual({ terminalId: 'r1' }));
  expect(store.getState().terminals.p1).toEqual([]);
});

it('ticket 76: 40 terminals keep a bounded tab strip with the rest under "N more"', () => {
  const { store } = setup();
  act(() => store.setState({ terminals: { p1: Array.from({ length: 40 }, (_, i) => ({ id: `term-${i}` })) } }));
  const tabs = screen.getAllByRole('tab');
  expect(tabs.length).toBeLessThanOrEqual(10);
  expect(tabs.at(-1)).toHaveAttribute('aria-selected', 'true'); // the newest (current) tab stays in the strip
  expect(screen.getByRole('button', { name: /More terminals: \d+ more/ })).toBeInTheDocument();
});

it('IDX-53: closing a tab whose shell runs a command asks first (Cancel keeps it); at the prompt it closes at once', async () => {
  const { user, client, store } = setup();
  await act(async () => { store.setState({ terminals: { p1: [{ id: 'a' }, { id: 'b' }] } }); });
  client.handlers['terminal.foreground' as never] = ((p: { terminalId: string }) => ({ command: p.terminalId === 'b' ? 'npm' : null })) as never;
  await user.click(screen.getByRole('button', { name: 'Close idx 2' }));
  expect(await screen.findByRole('dialog', { name: 'Close idx 2?' })).toHaveTextContent('npm is still running in this terminal');
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(store.getState().terminals.p1?.map((t) => t.id)).toEqual(['a', 'b']);
  await user.click(screen.getByRole('button', { name: 'Close idx 2' }));
  await user.click(await screen.findByRole('button', { name: 'Close terminal' }));
  await waitFor(() => expect(store.getState().terminals.p1?.map((t) => t.id)).toEqual(['a']));
  expect(store.getState().closedTabs.at(-1)).toEqual({ kind: 'terminal', projectId: 'p1' });
  await user.click(screen.getByRole('button', { name: 'Close idx' }));
  await waitFor(() => expect(store.getState().terminals.p1).toEqual([]));
});

function setupWithRegistry() {
  const client = createFakeHost();
  const registry = createLazyRegistry(untypedClient(client));
  const dispose = vi.spyOn(registry, 'dispose');
  const utils = renderWithIdx(
    <TerminalRegistryProvider registry={registry}><TerminalPanel projectId="p1" /></TerminalRegistryProvider>,
    { client, state: { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', name: 'idx', path: '/work/idx' }) } } },
  );
  return { ...utils, dispose };
}

it('IDX-1374: right-click a terminal tab → Close / Close others / Close to the right / Close all (with its key)', async () => {
  const { store } = setup();
  await act(async () => { store.setState({ terminals: { p1: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] } }); });
  fireEvent.contextMenu(screen.getByRole('tab', { name: 'idx 2' }));
  const menu = await screen.findByRole('menu', { name: 'Tab actions' });
  const rows = within(menu).getAllByRole('menuitem');
  expect(rows.map((m) => m.textContent?.startsWith('Close all') ? 'Close all' : m.textContent)).toEqual(['Close', 'Close others', 'Close to the right', 'Close all']);
  expect(rows.at(-1)?.textContent).not.toBe('Close all'); // the row shows its key (⌥⌘W)
});

it('IDX-1374: Close others with nothing running closes at once, through the single close path (dispose once per tab)', async () => {
  const { user, store, client, dispose } = setupWithRegistry();
  await act(async () => { store.setState({ terminals: { p1: [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }] } }); });
  client.handlers['terminal.foreground' as never] = (() => ({ command: null })) as never;
  fireEvent.contextMenu(screen.getByRole('tab', { name: 'idx 2' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Close others' }));
  await waitFor(() => expect(store.getState().terminals.p1?.map((t) => t.id)).toEqual(['b']));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(dispose.mock.calls.map(([id]) => id)).toEqual(['a', 'c', 'd']);
  expect(store.getState().closedTabs.filter((e) => e.kind === 'terminal')).toHaveLength(3);
  // N single closes call the same disposal N times: the last tab's × is the same path.
  await user.click(screen.getByRole('button', { name: 'Close idx' }));
  await waitFor(() => expect(dispose).toHaveBeenCalledTimes(4));
});

it('IDX-1374: Close to the right closes only the tabs after the one right-clicked', async () => {
  const { user, store } = setup();
  await act(async () => { store.setState({ terminals: { p1: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] } }); });
  fireEvent.contextMenu(screen.getByRole('tab', { name: 'idx' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Close to the right' }));
  await waitFor(() => expect(store.getState().terminals.p1?.map((t) => t.id)).toEqual(['a']));
});

it('IDX-1374: Close all with a command running asks once with the count; "Close all" is the default; Cancel keeps every tab', async () => {
  const { user, store, client, dispose } = setupWithRegistry();
  await act(async () => { store.setState({ terminals: { p1: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] } }); });
  client.handlers['terminal.foreground' as never] = ((p: { terminalId: string }) => ({ command: p.terminalId === 'b' ? 'npm' : null })) as never;
  await user.click(screen.getByTestId('terminal-tabs-more'));
  await user.click(await screen.findByRole('menuitem', { name: /Close all/ }));
  const dialog = await screen.findByRole('dialog', { name: 'Close 3 terminals?' });
  expect(dialog).toHaveTextContent('1 is still running a command');
  await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Close all' })).toHaveFocus());
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(store.getState().terminals.p1?.map((t) => t.id)).toEqual(['a', 'b', 'c']);
  expect(dispose).not.toHaveBeenCalled();
  await user.click(screen.getByTestId('terminal-tabs-more'));
  await user.click(await screen.findByRole('menuitem', { name: /Close all/ }));
  await user.click(within(await screen.findByRole('dialog', { name: 'Close 3 terminals?' })).getByRole('button', { name: 'Close all' }));
  await waitFor(() => expect(store.getState().terminals.p1 ?? []).toEqual([]));
  expect(dispose).toHaveBeenCalledTimes(3);
});

it('IDX-1374: the ⋯ control shows only with 2+ tabs; a middle click closes a tab', async () => {
  const { store } = setup();
  await act(async () => { store.setState({ terminals: { p1: [{ id: 'a' }] } }); });
  expect(screen.queryByTestId('terminal-tabs-more')).toBeNull();
  await act(async () => { store.setState({ terminals: { p1: [{ id: 'a' }, { id: 'b' }] } }); });
  expect(screen.getByTestId('terminal-tabs-more')).toBeInTheDocument();
  fireEvent(screen.getByRole('tab', { name: 'idx' }), new MouseEvent('auxclick', { bubbles: true, button: 1 }));
  await waitFor(() => expect(store.getState().terminals.p1?.map((t) => t.id)).toEqual(['b']));
});

it('IDX-1374: ⌥⌘W in a terminal tab closes every terminal of the strip', async () => {
  const { store } = setup();
  await act(async () => { store.setState({ terminals: { p1: [{ id: 'a' }, { id: 'b' }] } }); });
  const { closeAllInFocusedStrip } = await import('../ui/tabClose');
  expect(closeAllInFocusedStrip(screen.getByRole('tab', { name: 'idx' }))).toBe(true);
  await waitFor(() => expect(store.getState().terminals.p1 ?? []).toEqual([]));
});

it('IDX-1207: an empty Terminal panel still starts a Claude chat in a terminal in one click (a session made to start in its terminal)', async () => {
  const client = createFakeHost();
  const registry = createLazyRegistry(untypedClient(client));
  const claude = makeProfile();
  const { user } = renderWithIdx(
    <TerminalRegistryProvider registry={registry}><TerminalPanel projectId="p1" /></TerminalRegistryProvider>,
    { client, state: { activeProjectId: 'p1', profiles: [claude], draft: { model: null, mode: 'ask' as const, profileId: claude.id }, projects: { p1: makeProject({ id: 'p1', name: 'idx', path: '/work/idx' }) } } },
  );
  expect(screen.getByRole('button', { name: 'New terminal' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: PANEL_EMPTY.terminal.claude }));
  await waitFor(() => expect(client.calls.find((c) => (c.method as string) === 'session.create')?.params).toMatchObject({ projectId: 'p1', profileId: claude.id, deferStart: true }));
});

it('ticket 1805: the empty terminal offers two kit buttons side by side, primary then secondary, in the EmptyState actions', () => {
  setup();
  const row = screen.getByTestId('terminal-empty-actions');
  const [a, b] = Array.from(row.querySelectorAll('button'));
  expect(a).toHaveAttribute('data-testid', 'terminal-empty-new');
  expect(a).toHaveAttribute('data-variant', 'primary');
  expect(b).toHaveAttribute('data-testid', 'terminal-empty-claude');
  expect(b).toHaveAttribute('data-variant', 'secondary');
  expect(row.className).not.toMatch(/flex-col/);
});
