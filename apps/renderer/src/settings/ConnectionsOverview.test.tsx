import { screen } from '@testing-library/react';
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
  it('shows accounts, project servers, phone access, CLI versions and one next step', async () => {
    const client = createFakeHost({
      'connections.overview': () => overview,
      'mcp.status': () => ({ sessionId: null, servers: [] }),
    });
    renderWithIdx(ui, { client, state: { view: 'settings', settingsSection: 'connections' } });
    expect(await screen.findByText(/Work · Claude subscription · Signed in · Max/)).toBeInTheDocument();
    expect(screen.getByText(/github · Saved in the project/)).toBeInTheDocument();
    expect(screen.getByText(/No phone paired/)).toBeInTheDocument();
    expect(screen.getByText(/Claude · 0\.9\.0 · Update Claude/)).toBeInTheDocument();
    expect(screen.getByTestId('connections-next')).toHaveTextContent(CONNECTIONS.copy.stepMissing('Gemini'));
    expect(client.calls.some((c) => c.method === 'account.status' || c.method === 'phone.startPairing' || c.method === 'mcp.toggle')).toBe(false);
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
