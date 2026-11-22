import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CONNECTIONS } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { SettingsNav } from './SettingsNav';
import { SettingsView } from './SettingsView';

const ui = <><SettingsNav /><SettingsView /></>;
const overview = {
  accounts: [{ id: 'a', label: 'Work', cli: 'Claude subscription', signIn: 'Signed in', plan: 'Max', lastCheck: 'Not checked yet' }],
  projects: [{ id: '11111111-1111-4111-8111-111111111111', name: 'Demo', servers: [{ name: 'github', state: 'Saved in the project' }] }],
  phone: { paired: 0, names: [], reachable: false, address: 'No address', line: 'No phone paired. This Mac is not reachable. No address' },
  clis: [
    { id: 'claude', label: 'Claude', version: '0.9.0', hint: 'Update Claude. This page does not update it.' },
    { id: 'gemini', label: 'Gemini', version: 'Not installed', hint: 'Install Gemini. This page does not install it.' },
  ],
  next: 'Install Gemini. This page does not install it.',
};

describe('Settings > Connections overview (ticket 203)', () => {
  it('lists each project\'s saved tool servers as rows and has no Accounts or Phone link', async () => {
    const client = createFakeHost({
      'connections.overview': () => overview,
      'mcp.status': () => ({ sessionId: null, servers: [] }),
    });
    renderWithIdx(ui, { client, state: { view: 'settings', settingsSection: 'connections' } });
    const server = await screen.findByText(/Saved in the project/);
    expect(server.closest('[data-connection-server]')).toHaveTextContent('Demo · github');
    expect(screen.queryByText(/Work · Claude subscription/)).toBeNull();
    expect(screen.queryByText(/This page does not install it/)).toBeNull();
    expect(screen.queryByTestId('connections-next')).toBeNull();
    const page = within(screen.getByTestId('settings-column'));
    expect(page.queryByRole('button', { name: CONNECTIONS.copy.openAccounts })).toBeNull();
    expect(page.queryByRole('button', { name: CONNECTIONS.copy.openPhone })).toBeNull();
    expect(client.calls.some((c) => c.method === 'account.status' || c.method === 'phone.startPairing' || c.method === 'mcp.toggle')).toBe(false);
  });

  it('ticket 1327: projects with nothing saved are one row that names them, not a row each', async () => {
    const bare = ['atlas-api', 'lumen-site', 'harbor-notes'].map((name, i) => ({ id: `2222222${i}-2222-4222-8222-222222222222`, name, servers: [] }));
    const client = createFakeHost({
      'connections.overview': () => ({ ...overview, projects: [...overview.projects, ...bare] }),
      'mcp.status': () => ({ sessionId: null, servers: [] }),
    });
    renderWithIdx(ui, { client, state: { view: 'settings', settingsSection: 'connections' } });
    expect(await screen.findByText(CONNECTIONS.copy.noServersIn(3))).toBeInTheDocument();
    expect(document.querySelectorAll('[data-connection-project]')).toHaveLength(1);
    expect(document.querySelector('[data-connection-none]')).toHaveTextContent('atlas-api, lumen-site, harbor-notes');
    expect(screen.queryByText(CONNECTIONS.copy.noServers)).toBeNull();
  });

  it('says when the read failed and still does not offer a sign-in', async () => {
    const client = createFakeHost({
      'connections.overview': () => { throw new Error('down'); },
      'mcp.status': () => ({ sessionId: null, servers: [] }),
    });
    renderWithIdx(ui, { client, state: { view: 'settings', settingsSection: 'connections' } });
    expect(await screen.findByText(CONNECTIONS.copy.unread)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /sign in/i })).not.toBeInTheDocument();
  });
});
