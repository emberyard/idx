import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { LabRow } from '@idx/protocol/schemas';
import type { LinkStatusView } from '../host/rpc';
import { useLabsStore } from '../store/labs';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { USE_ANYWHERE, USE_ANYWHERE_LAB, UseAnywhere, UseAnywhereStates } from './UseAnywhere';

const lab = (state: 'on' | 'off'): LabRow => ({
  id: USE_ANYWHERE_LAB, name: 'Use anywhere', what: 'Reach this Mac.', writes: 'An outbound connection.', since: '0.1.82', ships: 'off',
  limited: { kind: 'projects' }, state, projects: [], cap: null,
});

const phone = (devices: Array<{ id: string; name: string; kind?: 'native' | 'browser' | 'guest' }> = []) => ({
  enabled: false, lan: false, port: 1, listening: 'off' as const, lanUrls: [],
  tailscale: { installed: false, running: false, serving: false, serveCommand: '' },
  devices: devices.map((d) => ({ id: d.id, name: d.name, pairedAt: Date.now(), ...(d.kind ? { kind: d.kind } : {}), connected: 0 })),
});

const idle = (state: LinkStatusView['state'], error?: string): LinkStatusView => ({
  state, macId: state === 'connected' ? 'mac' : null, ...(error ? { error } : {}), desk: { state: 'idle' },
});

afterEach(() => {
  useLabsStore.setState({ snapshot: null, load: 'loading' });
  document.documentElement.removeAttribute('data-theme');
});

function mount(state: 'on' | 'off') {
  useLabsStore.setState({ snapshot: { features: [lab(state)] }, load: 'ready' });
}

describe('Use anywhere', () => {
  it('stays off with the Labs switch off and makes no relay call', async () => {
    mount('off');
    const client = createFakeHost();
    renderWithIdx(<UseAnywhere />, { client });
    expect(screen.getByTestId('use-anywhere-labs')).toHaveTextContent(USE_ANYWHERE.labsOff);
    expect(screen.getByRole('switch', { name: USE_ANYWHERE.switch })).toBeDisabled();
    expect(screen.queryByTestId('use-anywhere-status')).toBeNull();
    await waitFor(() => expect(client.calls.filter((c) => String(c.method).startsWith('link.') || c.method === 'settings.get')).toEqual([]));
  });

  it('with the lab on but the switch off, reads the relay address and does not open the link', async () => {
    mount('on');
    const client = createFakeHost({
      'settings.get': () => ({ sandboxCleanupDays: 0, useAnywhere: false }),
      'link.relay': () => ({ url: 'wss://relay.example' }),
    });
    renderWithIdx(<UseAnywhere />, { client });
    expect(screen.getByRole('switch', { name: USE_ANYWHERE.switch })).not.toBeChecked();
    await waitFor(() => expect(screen.getByTestId('use-anywhere-relay')).toHaveValue('wss://relay.example'));
    expect(client.calls.filter((c) => c.method === 'link.status' || c.method === 'phone.status')).toEqual([]);
  });

  it('saves an https address through link.setRelay and shows a refusal', async () => {
    mount('on');
    const client = createFakeHost({
      'settings.get': () => ({ sandboxCleanupDays: 0, useAnywhere: false }),
      'link.relay': () => ({ url: '' }),
      'link.setRelay': (p) => {
        const url = (p as { url: string }).url.trim();
        if (!url.startsWith('https://') && !url.startsWith('wss://')) throw new Error('The relay address must be an https or wss address.');
        return { url: url.replace(/^https:/, 'wss:') };
      },
    });
    const { user } = renderWithIdx(<UseAnywhere />, { client });
    const field = await screen.findByTestId('use-anywhere-relay');
    await user.type(field, 'https://relay.example/v1?token=secret');
    await user.tab();
    await waitFor(() => expect(client.calls.some((c) => c.method === 'link.setRelay' && (c.params as { url: string }).url.includes('https://relay.example'))).toBe(true));
    await waitFor(() => expect(field).toHaveValue('wss://relay.example/v1?token=secret'));
    await user.clear(field);
    await user.type(field, 'http://relay.example');
    await user.tab();
    expect(await screen.findByText('The relay address must be an https or wss address.')).toBeInTheDocument();
  });

  it('says the relay is not reachable, shows an expired code, and removes the last device', async () => {
    mount('on');
    let devices = phone([{ id: 'd1', name: "Rahul's iPhone", kind: 'native' }]);
    const sheet = { id: 'abcdabcdabcdabcd', name: 'Phone', words: ['apple', 'river', 'stone', 'cloud'], deviceStaticPub: 'k', kind: 'native' as const, line: 'Pair', expiresAt: Date.now() + 60_000 };
    let desk: LinkStatusView['desk'] = { state: 'idle' };
    const client = createFakeHost({
      'settings.get': () => ({ sandboxCleanupDays: 0, useAnywhere: true }),
      'settings.set': (p) => ({ sandboxCleanupDays: 0, ...(p as object) }),
      'link.status': () => ({ ...idle('error', 'The relay refused this Mac.'), desk }),
      'phone.status': () => devices,
      'phone.revoke': () => { devices = phone([]); return devices; },
      'link.pair.show': () => ({ url: 'idx://pair', qr: [[true, false], [false, true]], expiresAt: Date.now() - 1000 }),
      'link.pair.cancel': () => idle('error'),
    });
    const { user } = renderWithIdx(<UseAnywhere />, { client });
    await waitFor(() => expect(screen.getByTestId('use-anywhere-status')).toHaveTextContent('The relay refused this Mac.'));
    await user.click(screen.getByTestId('use-anywhere-add'));
    expect(await screen.findByTestId('use-anywhere-expired')).toHaveTextContent(USE_ANYWHERE.expired);
    await user.click(screen.getByRole('button', { name: USE_ANYWHERE.cancel }));
    desk = { state: 'sheet', sheet };
    client.handlers['link.pair.show'] = () => ({ url: 'idx://pair', qr: [[true], [true]], expiresAt: Date.now() + 240_000 });
    await user.click(screen.getByTestId('use-anywhere-add'));
    expect(await screen.findByTestId('use-anywhere-words')).toHaveAccessibleName('Check phrase: apple river stone cloud');
    await user.click(screen.getByRole('button', { name: `Remove Rahul's iPhone` }));
    await user.click(screen.getByTestId('use-anywhere-remove-confirm'));
    expect(await screen.findByTestId('use-anywhere-empty')).toHaveTextContent(USE_ANYWHERE.none);
    expect(client.calls.filter((c) => c.method === 'phone.revoke').map((c) => c.params)).toEqual([{ deviceId: 'd1' }]);
  });

  it('turning the switch off stops link calls', async () => {
    mount('on');
    const client = createFakeHost({
      'settings.get': () => ({ sandboxCleanupDays: 0, useAnywhere: true }),
      'settings.set': (p) => ({ sandboxCleanupDays: 0, useAnywhere: (p as { useAnywhere?: boolean }).useAnywhere === true }),
      'link.status': () => idle('connected'),
      'phone.status': () => phone([]),
    });
    const { user } = renderWithIdx(<UseAnywhere />, { client });
    await waitFor(() => expect(screen.getByTestId('use-anywhere-status')).toHaveTextContent(USE_ANYWHERE.reachable));
    const before = client.calls.filter((c) => c.method === 'link.status').length;
    expect(before).toBeGreaterThan(0);
    await user.click(screen.getByRole('switch', { name: USE_ANYWHERE.switch }));
    await waitFor(() => expect(client.calls.some((c) => c.method === 'settings.set' && (c.params as { useAnywhere?: boolean }).useAnywhere === false)).toBe(true));
    expect(screen.queryByTestId('use-anywhere-status')).toBeNull();
    const after = client.calls.filter((c) => c.method === 'link.status').length;
    await new Promise((r) => setTimeout(r, 30));
    expect(client.calls.filter((c) => c.method === 'link.status').length).toBe(after);
  });

  it('renders every state in dark and light', () => {
    for (const theme of ['dark', 'light']) {
      document.documentElement.setAttribute('data-theme', theme);
      const { unmount } = renderWithIdx(<UseAnywhereStates />);
      const root = screen.getByTestId('use-anywhere-states');
      expect(within(root).getAllByText(USE_ANYWHERE.down).length).toBeGreaterThan(0);
      expect(within(root).getByText(USE_ANYWHERE.expired)).toBeInTheDocument();
      expect(within(root).getByText(/apple river stone cloud/)).toBeInTheDocument();
      expect(within(root).getAllByText(USE_ANYWHERE.none).length).toBeGreaterThan(0);
      expect(within(root).getAllByText(USE_ANYWHERE.relayBlind).length).toBeGreaterThan(0);
      unmount();
    }
  });
});