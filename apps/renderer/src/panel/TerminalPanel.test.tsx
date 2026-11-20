import { act, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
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

it('ticket 598: right-click a terminal tab → Close other terminals asks with the count, then closes the rest', async () => {
  const { user, store, client } = setup();
  await user.click(screen.getByRole('button', { name: 'New terminal' }));
  await act(async () => { store.setState((s) => ({ terminals: { p1: [...(s.terminals.p1 ?? []), { id: 'x2' }, { id: 'x3' }] } })); });
  const first = screen.getAllByRole('tab')[0]!;
  const { fireEvent } = await import('@testing-library/react');
  fireEvent.contextMenu(first);
  await user.click(await screen.findByRole('menuitem', { name: 'Close other terminals' }));
  const { useCloseMany } = await import('../openNow/state');
  await waitFor(() => expect(useCloseMany.getState().ask).toMatchObject({ kind: 'terminals', projectId: 'p1' }));
  expect(useCloseMany.getState().ask?.ids).toHaveLength(2);
  expect(useCloseMany.getState().ask?.ids).not.toContain(first.getAttribute('data-tab-id'));
  expect(client.calls.filter((c) => (c.method as string) === 'terminal.foreground').length).toBe(2);
  useCloseMany.getState().set(null);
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
