import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { SettingsNav } from './SettingsNav';
import { SettingsView } from './SettingsView';
import { afterEach as afterEachLayout, beforeEach as beforeEachLayout } from 'vitest';
import { setSimplerForTest } from '../store/labs';

// ticket 737: these tests cover the old layout (Labs ▸ Simpler layout Off); the Simpler layout has its own tests.
beforeEachLayout(() => setSimplerForTest(false));
afterEachLayout(() => setSimplerForTest(null));

const ui = <><SettingsNav /><SettingsView /></>;
const servers = [
  { name: 'github', status: 'connected', scope: 'user', toolCount: 12, serverVersion: '1.2.0' },
  { name: 'figma', status: 'failed', scope: 'plugin', toolCount: 0, error: 'spawn figma ENOENT' },
  { name: 'linear', status: 'needs-auth', scope: 'project', toolCount: 0 },
];

describe('Settings ▸ Connections (audit Later)', () => {
  it('lists the MCP servers of the active session with status, scope, tools and errors; refreshes', async () => {
    const client = createFakeHost({ 'mcp.status': () => ({ sessionId: 's1', servers }) });
    const { user } = renderWithIdx(ui, { client, state: {
      view: 'settings', activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) },
    } });
    await user.click(screen.getByRole('button', { name: 'Connections' }));
    expect(screen.getByRole('heading', { name: 'Connections' })).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'MCP servers' });
    const rows = list.querySelectorAll('li');
    expect([...rows].map((r) => r.textContent)).toEqual([
      expect.stringMatching(/github.*user · 12 tools · v1\.2\.0.*Connected/),
      expect.stringMatching(/figma.*spawn figma ENOENT.*Failed/),
      expect.stringMatching(/linear.*project.*Needs sign-in/),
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
    expect(await screen.findByText('No MCP servers are configured for this chat.')).toBeInTheDocument();
  });
});
