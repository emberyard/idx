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
      expect.stringMatching(/github.*Connected.*user · 12 tools · v1\.2\.0/),
      expect.stringMatching(/figma.*Failed.*spawn figma ENOENT/),
      expect.stringMatching(/linear.*Needs sign-in.*project/),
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

  it('every key on the page is rendered exactly once, in the sections in order', async () => {
    useLabsStore.setState({ snapshot: { features: [{ id: CLI_BRIDGE.labId, name: 'x', what: '', writes: '', since: '0', ships: 'off', limited: { kind: 'projects' }, state: 'on', projects: [], cap: null }] } as never, load: 'ready' });
    const client = createFakeHost({
      'mcp.status': () => ({ sessionId: null, servers: [] }),
      'mcp.state': () => ({ on: true, projectMemory: true, command: 'x', tools: [], later: [], changes: [], groups: [['read', 'mcpReadTools'], ['chatText', 'mcpReadChats'], ['settings', 'mcpWriteSettings'], ['chats', 'mcpControlChats'], ['dangerous', 'mcpDangerous']].map(([id, k]) => ({ id, setting: k, label: k, help: '', on: false, isDefault: true })) } as never),
    } as never);
    renderWithIdx(ui, { client, state: { view: 'settings', settingsSection: 'connections' } });
    // ticket 1327: the per-kind switches are one closed row
    await waitFor(() => expect(document.querySelector('[data-cli-access-toggle]')).not.toBeNull());
    await act(async () => { (document.querySelector('[data-cli-access-toggle]') as HTMLElement).click(); });
    await screen.findByRole('switch', { name: 'Run chats' });
    for (const k of ['mcpReadTools', 'mcpReadChats', 'mcpWriteSettings', 'mcpControlChats', 'projectMemory', 'recallTools', 'workersAtOnce']) {
      expect(document.querySelectorAll(`[data-setting-key="${k}"]`), k).toHaveLength(1);
    }
    // IDX-1334: an agent can never use Act for me, so it is not shown as a switch (ticket 1747: Change settings is shown again).
    for (const k of ['mcpDangerous']) expect(document.querySelectorAll(`[data-setting-key="${k}"]`), k).toHaveLength(0);
    expect(document.querySelector('[data-settings-section="Workers"]')).toHaveTextContent(LEAD.capLabel);
    const titles = [...document.querySelectorAll('[data-settings-section]')].map((e) => (e as HTMLElement).dataset.settingsSection);
    // ticket 1327: the changes log has nothing in it here, so it is not drawn.
    expect(titles.slice(0, 3)).toEqual([MCP.copy.title, 'Jira', CLI_BRIDGE.copy.section]);
    expect(titles).not.toContain(CLI_BRIDGE.copy.changesTitle);
    expect(titles.at(-1)).toBe('Past chats tools');
    afterLabs();
  });
});
const afterLabs = () => useLabsStore.setState({ snapshot: null, load: 'loading' });
