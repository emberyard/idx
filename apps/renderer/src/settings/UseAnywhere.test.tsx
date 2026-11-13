import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { preload } from '../host/preload';
import { useToasts } from '../ui';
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
    expect(screen.getByTestId('use-anywhere-status')).toHaveTextContent(USE_ANYWHERE.off);
    expect(screen.queryByTestId('use-anywhere-details')).toBeNull();
    expect(screen.getByRole('switch', { name: USE_ANYWHERE.switch })).toBeDisabled();
    await waitFor(() => expect(client.calls.filter((c) => String(c.method).startsWith('link.') || c.method === 'settings.get')).toEqual([]));
  });

  it('with the lab on but the switch off, reads the relay address and does not open the link', async () => {
    mount('on');
    const client = createFakeHost({
      'settings.get': () => ({ sandboxCleanupDays: 0, useAnywhere: false }),
      'link.relay': () => ({ url: 'wss://relay.example' }),
    });
    const { user } = renderWithIdx(<UseAnywhere />, { client });
    expect(screen.getByRole('switch', { name: USE_ANYWHERE.switch })).not.toBeChecked();
    expect(screen.getByTestId('use-anywhere-status')).toHaveTextContent(USE_ANYWHERE.off);
    await user.click(screen.getByRole('button', { name: USE_ANYWHERE.details }));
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
    await user.click(screen.getByRole('button', { name: USE_ANYWHERE.details }));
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
      'link.relay': () => ({ url: 'wss://relay.example' }),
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
    await user.click(screen.getByRole('button', { name: USE_ANYWHERE.details }));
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
      'link.relay': () => ({ url: 'wss://relay.example' }),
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
    expect(screen.getByTestId('use-anywhere-status')).toHaveTextContent(USE_ANYWHERE.off);
    const after = client.calls.filter((c) => c.method === 'link.status').length;
    await new Promise((r) => setTimeout(r, 30));
    expect(client.calls.filter((c) => c.method === 'link.status').length).toBe(after);
  });

  it('renders every state in dark and light', () => {
    for (const theme of ['dark', 'light']) {
      document.documentElement.setAttribute('data-theme', theme);
      const { unmount } = renderWithIdx(<UseAnywhereStates />);
      const root = screen.getByTestId('use-anywhere-states');
      expect(within(root).getByText(USE_ANYWHERE.off)).toBeInTheDocument();
      expect(within(root).getByText(USE_ANYWHERE.noAddress)).toBeInTheDocument();
      expect(within(root).getByText(USE_ANYWHERE.down)).toBeInTheDocument();
      expect(within(root).getByText(USE_ANYWHERE.waiting)).toBeInTheDocument();
      expect(within(root).getByText(USE_ANYWHERE.paired(1))).toBeInTheDocument();
      expect(within(root).getByText(USE_ANYWHERE.refused)).toBeInTheDocument();
      expect(within(root).queryByRole('note')).toBeNull();
      unmount();
    }
  });

  it('keeps the pairing secret out of the page, toasts, error reports, tooltips, the clipboard and snapshots', async () => {
    mount('on');
    const secret = 'qr-secret-do-not-leak';
    const url = `https://relay.example/pair?s=${secret}&k=1`;
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const desk = { state: 'qr' as const, qr: { url, kind: 'native' as const, expiresAt: Date.now() + 60_000 } };
    const client = createFakeHost({
      'link.relay': () => ({ url: 'wss://relay.example' }),
      'settings.get': () => ({ sandboxCleanupDays: 0, useAnywhere: true }),
      'link.status': () => ({ state: 'connected' as const, macId: 'mac', error: `dial failed ${url}`, desk }),
      'phone.status': () => phone([]),
      'link.pair.show': () => { throw new Error(`show failed ${url}`); },
    });
    const { user, container } = renderWithIdx(<UseAnywhere />, { client });
    await user.click(screen.getByRole('button', { name: USE_ANYWHERE.details }));
    await user.click(await screen.findByTestId('use-anywhere-add'));
    await waitFor(() => expect(useToasts.getState().items.some((t) => t.title === USE_ANYWHERE.add)).toBe(true));
    const titles = [...container.querySelectorAll('[title]')].map((el) => el.getAttribute('title'));
    const dumped = JSON.stringify({
      html: container.innerHTML,
      toasts: useToasts.getState().items.map((t) => ({ title: t.title, description: t.description })),
      reports: vi.mocked(preload().obs.report).mock.calls,
      clipboard: writeText.mock.calls,
      log: [...log.mock.calls, ...err.mock.calls],
      titles,
    });
    expect(dumped).not.toContain(secret);
    expect(writeText).not.toHaveBeenCalled();
    expect(titles).toEqual([]);
    expect(useToasts.getState().items.map((t) => t.description)).toMatchInlineSnapshot(`
      [
        "show failed https://relay.example/pair?s=&k=1",
      ]
    `);
    log.mockRestore();
    err.mockRestore();
    for (const item of useToasts.getState().items) useToasts.getState().dismiss(item.id);
  });
});