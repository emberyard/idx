import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { sanitizePrefs, usePrefs } from '../../theme/prefs';
import { AGENT_PRESENCE, LABS, type LabFeature } from '#config';
import { makeProfile } from '../../test/fixtures';
import type { LabRow } from '@idx/protocol/schemas';
import { startLabsFeed, useLabsStore } from '../../store/labs';
import { createFakeHost } from '../../test/fakeHost';
import { renderWithIdx } from '../../test/render';
import { HostSettingsProvider } from '../row';
import { Capabilities, CapabilityCatalogue } from './capabilities';

const fromFeature = (f: LabFeature, state: LabRow['state']): LabRow => ({
  id: f.id, name: f.name, what: f.what, writes: f.writes, since: f.since, ships: f.ships,
  limited: f.limited.kind === 'projects' ? { kind: 'projects' } : { kind: 'cap', unit: f.limited.unit, default: f.limited.default, min: f.limited.min, max: f.limited.max },
  state, projects: [], cap: null, ...(f.retired ? { retired: true } : {}),
});

let stop: (() => void) | undefined;
afterEach(() => { stop?.(); stop = undefined; useLabsStore.setState({ snapshot: null, load: 'loading' }); localStorage.clear(); usePrefs.setState(sanitizePrefs({})); });

function host(settings: Record<string, unknown> = {}) {
  const features = LABS.features.map((f) => fromFeature(f, f.id === 'settings.cli-bridge' && settings.bridgeOff === true ? 'off' : f.ships));
  const client = createFakeHost({
    'settings.get': () => settings as never,
    'settings.set': ((p: Record<string, unknown>) => ({ ...settings, ...p })) as never,
    'labs.get': () => ({ features }),
    'labs.set': ((p: { id: string; state: LabRow['state'] }) => ({ features: features.map((f) => (f.id === p.id ? { ...f, state: p.state } : f)) })) as never,
    'phone.status': () => ({ enabled: false, lan: false, awayAddress: null, tailscale: { installed: false, running: false, serving: false, dnsName: '', serveCommand: '' }, devices: [] }) as never,
  });
  stop = startLabsFeed(client);
  return client;
}

const row = (id: string) => document.querySelector(`[data-capability="${id}"]`) as HTMLElement;

describe('What IDX can do', () => {
  it('a fresh read shows working features on and the exceptions off', async () => {
    const client = host();
    renderWithIdx(<HostSettingsProvider><Capabilities /></HostSettingsProvider>, { client, state: { view: 'settings', settingsSection: 'capabilities' } });
    await waitFor(() => expect(row('agents-talk')).toHaveAttribute('data-capability-state', 'on'));
    expect(row('workers')).toHaveAttribute('data-capability-state', 'always');
    expect(row('past-chats')).toHaveAttribute('data-capability-state', 'on');
    expect(row('copy')).toHaveAttribute('data-capability-state', 'on');
    expect(row('try')).toHaveAttribute('data-capability-state', 'always');
    expect(row('toolbox')).toHaveAttribute('data-capability-state', 'on');
    expect(row('subagents')).toHaveAttribute('data-capability-state', 'always');
    expect(row('lan')).toHaveAttribute('data-capability-state', 'off');
    expect(row('away-address')).toHaveAttribute('data-capability-state', 'off');
    expect(row('run-chats')).toHaveAttribute('data-capability-state', 'off');
    // Ticket 1383: on when nothing is stored.
    for (const id of ['codex', 'smart-titles', 'rules-extra', 'limit-continue', 'shortcut-hints']) expect(row(id), id).toHaveAttribute('data-capability-state', 'on');
    // IDX-1334: "Act for me" and "Change settings" do nothing for an agent, so they are not listed as switches.
    expect(document.querySelector('[data-capability="act"]')).toBeNull();
    expect(document.querySelector('[data-capability="change-settings"]')).toBeNull();
    expect(row('deepseek')).toHaveAttribute('data-capability-state', 'needs');
    expect(row('browser-chat')).toHaveAttribute('data-capability-state', 'off');
  });

  // Ticket 1384: on a Mac with no Codex (the host marks the account unavailable) the row is honest: "Not installed", never a plain On.
  it('an agent row that is on but not installed here says Not installed, with one line; Kimi and Claude-only rows are unchanged', async () => {
    const client = host();
    const profiles = [
      makeProfile({ id: 'personal', label: 'Personal' }),
      makeProfile({ id: 'cx', label: 'Codex', provider: 'codex' as never, kind: 'codex-default' as never, available: false } as never),
      makeProfile({ id: 'kimi', label: 'Kimi', provider: 'kimi' as never, kind: 'kimi-default' as never }),
    ];
    renderWithIdx(<HostSettingsProvider><Capabilities /></HostSettingsProvider>, { client, state: { view: 'settings', settingsSection: 'capabilities', profiles } as never });
    await waitFor(() => expect(row('codex')).toHaveAttribute('data-capability-state', 'missing'));
    expect(row('codex')).toHaveTextContent(AGENT_PRESENCE.notInstalledState);
    expect(row('codex')).toHaveTextContent(AGENT_PRESENCE.notInstalledLine('Codex'));
    expect(row('codex')).not.toHaveTextContent('Codex is in the agent picker');
    expect(row('kimi')).toHaveAttribute('data-capability-state', 'on');
  });

  // Ticket 1387: a Not installed row can never be read as on: its switch is off and dimmed, with How to add beside it.
  it('a Not installed row shows its switch off and disabled, and How to add opens Agents and accounts', async () => {
    const client = host();
    const profiles = [makeProfile({ id: 'personal', label: 'Personal' }), makeProfile({ id: 'cx', label: 'Codex', provider: 'codex' as never, kind: 'codex-default' as never, available: false } as never)];
    const r = renderWithIdx(<HostSettingsProvider><Capabilities /></HostSettingsProvider>, { client, state: { view: 'settings', settingsSection: 'capabilities', profiles } as never });
    await waitFor(() => expect(row('codex')).toHaveAttribute('data-capability-state', 'missing'));
    const sw = row('codex').querySelector('[role="switch"], input[type="checkbox"]') as HTMLInputElement;
    expect(sw).not.toBeChecked();
    expect(sw).toBeDisabled();
    const link = row('codex').querySelector('[data-how-to-add]') as HTMLElement;
    expect(link).toHaveTextContent(AGENT_PRESENCE.howToAdd);
    await r.user.click(link);
    expect(r.store.getState().settingsSection).toBe('profiles');
  });

  it('an agent switched off in Agents and accounts reads Off here, not On', async () => {
    const client = host({ agentsOff: ['kimi'] });
    const profiles = [makeProfile({ id: 'personal', label: 'Personal' }), makeProfile({ id: 'kimi', label: 'Kimi', provider: 'kimi' as never, kind: 'kimi-default' as never, available: false, off: true } as never)];
    renderWithIdx(<HostSettingsProvider><Capabilities /></HostSettingsProvider>, { client, state: { view: 'settings', settingsSection: 'capabilities', profiles } as never });
    await waitFor(() => expect(row('kimi')).toHaveAttribute('data-capability-state', 'off'));
  });

  it('a stored off stays off, and turning a switch off writes that off', async () => {
    const client = host({ recallTools: false, bridgeOff: true });
    const { user } = renderWithIdx(<HostSettingsProvider><Capabilities /></HostSettingsProvider>, { client, state: { view: 'settings', settingsSection: 'capabilities' } });
    await waitFor(() => expect(row('past-chats')).toHaveAttribute('data-capability-state', 'off'));
    await waitFor(() => expect(row('agents-talk')).toHaveAttribute('data-capability-state', 'off'));
    expect(row('workers')).toHaveAttribute('data-capability-state', 'always');
    await user.click(screen.getByRole('switch', { name: 'Toolbox' }));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ mcpReadTools: false }));
  });

  it('ticket 1383: a stored Off of a named-value setting stays off; the switch writes the safe value and the off value', async () => {
    const client = host({ smartTitles: 'off', limitContinueMode: 'ask' });
    const { user } = renderWithIdx(<HostSettingsProvider><Capabilities /></HostSettingsProvider>, { client, state: { view: 'settings', settingsSection: 'capabilities' } });
    await waitFor(() => expect(row('smart-titles')).toHaveAttribute('data-capability-state', 'off'));
    expect(row('limit-continue')).toHaveAttribute('data-capability-state', 'off');
    await user.click(screen.getByRole('switch', { name: 'Smart titles' }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'settings.set').map((c) => c.params)).toContainEqual({ smartTitles: 'local' }));
    await user.click(screen.getByRole('switch', { name: 'Carry on after a usage limit' }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'settings.set').map((c) => c.params)).toContainEqual({ limitContinueMode: 'auto' }));
  });

  it('ticket 1383: Shortcut hints is a window pref: on when fresh, and its switch turns it off here', async () => {
    const client = host();
    const { user } = renderWithIdx(<HostSettingsProvider><Capabilities /></HostSettingsProvider>, { client, state: { view: 'settings', settingsSection: 'capabilities' } });
    await waitFor(() => expect(row('shortcut-hints')).toHaveAttribute('data-capability-state', 'on'));
    await user.click(screen.getByRole('switch', { name: 'Shortcut hints' }));
    await waitFor(() => expect(row('shortcut-hints')).toHaveAttribute('data-capability-state', 'off'));
  });

  it('Show me opens the place the feature is used', async () => {
    const client = host();
    const { user, store } = renderWithIdx(<HostSettingsProvider><Capabilities /></HostSettingsProvider>, { client, state: { view: 'settings', settingsSection: 'capabilities', activeProjectId: null } });
    await screen.findByRole('switch', { name: 'Let agents talk to IDX' });
    await user.click(screen.getByRole('button', { name: 'Show me: Scheduling' }));
    expect(store.getState().view).toBe('activity');
  });

  it('the first-run list reads nothing and still shows the defaults', () => {
    const client = host();
    renderWithIdx(<CapabilityCatalogue />, { client });
    expect(row('agents-talk')).toHaveAttribute('data-capability-state', 'on');
    expect(row('codex')).toHaveAttribute('data-capability-state', 'on'); // ticket 1383: Codex has its switch
    expect(client.calls.map((c) => c.method).filter((m) => m !== 'labs.get')).toEqual([]);
  });
});
