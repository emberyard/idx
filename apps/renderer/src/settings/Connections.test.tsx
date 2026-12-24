import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CLI_BRIDGE, MCP, CONNECTIONS } from '#config';
import { LEAD } from '@idx/protocol/config-lead';
import { useLabsStore } from '../store/labs';
import { createFakeHost } from '../test/fakeHost';
import { makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { SettingsNav } from './SettingsNav';
import { SettingsView } from './SettingsView';

const ui = <><SettingsNav /><SettingsView /></>;
const servers = [
  { name: 'github', status: 'connected', scope: 'user', toolCount: 12, serverVersion: '1.2.0' },
  { name: 'figma', status: 'failed', scope: 'plugin', toolCount: 0, error: 'spawn figma ENOENT' },
  { name: 'linear', status: 'needs-auth', scope: 'project', toolCount: 0 },
];

describe('Settings ▸ Connections (audit Later)', () => {
  it('lists the MCP servers of the active session with status, scope, tools and errors; refreshes', async () => {
    const client = createFakeHost({ 'mcp.status': () => ({ sessionId: 's1', servers }) });
    const { user, store } = renderWithIdx(ui, { client, state: {
      view: 'settings', activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) },
    } });
    act(() => store.setState({ settingsSection: 'connections' }));
    expect(screen.getByRole('heading', { name: 'Tools and memory' })).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'Connected tools' });
    const rows = list.querySelectorAll(':scope > li');
    expect([...rows].map((r) => r.textContent)).toEqual([
      expect.stringMatching(/github.*user · 12 tools · v1\.2\.0.*Connected$/),
      expect.stringMatching(/figma.*spawn figma ENOENT.*Failed$/),
      expect.stringMatching(/linear.*project.*Needs sign-in$/),
    ]);
    expect(client.calls.filter((c) => c.method === 'mcp.status').map((c) => c.params)).toEqual([{ sessionId: 's1' }]);
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(client.calls.filter((c) => c.method === 'mcp.status')).toHaveLength(2);
  });
  it('explains when no Claude session runs, and when none is configured', async () => {
    let none = true;
    const client = createFakeHost({ 'mcp.status': () => (none ? { sessionId: null, servers: [] } : { sessionId: 's9', servers: [] }) });
    const { user } = renderWithIdx(ui, { client, state: { view: 'settings', settingsSection: 'connections' } });
    expect(await screen.findByText('No chat is running')).toBeInTheDocument();
    expect(client.calls.find((c) => c.method === 'mcp.status')?.params).toEqual({});
    none = false;
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByText('No connections for this chat yet.')).toBeInTheDocument();
  });

  it('a row switch is mcp.toggle and the row ⋯ holds Reconnect (mcp.reconnect); no Accounts or Phone cross-links', async () => {
    const client = createFakeHost({
      'mcp.status': () => ({ sessionId: 's1', servers }),
      'mcp.toggle': () => ({ sessionId: 's1', servers }),
      'mcp.reconnect': () => ({ sessionId: 's1', servers }),
    } as never);
    const { user, store } = renderWithIdx(ui, { client, state: {
      view: 'settings', activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) },
    } });
    act(() => store.setState({ settingsSection: 'connections' }));
    await screen.findByRole('list', { name: 'Connected tools' });
    await user.click(screen.getByRole('switch', { name: 'Turn off github' }));
    expect(client.calls.filter((c) => c.method === 'mcp.toggle').map((c) => c.params)).toEqual([{ sessionId: 's1', name: 'github', enabled: false }]);
    await user.click(screen.getByRole('button', { name: 'figma: more' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Reconnect' }));
    expect(client.calls.filter((c) => c.method === 'mcp.reconnect').map((c) => c.params)).toEqual([{ sessionId: 's1', name: 'figma' }]);
    const page = within(screen.getByTestId('settings-column'));
    expect(page.queryByRole('button', { name: CONNECTIONS.copy.openAccounts })).toBeNull();
    expect(page.queryByRole('button', { name: CONNECTIONS.copy.openPhone })).toBeNull();
  });

  it('Past chats tools switch writes recallTools, as before', async () => {
    const client = createFakeHost({ 'mcp.status': () => ({ sessionId: null, servers: [] }), 'settings.get': () => ({}) as never, 'settings.set': (p: unknown) => p as never } as never);
    const { user } = renderWithIdx(ui, { client, state: { view: 'settings', settingsSection: 'connections' } });
    const box = await screen.findByTestId('past-chats-tools-switch');
    await waitFor(() => expect(box).toBeEnabled());
    expect(box).toBeChecked();
    await user.click(box);
    expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ recallTools: false });
  });

});
const afterLabs = () => useLabsStore.setState({ snapshot: null, load: 'loading' });
