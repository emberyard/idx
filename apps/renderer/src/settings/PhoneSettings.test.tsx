import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PHONE_REMOTE } from '#config';
import type { PhoneRemoteStatus } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { ToastViewport } from '../ui';
import { SettingsNav } from './SettingsNav';
import { SettingsView } from './SettingsView';

const C = PHONE_REMOTE.copy;
const ui = <><SettingsNav /><SettingsView /><ToastViewport /></>;
const phone = { state: { view: 'settings' as const, settingsSection: 'phone' as const } };
const base = (over: Partial<PhoneRemoteStatus> = {}): PhoneRemoteStatus => ({
  enabled: false, lan: false, port: PHONE_REMOTE.defaultPort, listening: 'off', lanUrls: [],
  tailscale: { installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(PHONE_REMOTE.defaultPort) },
  devices: [], ...over,
});
const on = (over: Partial<PhoneRemoteStatus> = {}) => base({ enabled: true, listening: 'loopback', ...over });

describe('Settings > Phone (ticket 624)', () => {
  it('is listed in Settings and off by default', async () => {
    const client = createFakeHost({ 'phone.status': () => base() });
    renderWithIdx(ui, { ...phone, client });
    expect(screen.getByRole('button', { name: C.section })).toHaveAttribute('aria-current', 'true');
    expect(await screen.findByRole('switch', { name: C.enable })).not.toBeChecked();
    expect(screen.queryByRole('switch', { name: C.lan })).toBeNull();
    expect(screen.getByText(C.noDevices)).toBeInTheDocument();
  });

  it('turning it on asks the host; home Wi-Fi is a separate, explicit switch', async () => {
    let status = base();
    const client = createFakeHost({
      'phone.status': () => status,
      'phone.configure': (p) => { status = { ...status, ...(p as object), listening: (p as { lan?: boolean }).lan ? 'lan' : 'loopback' } as PhoneRemoteStatus; return status; },
    });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await user.click(await screen.findByRole('switch', { name: C.enable }));
    expect(client.calls.find((c) => c.method === 'phone.configure')?.params).toEqual({ enabled: true });
    const lan = await screen.findByRole('switch', { name: C.lan });
    expect(lan).not.toBeChecked();
    expect(screen.getByText(new RegExp(C.listeningLoopback(PHONE_REMOTE.defaultPort).replace(/[.()]/g, '\\$&')))).toBeInTheDocument();
    await user.click(lan);
    expect(client.calls.filter((c) => c.method === 'phone.configure').at(-1)?.params).toEqual({ lan: true });
  });

  it('shows the Tailscale steps and the exact serve command while Tailscale is not set up', async () => {
    const client = createFakeHost({ 'phone.status': () => on() });
    renderWithIdx(ui, { ...phone, client });
    expect(await screen.findByText(new RegExp(C.tailscaleMissing))).toBeInTheDocument();
    expect(screen.getByTestId('phone-serve-command')).toHaveTextContent(`tailscale serve --bg --https=443 http://127.0.0.1:${PHONE_REMOTE.defaultPort}`);
    for (const step of C.tailscaleSteps) expect(screen.getByText(step)).toBeInTheDocument();
    expect(screen.getByTestId('phone-pair-tailscale')).toBeDisabled();
    expect(screen.getByTestId('phone-pair-lan')).toBeDisabled();
    expect(screen.getByText(C.pairNeedsAddress)).toBeInTheDocument();
  });

  it('pairs through home Wi-Fi: QR and code, and they go away once the phone has paired', async () => {
    const lanOn = on({ lan: true, listening: 'lan', lanUrls: ['http://192.168.1.5:47624'] });
    const client = createFakeHost({
      'phone.status': () => lanOn,
      'phone.startPairing': () => ({ code: 'ABCD2345', url: 'http://192.168.1.5:47624/pair', expiresAt: Date.now() + 600_000, qr: [[true, false], [false, true]] }),
    });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await user.click(await screen.findByTestId('phone-pair-lan'));
    expect(client.calls.find((c) => c.method === 'phone.startPairing')?.params).toEqual({ via: 'lan' });
    expect(await screen.findByTestId('phone-pair-code')).toHaveTextContent('ABCD 2345');
    expect(screen.getByTestId('phone-qr')).toBeInTheDocument();
    act(() => { client.emit('phone.changed', { ...lanOn, devices: [{ id: 'd1', name: 'iPhone', pairedAt: Date.now(), connected: 1 }] }); });
    await waitFor(() => expect(screen.queryByTestId('phone-pairing')).toBeNull());
    expect(screen.getByText('iPhone')).toBeInTheDocument();
  });

  it('says when pairing is locked by wrong codes, until a new code is shown', async () => {
    const locked = on({ lan: true, listening: 'lan', lanUrls: ['http://192.168.1.5:47624'], pairingLocked: true });
    const client = createFakeHost({
      'phone.status': () => locked,
      'phone.startPairing': () => ({ code: 'ABCD2345', url: 'http://192.168.1.5:47624/pair', expiresAt: Date.now() + 600_000, qr: [[true]] }),
    });
    const { user } = renderWithIdx(ui, { ...phone, client });
    expect(await screen.findByTestId('phone-pair-locked')).toHaveTextContent(C.pairLocked);
    await user.click(screen.getByTestId('phone-pair-lan'));
    await waitFor(() => expect(screen.queryByTestId('phone-pair-locked')).toBeNull());
  });

  it('Remove asks first, then revokes the phone', async () => {
    const withPhone = on({ devices: [{ id: 'd1', name: 'Work iPhone', pairedAt: Date.now() - 3_600_000, lastSeenAt: Date.now() - 60_000, lastVia: 'tailscale', connected: 0 }] });
    const client = createFakeHost({ 'phone.status': () => withPhone, 'phone.revoke': () => on() });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await user.click(await screen.findByTestId('phone-revoke'));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(C.revokeConfirm)).toBeInTheDocument();
    await user.click(within(dialog).getByTestId('phone-revoke-confirm'));
    expect(client.calls.find((c) => c.method === 'phone.revoke')?.params).toEqual({ deviceId: 'd1' });
    expect(await screen.findByText(C.noDevices)).toBeInTheDocument();
  });
});
