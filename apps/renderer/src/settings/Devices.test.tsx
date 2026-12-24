import { act, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DEVICES, PHONE_REMOTE, SETTINGS_NAV } from '#config';
import type { PhoneDevice, PhoneRemoteStatus } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { ToastViewport } from '../ui';
import { daysUnseen, deviceLine, waysInUse } from './Devices';
import { useSettingReveal } from './reveal';
import { SettingsView } from './SettingsView';
import { Sidebar } from '../sidebar/Sidebar';

/**
 * Settings ▸ Phone is the one home for devices: the paired devices first (name, kind, connected or last seen, Remove; Rename dimmed with its
 * reason), adding one with the one-time code, how devices reach this Mac, and today's phone settings in one fold below.
 */
const DAY = 86_400_000;
const now = Date.now();
const ui = <><SettingsView /><ToastViewport /></>;
const phone = { state: { view: 'settings' as const, settingsSection: 'phone' as const } };
const status = (over: Partial<PhoneRemoteStatus> = {}): PhoneRemoteStatus => ({
  enabled: true, lan: false, port: PHONE_REMOTE.defaultPort, listening: 'loopback', lanUrls: [], sealedUrls: ['http://192.168.1.5:47626'], sealedPort: 47626,
  tailscale: { installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(PHONE_REMOTE.defaultPort) },
  devices: [], ...over,
});
const dev = (over: Partial<PhoneDevice> & { id: string; name: string }): PhoneDevice => ({ pairedAt: now - 40 * DAY, connected: 0, ...over });

describe('Settings ▸ Phone: devices', () => {
  it('lists each device with its kind, a dot for connected now or when it was last seen, and an amber note on a pairing not seen for long', async () => {
    const client = createFakeHost({ 'phone.status': () => status({ devices: [
      dev({ id: 'a', name: 'iPhone', device: { model: 'iPhone 16' }, connected: 1, lastSeenAt: now, seenThisRun: true }),
      dev({ id: 'b', name: 'Old phone', lastSeenAt: now - 29 * DAY }),
      dev({ id: 'c', name: 'Spare', lastSeenAt: now - 6 * DAY }),
    ] }) });
    renderWithIdx(ui, { ...phone, client });
    const list = await screen.findByTestId('devices-list');
    const rows = within(list).getAllByRole('listitem');
    // Connected first.
    expect(rows[0]).toHaveAttribute('data-connected', 'true');
    expect(within(rows[0]!).getByTestId('device-line')).toHaveTextContent(`${DEVICES.kind.app} · ${DEVICES.connectedNow}`);
    expect(within(rows[0]!).getByTestId('device-dot').className).toContain('bg-ok');
    const old = list.querySelector('[data-device-row="b"]') as HTMLElement;
    expect(within(old).getByTestId('device-line')).toHaveTextContent(`${DEVICES.kind.other} · Last seen 29d ago`);
    expect(within(old).getByTestId('device-stale')).toHaveTextContent(DEVICES.stale(29));
    expect(within(old).getByTestId('device-stale').className).toContain('text-attn-text');
    // Six days is not long enough for the note.
    expect(within(list.querySelector('[data-device-row="c"]') as HTMLElement).queryByTestId('device-stale')).toBeNull();
  });

  it('shows Rename dimmed with its reason (no host call), and Remove asks first, then removes through phone.revoke', async () => {
    let st = status({ devices: [dev({ id: 'b', name: 'Old phone', lastSeenAt: now - DAY })] });
    const client = createFakeHost({
      'phone.status': () => st,
      'phone.revoke': (p) => { st = { ...st, devices: st.devices.filter((d) => d.id !== (p as { deviceId: string }).deviceId) }; return st; },
    });
    const { user } = renderWithIdx(ui, { ...phone, client });
    const rename = await screen.findByTestId('device-rename');
    expect(rename).toHaveAttribute('aria-disabled', 'true');
    expect(rename).toHaveAttribute('data-reason', DEVICES.renameNotYet);
    await user.click(rename);
    expect(client.calls.map((c) => c.method).filter((m) => m !== 'phone.status' && !m.startsWith('settings.') && !m.startsWith('labs.'))).not.toContain('phone.rename');
    await user.click(screen.getByTestId('device-remove'));
    expect(client.calls.some((c) => c.method === 'phone.revoke')).toBe(false);
    await user.click(await screen.findByTestId('phone-revoke-confirm'));
    expect(client.calls.find((c) => c.method === 'phone.revoke')?.params).toEqual({ deviceId: 'b' });
    expect(await screen.findByTestId('devices-none')).toHaveTextContent(DEVICES.none);
  });

  it('adds a device with the steps and the one-time code, and says how devices reach this Mac with the ones on now marked', async () => {
    const client = createFakeHost({
      'phone.status': () => status(),
      'phone.startPairing': () => ({ code: 'ABCD2345', url: 'http://192.168.1.5:47626/pair', expiresAt: now + 600_000, qr: [[true]] }),
    });
    renderWithIdx(ui, { ...phone, client });
    const add = (await screen.findByTestId('devices-steps')).closest('[data-settings-section]') as HTMLElement;
    expect(add).toHaveAttribute('data-settings-section', 'Add a device');
    expect(within(add).getAllByRole('listitem')).toHaveLength(3);
    // No phone has connected yet: the code is shown at once, inside Add a device.
    expect(await within(add).findByTestId('phone-qr')).toBeInTheDocument();
    const how = screen.getByTestId('devices-how');
    expect(how.querySelector('[data-device-how="sealed"]')).toHaveAttribute('data-in-use', 'true');
    expect(how.querySelector('[data-device-how="tailscale"]')).not.toHaveAttribute('data-in-use');
    expect(how.querySelector('[data-device-how="lan"]')).not.toHaveAttribute('data-in-use');
  });

  it('keeps the phone settings in one closed fold below; a search that lands inside it opens it', async () => {
    const client = createFakeHost({ 'phone.status': () => status() });
    renderWithIdx(ui, { ...phone, client });
    const more = await screen.findByRole('button', { name: SETTINGS_NAV.copy.moreSettings });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('phone-turn-off')).toBeNull();
    act(() => { useSettingReveal.getState().showRoute('phone', { section: 'Run without asking' }); });
    expect(await screen.findByTestId('phone-turn-off')).toBeInTheDocument();
    expect(more).toHaveAttribute('aria-expanded', 'true');
    act(() => { useSettingReveal.getState().done(); });
  });
});

describe('the sidebar phone button', () => {
  it('opens Settings ▸ Phone, the one home for devices (no second, smaller pairing list)', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { client: createFakeHost({ 'phone.status': () => status() }) });
    await user.click(await screen.findByTestId('phone-entry-button'));
    expect(store.getState().view).toBe('settings');
    expect(store.getState().settingsSection).toBe('phone');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('device words', () => {
  it('reads plainly: kind, when last seen, how it came in', () => {
    expect(deviceLine(dev({ id: 'x', name: 'n', lastSeenAt: now - 3 * DAY, lastVia: 'tailscale' }), now, () => 'Through Tailscale')).toBe(`${DEVICES.kind.other} · Last seen 3d ago · Through Tailscale`);
    expect(deviceLine(dev({ id: 'x', name: 'n' }), now)).toBe(`${DEVICES.kind.other} · ${DEVICES.never}`);
    expect(daysUnseen(dev({ id: 'x', name: 'n', connected: 1 }), now)).toBeNull();
    expect(daysUnseen(dev({ id: 'x', name: 'n', pairedAt: now - 20 * DAY }), now)).toBe(20);
  });
  it('marks no way in while phone access is off', () => {
    expect([...waysInUse(status({ enabled: false, listening: 'off' }), true)]).toEqual([]);
    expect([...waysInUse(status({ lan: true, listening: 'lan', tailscale: { installed: true, running: true, serving: true, dnsName: 'mac.ts.net', serveCommand: '' } }), true)].sort()).toEqual(['lan', 'sealed', 'tailscale']);
  });
});
