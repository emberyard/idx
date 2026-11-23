import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_RELAY } from '@idx/protocol/config-phone-relay';
import { PHONE_REMOTE } from '#config';
import type { PhoneRemoteStatus } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { ToastViewport } from '../ui';
import { SettingsNav } from './SettingsNav';
import { SettingsView } from './SettingsView';
import { showPlainHome } from './PhoneSettings';
import { PHONE_LINK } from '@idx/protocol/config-phone-link';
import { PHONE_FIND } from '@idx/protocol/config-phone-find';

const C = PHONE_REMOTE.copy;
const ui = <><SettingsNav /><SettingsView /><ToastViewport /></>;
const phone = { state: { view: 'settings' as const, settingsSection: 'phone' as const } };
const base = (over: Partial<PhoneRemoteStatus> = {}): PhoneRemoteStatus => ({
  enabled: false, lan: false, port: PHONE_REMOTE.defaultPort, listening: 'off', lanUrls: [],
  tailscale: { installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(PHONE_REMOTE.defaultPort) },
  devices: [], ...over,
});
const on = (over: Partial<PhoneRemoteStatus> = {}) => base({ enabled: true, listening: 'loopback', ...over });
const openAdvanced = async (user: ReturnType<typeof renderWithIdx>['user']) => { await screen.findByTestId('phone-turn-off'); await user.click(document.querySelector('[data-advanced-toggle]') as HTMLElement); };
/** A phone's row ⋯ holds Revoke (danger); it still asks first in a dialog. */
const revokeVia = async (user: ReturnType<typeof renderWithIdx>['user'], name: string) => {
  await user.click(await screen.findByRole('button', { name: `${name}: more` }));
  await user.click(await screen.findByRole('menuitem', { name: C.revoke }));
};

describe('Settings > Phone (ticket 624)', () => {
  it('is listed in Settings and off by default', async () => {
    const client = createFakeHost({ 'phone.status': () => base() });
    renderWithIdx(ui, { ...phone, client });
    expect(screen.getByRole('button', { name: C.section })).toHaveAttribute('aria-current', 'true');
    expect(await screen.findByTestId('phone-pair-off')).toHaveTextContent(C.pairButton);
    expect(screen.queryByRole('switch', { name: C.enable })).toBeNull();
    expect(screen.queryByText(C.notListening)).toBeNull();
    expect(screen.queryByTestId('phone-turn-off')).toBeNull();
    expect(screen.queryByRole('switch', { name: C.lan })).toBeNull();
    expect(screen.getByText(C.noDevices)).toBeInTheDocument();
  });

  it('Pair a phone turns access on', async () => {
    let status = base();
    const client = createFakeHost({
      'phone.status': () => status,
      'phone.configure': (p) => { status = { ...status, enabled: true, listening: 'loopback', ...(p as object) }; return status; },
    });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await user.click(await screen.findByTestId('phone-pair-off'));
    expect(client.calls.find((c) => c.method === 'phone.configure')?.params).toEqual({ enabled: true });
    expect(await screen.findByRole('switch', { name: C.lan })).not.toBeChecked();
    expect(screen.queryByTestId('phone-pair-off')).toBeNull();
    expect(screen.getByTestId('phone-turn-off')).toBeInTheDocument();
  });

  it('turning it on asks the host; home Wi-Fi is a separate, explicit switch', async () => {
    let status = base();
    const client = createFakeHost({
      'phone.status': () => status,
      'phone.configure': (p) => { status = { ...status, ...(p as object), listening: (p as { lan?: boolean }).lan ? 'lan' : 'loopback' } as PhoneRemoteStatus; return status; },
    });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await user.click(await screen.findByTestId('phone-pair-off'));
    expect(client.calls.find((c) => c.method === 'phone.configure')?.params).toEqual({ enabled: true });
    const lan = await screen.findByRole('switch', { name: C.lan });
    expect(lan).not.toBeChecked();
    expect(screen.getByText(new RegExp(C.listeningLoopback(PHONE_REMOTE.defaultPort).replace(/[.()]/g, '\\$&')))).toBeInTheDocument();
    await user.click(lan);
    expect(client.calls.filter((c) => c.method === 'phone.configure').at(-1)?.params).toEqual({ lan: true });
  });

  it('IDX-1335: Run without asking from the phone is on by default (absent = on) and can be turned off and on again', async () => {
    let status = on();
    const client = createFakeHost({
      'phone.status': () => status,
      'phone.configure': (p) => { status = { ...status, ...(p as object) } as PhoneRemoteStatus; return status; },
    });
    const { user } = renderWithIdx(ui, { ...phone, client });
    const sw = await screen.findByRole('switch', { name: C.bypassFromPhone });
    expect(sw).toBeChecked();
    expect(screen.getByText(C.bypassFromPhoneHelp)).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: C.lan })).toBeInTheDocument();
    await user.click(sw);
    expect(client.calls.filter((c) => c.method === 'phone.configure').at(-1)?.params).toEqual({ bypassFromPhone: false });
    expect(await screen.findByRole('switch', { name: C.bypassFromPhone })).not.toBeChecked();
    await user.click(screen.getByRole('switch', { name: C.bypassFromPhone }));
    expect(client.calls.filter((c) => c.method === 'phone.configure').at(-1)?.params).toEqual({ bypassFromPhone: true });
  });

  it('IDX-1347: the plain home Wi-Fi line shows only when every paired phone is sealed (or plain is off), and turns plain off', async () => {
    const dev = (id: string, sealed: boolean) => ({ id, name: `Phone ${id}`, pairedAt: 1, connected: 0, ...(sealed ? { sealed: true } : {}) });
    expect(showPlainHome({ lan: true, devices: [] })).toBe(false);
    expect(showPlainHome({ lan: true, devices: [dev('a', true), dev('b', false)] })).toBe(false);
    expect(showPlainHome({ lan: false, devices: [dev('a', true)] })).toBe(false);
    expect(showPlainHome({ lan: true, plainHome: false, devices: [dev('a', false)] })).toBe(true);
    let status = on({ lan: true, listening: 'lan', plainHome: true, devices: [dev('a', true), dev('b', false)] });
    const client = createFakeHost({
      'phone.status': () => status,
      'phone.configure': (p) => { status = { ...status, ...(p as object) } as PhoneRemoteStatus; return status; },
    });
    const { user, unmount } = renderWithIdx(ui, { ...phone, client });
    await screen.findByRole('switch', { name: C.lan });
    expect(screen.queryByTestId('phone-plain-home')).toBeNull();
    unmount();
    status = { ...status, devices: [dev('a', true), dev('b', true)] };
    const second = renderWithIdx(ui, { ...phone, client });
    const sw = await screen.findByTestId('phone-plain-home');
    expect(sw).toBeChecked();
    expect(screen.getByText(PHONE_LINK.copy.plainOffHelp)).toBeInTheDocument();
    await second.user.click(sw);
    expect(client.calls.filter((c) => c.method === 'phone.configure').at(-1)?.params).toEqual({ plainHome: false });
    void user;
  });

  it('IDX-1347: a pairing that replaced an earlier one shows one dated line on its row', async () => {
    const at = Date.UTC(2026, 10, 23, 4, 5);
    const client = createFakeHost({
      'phone.status': () => on({ lan: true, listening: 'lan', lanUrls: ['http://192.168.1.5:47624'], devices: [
        { id: 'a', name: 'Phone a', pairedAt: 1, connected: 0, sealed: true, replacedAt: at },
        { id: 'b', name: 'Phone b', pairedAt: 1, connected: 0, sealed: true },
      ] }),
    });
    renderWithIdx(ui, { ...phone, client });
    const lines = await screen.findAllByTestId('phone-replaced');
    expect(lines).toHaveLength(1);
    expect(lines[0]!.textContent).toBe(PHONE_LINK.copy.replaced(new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })));
  });

  it('IDX-1347: with plain home Wi-Fi off, the line beside the switch names the phones that cannot connect at home', async () => {
    const client = createFakeHost({
      'phone.status': () => on({ lan: true, listening: 'lan', plainHome: false, lanUrls: ['http://192.168.1.5:47624'], devices: [
        { id: 'a', name: 'Sealed one', pairedAt: 1, connected: 0, sealed: true },
        { id: 'b', name: 'Web phone', pairedAt: 1, connected: 0 },
        { id: 'c', name: 'Old iPhone', pairedAt: 1, connected: 0, pairAgain: true },
      ] }),
    });
    renderWithIdx(ui, { ...phone, client });
    expect((await screen.findByTestId('phone-plain-stops')).textContent).toBe(PHONE_LINK.copy.plainOffStops('Web phone, Old iPhone'));
  });

  it('IDX-1347: an iPhone app not paired with the seal gets one quiet line, Pair again, with the home Wi-Fi QR button', async () => {
    let calls = 0;
    const client = createFakeHost({
      'phone.status': () => on({ lan: true, listening: 'lan', lanUrls: ['http://192.168.1.5:47624'], devices: [
        { id: 'a', name: 'Phone a', pairedAt: 1, connected: 0, pairAgain: true },
        { id: 'b', name: 'Phone b', pairedAt: 1, connected: 0, sealed: true },
        { id: 'c', name: 'Web phone', pairedAt: 1, connected: 0 },
      ] }),
      'phone.startPairing': (p) => { calls += 1; expect(p).toEqual({ via: 'lan' }); return { code: 'ABCD2345', url: 'http://192.168.1.5:47624/pair', expiresAt: Date.now() + 60_000, qr: [[true]] } as never; },
    });
    const { user } = renderWithIdx(ui, { ...phone, client });
    const lines = await screen.findAllByTestId('phone-pair-again');
    expect(lines).toHaveLength(1);
    expect(lines[0]!.textContent).toContain(PHONE_LINK.copy.pairAgain);
    await user.click(within(lines[0]!).getByRole('button'));
    expect(calls).toBe(1);
  });

  it('shows the Tailscale steps and the exact serve command while Tailscale is not set up', async () => {
    const client = createFakeHost({ 'phone.status': () => on() });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await openAdvanced(user);
    expect(await screen.findByText(new RegExp(C.tailscaleMissing))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Get Tailscale' })).toBeInTheDocument();
    expect(screen.getByTestId('phone-serve-command')).toHaveTextContent(`tailscale serve --bg --https=443 http://127.0.0.1:${PHONE_REMOTE.defaultPort}`);
    for (const step of C.tailscaleSteps) expect(screen.getByText(step)).toBeInTheDocument();
    expect(screen.queryByTestId('phone-pair-tailscale')).toBeNull();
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
    // IDX-1344: the code is used up, but another phone can still be paired.
    expect(screen.queryByText(C.pairTitle)).toBeNull();
    expect(screen.getByText(C.pairAnother)).toBeInTheDocument();
    expect(screen.getByTestId('phone-pair-lan')).toBeEnabled();
    expect(screen.queryByTestId('phone-qr')).toBeNull();
  });

  it('IDX-1344: offers Pair another phone while a phone is listed, shows a second code, and Pair a phone again once none are', async () => {
    const listed = on({ lan: true, listening: 'lan', lanUrls: ['http://192.168.1.5:47624'], devices: [{ id: 'd1', name: 'Audit phone', pairedAt: Date.now(), connected: 0 }] });
    const client = createFakeHost({
      'phone.status': () => listed,
      'phone.revoke': () => on(),
      'phone.startPairing': () => ({ code: 'WXYZ6789', url: 'http://192.168.1.5:47624/pair', expiresAt: Date.now() + 600_000, qr: [[true, false], [false, true]] }),
    });
    const { user } = renderWithIdx(ui, { ...phone, client });
    expect(await screen.findByText('Audit phone')).toBeInTheDocument();
    expect(screen.queryByText(C.pairTitle)).toBeNull();
    expect(screen.getByText(C.pairAnother)).toBeInTheDocument();
    await user.click(screen.getByTestId('phone-pair-lan'));
    expect(client.calls.find((c) => c.method === 'phone.startPairing')?.params).toEqual({ via: 'lan' });
    expect(await screen.findByTestId('phone-pair-code')).toHaveTextContent('WXYZ 6789');
    expect(screen.getByTestId('phone-qr')).toBeInTheDocument();
    // The second phone pairs: its code is used up and the QR goes, the row stays for a third.
    act(() => { client.emit('phone.changed', { ...listed, devices: [...listed.devices, { id: 'd2', name: 'Second iPhone', pairedAt: Date.now(), connected: 1 }] }); });
    await waitFor(() => expect(screen.queryByTestId('phone-qr')).toBeNull());
    expect(screen.getByText('Second iPhone')).toBeInTheDocument();
    expect(screen.getByTestId('phone-pair-lan')).toBeInTheDocument();
    await revokeVia(user, 'Audit phone');
    await user.click(within(screen.getByRole('dialog')).getByTestId('phone-revoke-confirm'));
    expect(await screen.findByText(C.pairTitle)).toBeInTheDocument();
    expect(screen.getByTestId('phone-pair-lan')).toBeInTheDocument();
    expect(screen.queryByTestId('phone-pair-tailscale')).toBeNull();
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

  it('IDX-746: a phone too old (or too new) for this Mac gets a plain notice; a fine phone gets none', async () => {
    const dev = { id: 'd1', name: 'Work iPhone', pairedAt: Date.now() - 3_600_000, connected: 0 };
    const old = createFakeHost({ 'phone.status': () => on({ devices: [{ ...dev, appVersion: '0.1.40', compat: 'phone-old' as const }] }) });
    const first = renderWithIdx(ui, { ...phone, client: old });
    expect(await screen.findByTestId('phone-compat')).toHaveTextContent(PHONE_COMPAT.copy.phoneOld.body('0.1.40'));
    expect(screen.getByTestId('phone-compat')).toHaveTextContent(PHONE_COMPAT.copy.phoneOld.title);
    first.unmount();
    const ahead = createFakeHost({ 'phone.status': () => on({ devices: [{ ...dev, compat: 'mac-old' as const }] }) });
    const second = renderWithIdx(ui, { ...phone, client: ahead });
    expect(await screen.findByTestId('phone-compat')).toHaveTextContent(PHONE_COMPAT.copy.macBehind.body);
    second.unmount();
    renderWithIdx(ui, { ...phone, client: createFakeHost({ 'phone.status': () => on({ devices: [{ ...dev, appVersion: '0.1.56' }] }) }) });
    await screen.findByText('Work iPhone');
    expect(screen.queryByTestId('phone-compat')).toBeNull();
  });

  it('Remove asks first, then revokes the phone', async () => {
    const withPhone = on({ devices: [{ id: 'd1', name: 'Work iPhone', pairedAt: Date.now() - 3_600_000, lastSeenAt: Date.now() - 60_000, lastVia: 'tailscale', connected: 0 }] });
    const client = createFakeHost({ 'phone.status': () => withPhone, 'phone.revoke': () => on() });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await revokeVia(user, 'Work iPhone');
    const dialog = screen.getByRole('dialog');
    expect(client.calls.find((c) => c.method === 'phone.revoke')).toBeUndefined();
    expect(within(dialog).getByText(C.revokeConfirm)).toBeInTheDocument();
    await user.click(within(dialog).getByTestId('phone-revoke-confirm'));
    expect(client.calls.find((c) => c.method === 'phone.revoke')?.params).toEqual({ deviceId: 'd1' });
    expect(await screen.findByText(C.noDevices)).toBeInTheDocument();
  });

  it('ticket 624 S2: alerts per phone and per kind, Reset only when changed, and a test alert', async () => {
    const AL = PHONE_REMOTE.push.copy;
    const kinds = { ...PHONE_REMOTE.push.defaults.kinds };
    const device = { id: 'd1', name: 'iPhone', pairedAt: Date.now(), connected: 1, alerts: { subscribed: true, channels: ['webpush' as const], enabled: true, kinds, custom: false } };
    const client = createFakeHost({
      'phone.status': () => on({ devices: [device] }),
      'phone.alerts.set': (p) => {
        const q = p as { kinds?: Record<string, boolean>; reset?: true };
        const next = q.reset ? kinds : { ...kinds, ...(q.kinds ?? {}) };
        return { deviceId: 'd1', publicKey: 'B', subscribed: true, channels: ['webpush'], enabled: true, kinds: next, custom: !q.reset };
      },
      'phone.alerts.test': () => ({ sent: true, status: 201 }),
    });
    const { user } = renderWithIdx(ui, { ...phone, client });
    const finished = await screen.findByRole('switch', { name: `${AL.kindLabel.finished}: iPhone` });
    expect(finished).toBeChecked();
    expect(screen.queryByTestId('phone-alerts-reset')).toBeNull();
    await user.click(finished);
    expect(client.calls.find((c) => c.method === 'phone.alerts.set')?.params).toEqual({ deviceId: 'd1', kinds: { finished: false } });
    await waitFor(() => expect(screen.getByRole('switch', { name: `${AL.kindLabel.finished}: iPhone` })).not.toBeChecked());
    await user.click(await screen.findByTestId('phone-alerts-reset'));
    expect(client.calls.filter((c) => c.method === 'phone.alerts.set').at(-1)?.params).toEqual({ deviceId: 'd1', reset: true });
    await waitFor(() => expect(screen.queryByTestId('phone-alerts-reset')).toBeNull());
    await user.click(screen.getByTestId('phone-alerts-test'));
    expect(client.calls.find((c) => c.method === 'phone.alerts.test')?.params).toEqual({ deviceId: 'd1' });
    expect(await screen.findByText(PHONE_REMOTE.app.alertsTestSent)).toBeInTheDocument();
  });

  it('ticket 624 S2: a phone whose push subscription is gone says how to turn alerts on again', async () => {
    const device = { id: 'd1', name: 'iPhone', pairedAt: Date.now(), connected: 0, alerts: { subscribed: false, channels: [], enabled: true, kinds: { ...PHONE_REMOTE.push.defaults.kinds }, custom: false, problem: 'gone' as const } };
    const client = createFakeHost({ 'phone.status': () => on({ devices: [device] }) });
    renderWithIdx(ui, { ...phone, client });
    expect(await screen.findByText(PHONE_REMOTE.push.copy.gone)).toBeInTheDocument();
    expect(screen.queryByTestId('phone-alerts-test')).toBeNull();
  });

  it('Turn off phone access calls phone.configure {enabled:false}; Pair via home Wi-Fi calls phone.startPairing', async () => {
    const lanOn = on({ lan: true, listening: 'lan', lanUrls: ['http://192.168.1.5:47624'] });
    const client = createFakeHost({
      'phone.status': () => lanOn,
      'phone.configure': () => base(),
      'phone.startPairing': () => ({ code: 'ABCD2345', url: 'http://192.168.1.5:47624/pair', expiresAt: Date.now() + 600_000, qr: [[true]] }),
    });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await user.click(await screen.findByTestId('phone-pair-lan'));
    expect(client.calls.find((c) => c.method === 'phone.startPairing')?.params).toEqual({ via: 'lan' });
    await user.click(screen.getByTestId('phone-turn-off'));
    expect(client.calls.find((c) => c.method === 'phone.configure')?.params).toEqual({ enabled: false });
    expect(await screen.findByTestId('phone-pair-off')).toBeInTheDocument();
  });

  it('New chats: phoneAccessDefault is one Select, same three choices, same settings.set payload', async () => {
    const client = createFakeHost({ 'phone.status': () => base(), 'settings.get': () => ({}) as never, 'settings.set': (p) => p as never });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await screen.findByTestId('phone-pair-off');
    expect(document.querySelectorAll('[data-setting-key="phoneAccessDefault"]')).toHaveLength(1);
    const trigger = await screen.findByRole('button', { name: 'Phone access for new chats: Off' });
    await waitFor(() => expect(trigger).toBeEnabled());
    await user.click(trigger);
    expect((await screen.findAllByRole('menuitemcheckbox')).map((e) => e.textContent)).toEqual([expect.stringMatching(/^Follow Claude Code/), 'On', 'Off']);
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'On' }));
    expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ phoneAccessDefault: 'on' });
  });

  it('relay address is empty and off until one is saved', async () => {
    const R = PHONE_RELAY.copy;
    let status = base();
    const client = createFakeHost({
      'phone.status': () => status,
      'phone.configure': (p) => {
        const patch = p as { enabled?: boolean; relay?: string | null };
        const next = { ...status, ...(patch.enabled !== undefined ? { enabled: patch.enabled, listening: patch.enabled ? 'loopback' as const : 'off' as const } : {}) };
        if (typeof patch.relay === 'string' && patch.relay) { next.relayAddress = patch.relay; next.relayState = 'waiting'; }
        else if (patch.relay === null || patch.relay === '') { delete next.relayAddress; next.relayState = 'off'; }
        status = next;
        return status;
      },
    });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await user.click(await screen.findByTestId('phone-pair-off'));
    const input = await screen.findByTestId('phone-relay-input');
    expect(input).toHaveValue('');
    expect(screen.getByTestId('phone-relay-status')).toHaveTextContent(R.state.off);
    expect(screen.queryByTestId('phone-unpair-all')).toBeNull();
    await user.type(input, 'wss://relay.example');
    await user.click(screen.getByTestId('phone-relay-save'));
    expect(client.calls.filter((c) => c.method === 'phone.configure').at(-1)?.params).toEqual({ relay: 'wss://relay.example' });
    expect(screen.getByTestId('phone-relay-status')).toHaveTextContent(R.state.waiting);
    expect(screen.getByTestId('phone-unpair-all')).toBeInTheDocument();
  });

  it('a relay QR never shows the secret, and unpair all asks first', async () => {
    const R = PHONE_RELAY.copy;
    const psk = 'A'.repeat(43);
    const room = 'ab'.repeat(16);
    const url = `idxr1:ws://127.0.0.1:9/v1/rooms/${room}#ABCD2345.${psk}`;
    let status = on({
      relayAddress: 'ws://127.0.0.1:9', relayState: 'waiting',
      devices: [{ id: 'd1', name: 'Audit phone', pairedAt: Date.now(), connected: 0, lastVia: 'relay' }],
    });
    const client = createFakeHost({
      'phone.status': () => status,
      'phone.startPairing': () => ({ code: 'ABCD2345', url, expiresAt: Date.now() + 600_000, qr: [[true]] }),
      'phone.unpairAll': () => { status = on(); return status; },
    });
    const { user } = renderWithIdx(ui, { ...phone, client });
    expect(await screen.findByText('Audit phone')).toBeInTheDocument();
    expect(screen.queryByText(C.pairTitle)).toBeNull();
    expect(screen.getByText(new RegExp(R.via))).toBeInTheDocument();
    await user.click(screen.getByTestId('phone-pair-relay'));
    expect(client.calls.find((c) => c.method === 'phone.startPairing')?.params).toEqual({ via: 'relay' });
    expect(await screen.findByTestId('phone-pair-code')).toHaveTextContent('ABCD 2345');
    expect(document.body.textContent ?? '').not.toContain(psk);
    expect(document.body.textContent ?? '').not.toContain('idxr1:');
    expect(screen.getByTestId('phone-qr').getAttribute('title')).toBeNull();
    await user.click(screen.getByTestId('phone-unpair-all'));
    expect(client.calls.find((c) => c.method === 'phone.unpairAll')).toBeUndefined();
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(R.unpairConfirm)).toBeInTheDocument();
    await user.click(within(dialog).getByTestId('phone-unpair-all-confirm'));
    expect(client.calls.find((c) => c.method === 'phone.unpairAll')?.params).toEqual({});
    expect(await screen.findByText(C.noDevices)).toBeInTheDocument();
  });

  it('IDX-1356: Turned away lists each ignored phone with a date, and Clear asks the host to forget it', async () => {
    const F = PHONE_FIND.copy;
    const at = Date.UTC(2026, 10, 22, 18, 30);
    let status = on({ lan: true, listening: 'lan', findIgnored: [{ id: 'x1', name: 'Unknown iPhone', at }, { id: 'x2', name: 'Pixel 9', at: at + 60_000 }] });
    const client = createFakeHost({
      'phone.status': () => status,
      'phone.find.clear': (p) => { status = { ...status, findIgnored: (status.findIgnored ?? []).filter((x) => x.id !== p.id) }; return status; },
    });
    const { user } = renderWithIdx(ui, { ...phone, client });
    const section = await screen.findByRole('region', { name: F.ignoredTitle });
    expect(within(section).getByText(F.ignoredHelp)).toBeInTheDocument();
    expect(within(section).getByText('Unknown iPhone')).toBeInTheDocument();
    expect(within(section).getByText('Pixel 9')).toBeInTheDocument();
    expect(within(section).getAllByText(new RegExp(String(new Date(at).getFullYear())))).toHaveLength(2);
    await user.click(within(section).getByRole('button', { name: `${F.clear} Unknown iPhone` }));
    expect(client.calls.filter((c) => c.method === 'phone.find.clear').map((c) => c.params)).toEqual([{ id: 'x1' }]);
    await waitFor(() => expect(screen.queryByText('Unknown iPhone')).toBeNull());
    expect(screen.getByText('Pixel 9')).toBeInTheDocument();
  });

  it('IDX-1356: no Turned away section while no phone is ignored', async () => {
    const client = createFakeHost({ 'phone.status': () => on({ findIgnored: [] }) });
    renderWithIdx(ui, { ...phone, client });
    await screen.findByTestId('phone-turn-off');
    expect(screen.queryByRole('region', { name: PHONE_FIND.copy.ignoredTitle })).toBeNull();
    expect(screen.queryByTestId('phone-find-clear')).toBeNull();
  });
});
