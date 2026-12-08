import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_RELAY } from '@idx/protocol/config-phone-relay';
import { DEVICES, PHONE_ENTRY, PHONE_REMOTE } from '#config';
import type { PhoneRemoteStatus } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { ToastViewport } from '../ui';
import { SettingsNav } from './SettingsNav';
import { SettingsView } from './SettingsView';
import { unencryptedHomeOn } from './PhoneSettings';
import { PHONE_LINK } from '@idx/protocol/config-phone-link';
import { PHONE_FIND, findPairingOverride } from '@idx/protocol/config-phone-find';
import { settingEntries } from './settingsIndex';

const C = PHONE_REMOTE.copy;
const UN = PHONE_FIND.copy.unencrypted;
const ui = <><SettingsNav /><SettingsView /><ToastViewport /></>;
const phone = { state: { view: 'settings' as const, settingsSection: 'phone' as const } };
const base = (over: Partial<PhoneRemoteStatus> = {}): PhoneRemoteStatus => ({
  enabled: false, lan: false, port: PHONE_REMOTE.defaultPort, listening: 'off', lanUrls: [],
  tailscale: { installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(PHONE_REMOTE.defaultPort) },
  devices: [], ...over,
});
const on = (over: Partial<PhoneRemoteStatus> = {}) => base({ enabled: true, listening: 'loopback', ...over });
const openAdvanced = async (user: ReturnType<typeof renderWithIdx>['user']) => { await screen.findByTestId('phone-turn-off'); await user.click(document.querySelector('[data-advanced-toggle]') as HTMLElement); };
/** A device's Remove sits in its row; it still asks first in a dialog. */
const revokeVia = async (user: ReturnType<typeof renderWithIdx>['user'], name: string) => {
  await user.click(await screen.findByRole('button', { name: new RegExp(`^${DEVICES.remove} .*${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) }));
};
/** Today's phone settings sit in one fold under the devices: open it (every copy on screen). */
const openMore = async () => {
  for (const b of await screen.findAllByRole('button', { name: DEVICES.more })) if (b.getAttribute('aria-expanded') !== 'true') act(() => { b.click(); });
};

afterEach(() => { findPairingOverride.current = undefined; });

describe('Settings > Phone (ticket 624)', () => {
  it('is listed in Settings and off by default', async () => {
    const client = createFakeHost({ 'phone.status': () => base() });
    renderWithIdx(ui, { ...phone, client });
    await openMore();
    expect(screen.getByRole('button', { name: C.section })).toHaveAttribute('aria-current', 'true');
    expect(await screen.findByTestId('phone-pair-off')).toHaveTextContent(C.pairButton);
    expect(screen.queryByRole('switch', { name: C.enable })).toBeNull();
    expect(screen.queryByText(C.notListening)).toBeNull();
    expect(screen.queryByTestId('phone-turn-off')).toBeNull();
    expect(screen.queryByRole('switch', { name: UN })).toBeNull();
    expect(document.querySelector('[data-advanced-toggle]')).toHaveAttribute('aria-expanded', 'false'); // ticket 1680: always there, closed
    expect(screen.getByText(DEVICES.none)).toBeInTheDocument();
  });

  it('Pair a phone turns access on', async () => {
    let status = base();
    const client = createFakeHost({
      'phone.status': () => status,
      'phone.configure': (p) => { status = { ...status, enabled: true, listening: 'loopback', ...(p as object) }; return status; },
    });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await openMore();
    await user.click(await screen.findByTestId('phone-pair-off'));
    expect(client.calls.find((c) => c.method === 'phone.configure')?.params).toEqual({ enabled: true, find: true });
    expect(await screen.findByTestId('phone-turn-off')).toBeInTheDocument();
    expect(screen.queryByTestId('phone-pair-off')).toBeNull();
    expect(screen.getByTestId('phone-turn-off')).toBeInTheDocument();
  });

  it('ticket 1356: Allow unencrypted home Wi-Fi is ONE switch in Advanced, off until turned on, and writes unencryptedHome', async () => {
    let status = base();
    const client = createFakeHost({
      'phone.status': () => status,
      'phone.configure': (p) => { status = { ...status, enabled: true, ...(p as object), listening: (p as { unencryptedHome?: boolean }).unencryptedHome ? 'lan' : 'loopback' } as PhoneRemoteStatus; return status; },
    });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await openMore();
    await user.click(await screen.findByTestId('phone-pair-off'));
    expect(client.calls.find((c) => c.method === 'phone.configure')?.params).toEqual({ enabled: true, find: true });
    expect(screen.getByText(new RegExp(C.listeningLoopback(PHONE_REMOTE.defaultPort).replace(/[.()]/g, '\\$&')))).toBeInTheDocument();
    // Folded away until Advanced is opened; the old two switches are gone.
    expect(screen.queryByRole('switch', { name: UN })).toBeNull();
    expect(screen.queryByText(C.lan)).toBeNull();
    expect(screen.queryByText(PHONE_LINK.copy.plainOff)).toBeNull();
    await openAdvanced(user);
    const sw = await screen.findByRole('switch', { name: UN });
    expect(sw).not.toBeChecked();
    expect(screen.getByText(PHONE_FIND.copy.unencryptedHelp)).toBeInTheDocument();
    await user.click(sw);
    expect(client.calls.filter((c) => c.method === 'phone.configure').at(-1)?.params).toEqual({ unencryptedHome: true });
    expect(await screen.findByRole('switch', { name: UN })).toBeChecked();
    await user.click(screen.getByRole('switch', { name: UN }));
    expect(client.calls.filter((c) => c.method === 'phone.configure').at(-1)?.params).toEqual({ unencryptedHome: false });
  });

  it('ticket 1356: the switch reads unencryptedHome, else the stored lan and plainHome', async () => {
    expect(unencryptedHomeOn({ lan: true })).toBe(true);
    expect(unencryptedHomeOn({ lan: true, plainHome: true })).toBe(true);
    expect(unencryptedHomeOn({ lan: true, plainHome: false })).toBe(false);
    expect(unencryptedHomeOn({ lan: false })).toBe(false);
    expect(unencryptedHomeOn({ lan: false, unencryptedHome: true })).toBe(true);
    expect(unencryptedHomeOn({ lan: true, unencryptedHome: false })).toBe(false);
    const client = createFakeHost({ 'phone.status': () => on({ lan: true, listening: 'lan', plainHome: true, unencryptedHome: false }) });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await openMore();
    await openAdvanced(user);
    expect(await screen.findByRole('switch', { name: UN })).not.toBeChecked();
  });

  it('ticket 1356: the page order for someone who just wants it to work: devices, adding one, how they connect, then the settings fold with ONE Advanced fold last', async () => {
    findPairingOverride.current = true; // the layout if pairing new phones by finding ever ships
    const dev = { id: 'd1', name: 'Ana', pairedAt: 1, connected: 0, sealed: true };
    const client = createFakeHost({ 'phone.status': () => on({ lan: true, listening: 'lan', lanUrls: ['http://192.168.1.5:47624'], devices: [dev], findIgnored: [{ id: 'x', name: 'Pixel', at: 1 }], findPair: true }) });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await openMore();
    await screen.findByTestId('phone-turn-off');
    const order = [...document.querySelectorAll('[data-settings-section], [data-advanced-toggle]')].map((el) => el.getAttribute('data-settings-section') ?? 'Advanced');
    const at = (name: string) => order.indexOf(name);
    expect(at('Paired phones')).toBe(0);
    expect(at('Add a device')).toBe(1);
    expect(at('How devices reach this Mac')).toBe(2);
    expect(at('Phone access')).toBe(3);
    expect(at('Turned away')).toBe(4); // ticket 1680: Run without asking moved inside Advanced
    // A new phone pairs by finding here, so Add a device says where the code is instead of showing one.
    expect(screen.getByText(DEVICES.findPairs)).toBeInTheDocument();
    expect(order.at(-1)).toBe('Advanced');
    expect(order.filter((n) => n === 'Advanced')).toHaveLength(1);
    // With a phone paired and new phones allowed to pair by finding, the QR ways are in Advanced: the top has no pair button.
    expect(screen.queryByTestId('phone-pair-lan')).toBeNull();
    expect(screen.queryByTestId('phone-relay-input')).toBeNull();
    expect(screen.queryByTestId('phone-away-input')).toBeNull();
    const toggle = document.querySelector('[data-advanced-toggle]') as HTMLElement;
    expect(toggle.textContent).toMatch(/^Advanced · \d+ settings$/);
    await user.click(toggle);
    expect(document.querySelector('[data-advanced-rows] [data-settings-section="Run without asking"]')).not.toBeNull();
    for (const id of ['phone-unencrypted-home', 'phone-away-input', 'phone-relay-input', 'phone-pair-relay', 'phone-pair-lan', 'phone-setup-installed']) {
      expect(document.querySelector(`[data-advanced-rows] [data-testid="${id}"]`), id).not.toBeNull();
    }
    expect(screen.getByText(C.pairAnother)).toBeInTheDocument();
    expect(toggle.textContent).toBe(`Advanced · ${document.querySelectorAll('[data-advanced-rows] [data-settings-group] > *').length} settings`);
  });

  it('ticket 1356 default: a new phone pairs by QR, so the QR stays at the top with a phone paired; Advanced has "Let a new phone pair by finding this Mac" (off), which writes findPair', async () => {
    findPairingOverride.current = true; // the layout if pairing new phones by finding ever ships
    const dev = { id: 'd1', name: 'Ana', pairedAt: 1, connected: 0, sealed: true };
    let findPair = false;
    const st = () => on({ lan: true, listening: 'lan', lanUrls: ['http://192.168.1.5:47624'], devices: [dev], findOn: true, findPair });
    const client = createFakeHost({ 'phone.status': st, 'phone.configure': (p: { findPair?: boolean }) => { if (p.findPair !== undefined) findPair = p.findPair; return st(); } });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await openMore();
    await screen.findByTestId('phone-turn-off');
    expect(screen.getByTestId('phone-pair-lan')).toBeInTheDocument();
    await user.click(document.querySelector('[data-advanced-toggle]') as HTMLElement);
    const sw = screen.getByTestId('phone-find-pair-switch') as HTMLInputElement;
    expect(sw.checked).toBe(false);
    expect(screen.getByText(PHONE_FIND.copy.pairSwitch)).toBeInTheDocument();
    expect(screen.getByText(PHONE_FIND.copy.pairSwitchHelp)).toBeInTheDocument();
    expect(PHONE_FIND.copy.pairSwitchHelp).toBe('Off: a new phone pairs by scanning the QR code. On: a phone on the same Wi-Fi can ask to connect and you click its number here.');
    await user.click(sw);
    expect(client.calls.filter((c) => c.method === 'phone.configure').map((c) => c.params)).toContainEqual({ findPair: true });
  });

  it('IDX-1682: turning phone access on shows the Tailscale QR only when Serve forwards it; Tailscale running without Serve starts the Wi-Fi QR', async () => {
    for (const [serving, want] of [[true, 'tailscale'], [false, 'lan']] as const) {
      let status = on({ enabled: false, listening: 'off' });
      const client = createFakeHost({
        'phone.status': () => status,
        'phone.configure': () => { status = on({ lan: false, listening: 'loopback', lanUrls: ['http://192.168.1.5:47624'], tailscale: { installed: true, running: true, dnsName: 'studio.tail1.ts.net', serving, serveCommand: PHONE_REMOTE.tailscale.serveCommand(47624) } }); return status; },
        'phone.startPairing': () => ({ code: 'ABCD2345', url: 'https://studio.tail1.ts.net/pair', expiresAt: Date.now() + 60_000, qr: [[true]] }) as never,
      });
      const { user, unmount } = renderWithIdx(ui, { ...phone, client });
      await openMore();
      await user.click(await screen.findByTestId('phone-pair-off'));
      await waitFor(() => expect(client.calls.some((c) => c.method === 'phone.startPairing')).toBe(true));
      expect(client.calls.find((c) => c.method === 'phone.startPairing')?.params).toEqual({ via: want });
      unmount();
    }
  });

  it('IDX-1684: Check again reads Tailscale again and the steps follow it (installed, then signed in, then serving)', async () => {
    let ts: PhoneRemoteStatus['tailscale'] = base().tailscale;
    const client = createFakeHost({ 'phone.status': () => on({ tailscale: ts }) });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await openMore();
    await openAdvanced(user);
    expect(await screen.findByTestId('phone-setup-installed')).toHaveAttribute('data-state', 'todo');
    ts = { installed: true, running: false, backendState: 'NeedsLogin', cliPath: '/Applications/Tailscale.app/Contents/MacOS/Tailscale', serveCommand: '' };
    await user.click(screen.getByTestId('phone-setup-check'));
    await waitFor(() => expect(screen.getByTestId('phone-setup-installed')).toHaveAttribute('data-state', 'done'));
    expect(screen.getByTestId('phone-setup-signedIn-command')).toHaveTextContent('/Applications/Tailscale.app/Contents/MacOS/Tailscale login');
    ts = { ...ts, running: true, backendState: 'Running', dnsName: 'studio.tail1.ts.net', selfLogin: 'ada@example.com', httpsCerts: true, serving: false };
    await user.click(screen.getByTestId('phone-setup-check'));
    await waitFor(() => expect(screen.getByTestId('phone-setup-signedIn')).toHaveAttribute('data-state', 'done'));
    expect(screen.getByTestId('phone-serve-command')).toHaveTextContent(`/Applications/Tailscale.app/Contents/MacOS/Tailscale serve --bg --https=443 http://127.0.0.1:${PHONE_REMOTE.defaultPort}`);
    expect(screen.getByTestId('phone-setup-phone')).toHaveTextContent('ada@example.com');
  });

  it('ticket 1362: "Let phones on this Wi-Fi find this Mac" is the one off-switch, in Advanced ▸ Home Wi-Fi, and writes find; Tailscale is named once', async () => {
    const client = createFakeHost({ 'phone.status': () => on({ lan: false, listening: 'loopback', findOn: true }), 'phone.configure': (p: { find?: boolean | null }) => on({ lan: false, listening: 'loopback', findOn: p.find !== false }) });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await openMore();
    await screen.findByTestId('phone-turn-off');
    expect(screen.queryByTestId('phone-find-switch')).toBeNull();
    await user.click(document.querySelector('[data-advanced-toggle]') as HTMLElement);
    const sw = await screen.findByTestId('phone-find-switch');
    expect(sw.closest('[data-settings-section]')?.getAttribute('data-settings-section')).toBe(PHONE_FIND.copy.homeTitle);
    expect(sw).toBeChecked();
    await user.click(sw);
    expect(client.calls.filter((c) => c.method === 'phone.configure').map((c) => c.params)).toEqual([{ find: false }]);
    expect(screen.getAllByText(C.tailscaleTitle)).toHaveLength(1);
    expect(screen.getByText(PHONE_FIND.copy.awayTitle)).toBeInTheDocument();
  });

  it('ticket 1362: the top row is a status ("Phone access is on · encrypted", Turn off), and the QR shows near the top at once while no phone is paired', async () => {
    const st = on({ sealedPort: 47626, sealedUrls: ['http://192.168.1.5:47626'], findOn: true, unencryptedHome: false });
    const client = createFakeHost({
      'phone.status': () => st,
      'phone.startPairing': () => ({ code: 'ABCD2345', url: 'http://192.168.1.5:47626/pair', scan: `http://192.168.1.5:47626/pair?s=${'B'.repeat(43)}&r=${'ab'.repeat(16)}#ABCD2345`, expiresAt: Date.now() + 600_000, qr: [[true, false], [false, true]] }),
    });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await openMore();
    expect(await screen.findByText(C.onEncrypted)).toBeInTheDocument();
    expect(screen.getByTestId('phone-turn-off')).toHaveTextContent(/^Turn off$/);
    const qr = await screen.findByTestId('phone-qr');
    expect(qr.closest('[data-settings-section]')?.getAttribute('data-settings-section')).toBe('Add a device');
    expect(client.calls.filter((c) => c.method === 'phone.startPairing')).toHaveLength(1);
    // Encrypted QR: no "not encrypted" warning and no address to open; the line says where to scan.
    expect(screen.queryByTestId('phone-pair-plain')).toBeNull();
    expect(screen.getByText(PHONE_ENTRY.scan)).toBeInTheDocument();
    // No typed code for an encrypted QR; Hide takes the QR away and brings Show QR code back.
    expect(screen.queryByTestId('phone-pair-code')).toBeNull();
    expect(screen.queryByTestId('phone-cant-scan')).toBeNull();
    await user.click(screen.getByTestId('phone-pair-hide'));
    expect(screen.queryByTestId('phone-qr')).toBeNull();
    expect(screen.getByTestId('phone-pair-lan')).toHaveTextContent(C.pairViaLan);
  });

  it('ticket 1362: with unencrypted home Wi-Fi allowed, the top row says so', async () => {
    const client = createFakeHost({ 'phone.status': () => on({ lan: true, listening: 'lan', lanUrls: ['http://192.168.1.5:47624'], plainHome: true, unencryptedHome: true, devices: [{ id: 'd1', name: 'iPhone', pairedAt: 1, connected: 0, seenThisRun: true }] }) });
    renderWithIdx(ui, { ...phone, client });
    await openMore();
    expect(await screen.findByText(C.onPlain)).toBeInTheDocument();
  });

  it('ticket 1356: while no phone is paired, the first QR button is at the top (Add a device), not in Advanced', async () => {
    const client = createFakeHost({ 'phone.status': () => on({ lan: true, listening: 'lan', lanUrls: ['http://192.168.1.5:47624'] }) });
    renderWithIdx(ui, { ...phone, client });
    await openMore();
    const btn = await screen.findByTestId('phone-pair-lan');
    expect(btn.closest('[data-settings-section]')?.getAttribute('data-settings-section')).toBe('Add a device');
    expect(btn.closest('[data-advanced]')).toBeNull();
  });

  it('IDX-1335: Run without asking from the phone is on by default (absent = on) and can be turned off and on again', async () => {
    let status = on();
    const client = createFakeHost({
      'phone.status': () => status,
      'phone.configure': (p) => { status = { ...status, ...(p as object) } as PhoneRemoteStatus; return status; },
    });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await openMore();
    await openAdvanced(user);
    const sw = await screen.findByRole('switch', { name: C.bypassFromPhone });
    expect(sw).toBeChecked();
    expect(screen.getByText(C.bypassFromPhoneHelp)).toBeInTheDocument();
    await user.click(sw);
    expect(client.calls.filter((c) => c.method === 'phone.configure').at(-1)?.params).toEqual({ bypassFromPhone: false });
    expect(await screen.findByRole('switch', { name: C.bypassFromPhone })).not.toBeChecked();
    await user.click(screen.getByRole('switch', { name: C.bypassFromPhone }));
    expect(client.calls.filter((c) => c.method === 'phone.configure').at(-1)?.params).toEqual({ bypassFromPhone: true });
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
    await openMore();
    const lines = await screen.findAllByTestId('phone-replaced');
    expect(lines).toHaveLength(1);
    expect(lines[0]!.textContent).toBe(PHONE_LINK.copy.replaced(new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })));
  });

  it('IDX-1347: beside the unencrypted switch, one line names the phones that cannot connect at home while it is off', async () => {
    const client = createFakeHost({
      'phone.status': () => on({ lan: true, listening: 'lan', plainHome: false, lanUrls: ['http://192.168.1.5:47624'], devices: [
        { id: 'a', name: 'Sealed one', pairedAt: 1, connected: 0, sealed: true },
        { id: 'b', name: 'Web phone', pairedAt: 1, connected: 0 },
        { id: 'c', name: 'Old iPhone', pairedAt: 1, connected: 0, pairAgain: true },
      ] }),
    });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await openMore();
    await openAdvanced(user);
    expect((await screen.findByTestId('phone-plain-stops')).textContent).toBe(PHONE_LINK.copy.plainOffStops('Web phone, Old iPhone'));
  });

  it('IDX-1365: a refused attempt is named; a pairing that cannot connect, or still waits for the phone, says so; the QR shows while none connected', async () => {
    const client = createFakeHost({
      'phone.status': () => on({ sealedPort: 47626, sealedUrls: ['http://192.168.1.5:47626'], findOn: true, unencryptedHome: false, pairRefusal: { at: Date.now(), reason: 'expired' }, devices: [
        { id: 'a', name: 'Copied iPhone', pairedAt: 1, connected: 0, cannotConnect: 'plainOff' },
        { id: 'b', name: 'New iPhone', pairedAt: Date.now(), connected: 0, pending: true },
      ] }),
      'phone.startPairing': () => ({ code: 'ABCD2345', url: 'http://192.168.1.5:47626/pair', scan: `http://192.168.1.5:47626/pair?s=${'B'.repeat(43)}&r=${'ab'.repeat(16)}#ABCD2345`, expiresAt: Date.now() + 60_000, qr: [[true]] }) as never,
    });
    renderWithIdx(ui, { ...phone, client });
    await openMore();
    expect(await screen.findByText(PHONE_ENTRY.refused('expired'))).toBeInTheDocument();
    expect(await screen.findByTestId('phone-cannot-connect')).toHaveTextContent(PHONE_ENTRY.cannotConnect);
    expect(screen.getByTestId('phone-pending')).toHaveTextContent(PHONE_ENTRY.pending);
    await waitFor(() => expect(client.calls.some((c) => c.method === 'phone.startPairing')).toBe(true));
  });

  it('ticket 1369: the QR on screen is replaced when the Mac ends its code (sent unencrypted)', async () => {
    let n = 0;
    const st = on({ sealedPort: 47626, sealedUrls: ['http://192.168.1.5:47626'], findOn: true, unencryptedHome: false });
    const client = createFakeHost({
      'phone.status': () => st,
      'phone.startPairing': () => { n += 1; return { code: `ABCD234${n}`, url: 'http://192.168.1.5:47625/pair', scan: `http://192.168.1.5:47625/pair?s=${'B'.repeat(43)}&r=${'ab'.repeat(16)}#ABCD234${n}`, expiresAt: Date.now() + 60_000, qr: [[true]] } as never; },
    });
    renderWithIdx(ui, { ...phone, client });
    await openMore();
    await waitFor(() => expect(n).toBe(1));
    act(() => { client.emit('phone.changed', { ...st, pairCodeEndedAt: Date.now(), pairRefusal: { at: Date.now(), reason: 'appOld', count: 1 } }); });
    await waitFor(() => expect(n).toBe(2));
    expect(await screen.findByText(PHONE_ENTRY.refused('appOld', 1))).toBeInTheDocument();
  });

  it('IDX-1347: an iPhone app not paired with the seal gets one quiet line, Pair again, with the home Wi-Fi QR button', async () => {
    let calls = 0;
    const client = createFakeHost({
      'phone.status': () => on({ lan: true, listening: 'lan', lanUrls: ['http://192.168.1.5:47624'], devices: [
        { id: 'a', name: 'Phone a', pairedAt: 1, connected: 0, pairAgain: true },
        { id: 'b', name: 'Phone b', pairedAt: 1, connected: 0, sealed: true, seenThisRun: true },
        { id: 'c', name: 'Web phone', pairedAt: 1, connected: 0 },
      ] }),
      'phone.startPairing': (p) => { calls += 1; expect(p).toEqual({ via: 'lan' }); return { code: 'ABCD2345', url: 'http://192.168.1.5:47624/pair', expiresAt: Date.now() + 60_000, qr: [[true]] } as never; },
    });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await openMore();
    const lines = await screen.findAllByTestId('phone-pair-again');
    expect(lines).toHaveLength(1);
    expect(lines[0]!.textContent).toContain(PHONE_LINK.copy.pairAgain);
    await user.click(within(lines[0]!).getByRole('button'));
    expect(calls).toBe(1);
  });

  it('shows the Tailscale steps and the exact serve command while Tailscale is not set up', async () => {
    const client = createFakeHost({ 'phone.status': () => on() });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await openMore();
    await openAdvanced(user);
    expect(await screen.findByText(new RegExp(C.tailscaleMissing))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Get Tailscale' })).toBeInTheDocument();
    expect(screen.getByTestId('phone-setup-installed')).toHaveAttribute('data-state', 'todo');
    expect(screen.getByTestId('phone-setup-signedIn')).toHaveAttribute('data-state', 'waiting');
    expect(screen.queryByTestId('phone-pair-tailscale')).toBeNull();
    expect(screen.getByTestId('phone-pair-lan')).toBeDisabled();
    expect(screen.getByText(C.pairNeedsAddress)).toBeInTheDocument();
  });

  it('pairs through home Wi-Fi: the QR shows when the page opens (no phone yet), the typed code only behind Can\'t scan?, and they go away once the phone has paired', async () => {
    const lanOn = on({ lan: true, listening: 'lan', lanUrls: ['http://192.168.1.5:47624'] });
    const client = createFakeHost({
      'phone.status': () => lanOn,
      'phone.startPairing': () => ({ code: 'ABCD2345', url: 'http://192.168.1.5:47624/pair', expiresAt: Date.now() + 600_000, qr: [[true, false], [false, true]] }),
    });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await openMore();
    expect(await screen.findByTestId('phone-qr')).toBeInTheDocument();
    expect(client.calls.find((c) => c.method === 'phone.startPairing')?.params).toEqual({ via: 'lan' });
    // ticket 1362: while the QR is shown the button hides it; no typed code until asked.
    expect(screen.getByTestId('phone-pair-hide')).toHaveTextContent(C.pairHide);
    expect(screen.queryByTestId('phone-pair-lan')).toBeNull();
    expect(screen.queryByTestId('phone-pair-code')).toBeNull();
    await user.click(screen.getByTestId('phone-cant-scan'));
    expect(await screen.findByTestId('phone-pair-code')).toHaveTextContent('ABCD 2345');
    act(() => { client.emit('phone.changed', { ...lanOn, devices: [{ id: 'd1', name: 'iPhone', pairedAt: Date.now(), connected: 1, seenThisRun: true }] }); });
    await waitFor(() => expect(screen.queryByTestId('phone-pairing')).toBeNull());
    expect(screen.getByText('iPhone (older pairing)')).toBeInTheDocument();
    // IDX-1344: the code is used up, but another phone can still be paired (ticket 1356: from Advanced).
    expect(screen.queryByText(C.pairTitle)).toBeNull();
    await openAdvanced(user);
    expect(screen.getByText(C.pairAnother)).toBeInTheDocument();
    expect(screen.getByTestId('phone-pair-lan')).toBeEnabled();
    expect(screen.queryByTestId('phone-qr')).toBeNull();
  });

  it('IDX-1344: offers Pair another phone while a phone is listed, shows a second code, and Pair a phone again once none are', async () => {
    const listed = on({ lan: true, listening: 'lan', lanUrls: ['http://192.168.1.5:47624'], devices: [{ id: 'd1', name: 'Audit phone', pairedAt: Date.now(), connected: 0, seenThisRun: true }] });
    const client = createFakeHost({
      'phone.status': () => listed,
      'phone.revoke': () => on(),
      'phone.startPairing': () => ({ code: 'WXYZ6789', url: 'http://192.168.1.5:47624/pair', expiresAt: Date.now() + 600_000, qr: [[true, false], [false, true]] }),
    });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await openMore();
    expect(await screen.findByText('Audit phone')).toBeInTheDocument();
    expect(screen.queryByText(C.pairTitle)).toBeNull();
    await openAdvanced(user);
    expect(screen.getByText(C.pairAnother)).toBeInTheDocument();
    await user.click(screen.getByTestId('phone-pair-lan'));
    expect(client.calls.find((c) => c.method === 'phone.startPairing')?.params).toEqual({ via: 'lan' });
    await user.click(await screen.findByTestId('phone-cant-scan'));
    expect(await screen.findByTestId('phone-pair-code')).toHaveTextContent('WXYZ 6789');
    expect(screen.getByTestId('phone-qr')).toBeInTheDocument();
    // The second phone pairs: its code is used up and the QR goes, the row stays for a third.
    act(() => { client.emit('phone.changed', { ...listed, devices: [...listed.devices, { id: 'd2', name: 'Second iPhone', pairedAt: Date.now(), connected: 1, seenThisRun: true }] }); });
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
    const locked = on({ lan: true, listening: 'lan', lanUrls: ['http://192.168.1.5:47624'], pairingLocked: true, devices: [{ id: 'd1', name: 'iPhone', pairedAt: 1, connected: 0, seenThisRun: true }] });
    const client = createFakeHost({
      'phone.status': () => locked,
      'phone.startPairing': () => ({ code: 'ABCD2345', url: 'http://192.168.1.5:47624/pair', expiresAt: Date.now() + 600_000, qr: [[true]] }),
    });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await openMore();
    expect(await screen.findByTestId('phone-pair-locked')).toHaveTextContent(C.pairLocked);
    await user.click(screen.getByTestId('phone-pair-lan'));
    await waitFor(() => expect(screen.queryByTestId('phone-pair-locked')).toBeNull());
  });

  it('IDX-746: a phone too old (or too new) for this Mac gets a plain notice; a fine phone gets none', async () => {
    const dev = { id: 'd1', name: 'Work iPhone', pairedAt: Date.now() - 3_600_000, connected: 0 };
    const old = createFakeHost({ 'phone.status': () => on({ devices: [{ ...dev, appVersion: '0.1.40', compat: 'phone-old' as const }] }) });
    const first = renderWithIdx(ui, { ...phone, client: old });
    await openMore();
    expect(await screen.findByTestId('phone-compat')).toHaveTextContent(PHONE_COMPAT.copy.phoneOld.body('0.1.40'));
    expect(screen.getByTestId('phone-compat')).toHaveTextContent(PHONE_COMPAT.copy.phoneOld.title);
    first.unmount();
    const ahead = createFakeHost({ 'phone.status': () => on({ devices: [{ ...dev, compat: 'mac-old' as const }] }) });
    const second = renderWithIdx(ui, { ...phone, client: ahead });
    await openMore();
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
    await openMore();
    await revokeVia(user, 'Work iPhone');
    const dialog = screen.getByRole('dialog');
    expect(client.calls.find((c) => c.method === 'phone.revoke')).toBeUndefined();
    expect(within(dialog).getByText(C.revokeConfirm)).toBeInTheDocument();
    await user.click(within(dialog).getByTestId('phone-revoke-confirm'));
    expect(client.calls.find((c) => c.method === 'phone.revoke')?.params).toEqual({ deviceId: 'd1' });
    expect(await screen.findByText(DEVICES.none)).toBeInTheDocument();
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
    await openMore();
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
    await openMore();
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
    await openMore();
    await user.click(screen.getByTestId('phone-turn-off'));
    expect(client.calls.find((c) => c.method === 'phone.configure')?.params).toEqual({ enabled: false });
    expect(await screen.findByTestId('phone-pair-off')).toBeInTheDocument();
  });

  it('New chats: phoneAccessDefault is one Select, same three choices, same settings.set payload', async () => {
    const client = createFakeHost({ 'phone.status': () => base(), 'settings.get': () => ({}) as never, 'settings.set': (p) => p as never });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await openMore();
    await screen.findByTestId('phone-pair-off');
    await user.click(document.querySelector('[data-advanced-toggle]') as HTMLElement);
    expect(document.querySelectorAll('[data-setting-key="phoneAccessDefault"]')).toHaveLength(1);
    const trigger = await screen.findByRole('button', { name: 'Claude Remote Control for new chats: Off' });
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
    await openMore();
    await user.click(await screen.findByTestId('phone-pair-off'));
    await openAdvanced(user);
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
    await openMore();
    expect(await screen.findByText('Audit phone')).toBeInTheDocument();
    expect(screen.queryByText(C.pairTitle)).toBeNull();
    expect(screen.getByText(new RegExp(R.via))).toBeInTheDocument();
    await openAdvanced(user);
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
    expect(await screen.findByText(DEVICES.none)).toBeInTheDocument();
  });

  it('IDX-1356: Turned away lists each ignored phone with a date, and Clear asks the host to forget it', async () => {
    findPairingOverride.current = true; // the layout if pairing new phones by finding ever ships
    const F = PHONE_FIND.copy;
    const at = Date.UTC(2026, 10, 22, 18, 30);
    let status = on({ lan: true, listening: 'lan', findIgnored: [{ id: 'x1', name: 'Unknown iPhone', at }, { id: 'x2', name: 'Pixel 9', at: at + 60_000 }] });
    const client = createFakeHost({
      'phone.status': () => status,
      'phone.find.clear': (p) => { status = { ...status, findIgnored: (status.findIgnored ?? []).filter((x) => x.id !== p.id) }; return status; },
    });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await openMore();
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

  it('R5-8: stored phone names are shown plain in Paired phones and Turned away (no direction or zero-width characters, no quote marks)', async () => {
    findPairingOverride.current = true; // the layout if pairing new phones by finding ever ships
    const F = PHONE_FIND.copy;
    const client = createFakeHost({ 'phone.status': () => on({ lan: true, listening: 'lan', devices: [{ id: 'd1', name: 'Ana\u202E enohp', pairedAt: Date.now(), connected: 0 }], findIgnored: [{ id: 'x1', name: 'Pix\u200Bel\u201D Click \u201C', at: 1 }] }) });
    renderWithIdx(ui, { ...phone, client });
    await openMore();
    const section = await screen.findByRole('region', { name: F.ignoredTitle });
    expect(within(section).getByText('Pixel Click')).toBeInTheDocument();
    expect(screen.getByText('Ana enohp')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/[\u202E\u200B\u201C\u201D]/);
  });

  it('round 6 (shipped build): no "Let a new phone pair by finding" row, no Turned away list, the QR at the top with a phone paired, and neither in Settings search', async () => {
    const dev = { id: 'd1', name: 'Ana', pairedAt: 1, connected: 0, sealed: true };
    const client = createFakeHost({ 'phone.status': () => on({ lan: true, listening: 'lan', lanUrls: ['http://192.168.1.5:47624'], devices: [dev], findOn: true, findPair: true, findIgnored: [{ id: 'x', name: 'Pixel', at: 1 }] }) });
    renderWithIdx(ui, { ...phone, client });
    await openMore();
    await screen.findByTestId('phone-turn-off');
    expect(screen.getByTestId('phone-pair-lan')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: PHONE_FIND.copy.ignoredTitle })).toBeNull();
    await act(async () => { (document.querySelector('[data-advanced-toggle]') as HTMLElement).click(); });
    expect(screen.queryByTestId('phone-find-pair-switch')).toBeNull();
    expect(screen.queryByText(PHONE_FIND.copy.pairSwitch)).toBeNull();
    const ids = settingEntries().map((e) => e.id);
    expect(ids).not.toContain('section:phone-turned-away');
    expect(settingEntries().some((e) => e.title === PHONE_FIND.copy.pairSwitch)).toBe(false);
  });

  it('IDX-1356: no Turned away section while no phone is ignored', async () => {
    const client = createFakeHost({ 'phone.status': () => on({ findIgnored: [] }) });
    renderWithIdx(ui, { ...phone, client });
    await openMore();
    await screen.findByTestId('phone-turn-off');
    expect(screen.queryByRole('region', { name: PHONE_FIND.copy.ignoredTitle })).toBeNull();
    expect(screen.queryByTestId('phone-find-clear')).toBeNull();
  });
});

describe('ticket 1364: phone access that listens, and hints that name what is on screen', () => {
  /** The owner's Nightly on 23 Nov: on, finding on, plain home Wi-Fi off, no Tailscale, its stored port taken by the regular app. */
  const owners = () => on({ port: 47640, wantedPort: 47624, sealedPort: 47642, sealedUrls: ['http://192.168.1.5:47642'], findOn: true, plainHome: false, unencryptedHome: false });

  it('the port taken by another app: listening on this Wi-Fi with the port in use, and Show QR code is enabled and pairs', async () => {
    const client = createFakeHost({
      'phone.status': () => owners(),
      'phone.startPairing': () => ({ code: 'ABCD2345', url: 'http://192.168.1.5:47642/pair', expiresAt: Date.now() + 600_000, qr: [[true, false], [false, true]] }),
    });
    renderWithIdx(ui, { ...phone, client });
    await openMore();
    // ticket 1362: no phone yet, so the QR shows when the page opens; the button then hides it.
    expect(await screen.findByTestId('phone-qr')).toBeInTheDocument();
    expect(screen.getByTestId('phone-pair-hide')).toBeEnabled();
    const top = screen.getByTestId('phone-settings').textContent ?? '';
    expect(top).toContain(C.listeningWifi(47642));
    expect(top).toContain(C.portMoved(47624, 47640));
    expect(top).not.toContain('in use by another app.');
    expect(client.calls.find((c) => c.method === 'phone.startPairing')?.params).toEqual({ via: 'lan' });
    // An encrypted-listener QR has no typed code at all (its secret is only in the QR).
    expect(screen.queryByTestId('phone-cant-scan')).toBeNull();
  });

  it('no free port at all: the line says so and what to do, and the QR button explains with that same line', async () => {
    const client = createFakeHost({ 'phone.status': () => on({ listening: 'off', error: C.portBusy(47624), findOn: true }) });
    renderWithIdx(ui, { ...phone, client });
    await openMore();
    await screen.findByTestId('phone-turn-off');
    expect(screen.getAllByText(C.portBusy(47624)).length).toBeGreaterThan(0);
    expect(screen.getByTestId('phone-pair-lan')).toBeDisabled();
  });

  // Every state the pair row can be in. In each one, a hint never points by position ("above"/"below"), and every control it names in
  // quotes, or "under Advanced", is rendered in that same state.
  const states: [string, PhoneRemoteStatus][] = [
    ['off', base()],
    ['on, nothing to open', on({ findOn: true })],
    ['on, finding off', on({ findOn: false })],
    ['the owner\'s Nightly', owners()],
    ['home Wi-Fi allowed', on({ lan: true, listening: 'lan', lanUrls: ['http://192.168.1.5:47624'], findOn: true })],
    ['port busy', on({ listening: 'off', error: C.portBusy(47624), findOn: true })],
    ['Tailscale needs serve', on({ tailscale: { installed: true, running: true, dnsName: 'studio.tail1.ts.net', serving: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(47624) } })],
  ];
  it.each(states)('hints name a rendered control: %s', async (_n, st) => {
    const client = createFakeHost({ 'phone.status': () => st });
    const { user } = renderWithIdx(ui, { ...phone, client });
    await openMore();
    await screen.findByTestId(st.enabled ? 'phone-turn-off' : 'phone-pair-off');
    const toggle = document.querySelector('[data-advanced-toggle]') as HTMLElement | null;
    const check = () => {
      const text = screen.getByTestId('phone-settings').textContent ?? '';
      expect(text).not.toMatch(/\b(above|below)\b/i);
      for (const m of text.matchAll(/“([^”]+)”( under Advanced)?/g)) {
        const name = m[1]!;
        const named = screen.queryAllByRole('switch', { name }).length + screen.queryAllByRole('button', { name }).length + screen.queryAllByText(name, { exact: true }).length;
        // A control named "under Advanced" is in the fold: the fold must be on screen (its contents are checked once it is opened).
        if (m[2] && document.querySelector('[data-advanced-toggle]')?.getAttribute('aria-expanded') !== 'true') expect(document.querySelector('[data-advanced-toggle]')).not.toBeNull();
        else expect(named, `“${name}” is named but not on screen`).toBeGreaterThan(0);
        // Review D-12: "under Advanced" is true only when the named control really sits in the Advanced fold (opened, it is there).
        if (m[2] && document.querySelector('[data-advanced-toggle]')?.getAttribute('aria-expanded') === 'true') {
          const fold = document.querySelector('[data-advanced-rows]') as HTMLElement;
          const inFold = within(fold).queryAllByRole('switch', { name }).length + within(fold).queryAllByRole('button', { name }).length + within(fold).queryAllByText(name, { exact: true }).length;
          expect(inFold, `“${name}” is said to be under Advanced but is not in the fold`).toBeGreaterThan(0);
        }
      }
      if (/under Advanced/.test(text)) expect(document.querySelector('[data-advanced-toggle]'), 'Advanced is named but not on screen').not.toBeNull();
      // Any other place word names a reachable place: "Settings ▸ Phone" is this page itself; "in Phone settings" belongs to the sheet only.
      expect(text).not.toMatch(/in Phone settings/);
      if (/\(Copy command\)/.test(text)) expect(screen.getByRole('button', { name: C.copyCommand })).toBeInTheDocument();
    };
    check();
    if (toggle) { await user.click(toggle); check(); }
  });
});

describe('review D-4: a code shown on Settings › Phone lives only while it is on screen', () => {
  const on2 = () => on({ listening: 'loopback', sealedPort: 47626, sealedUrls: ['http://192.168.1.5:47626'], findOn: true });
  const pairingCode = () => ({ code: 'ABCD2345', url: 'http://192.168.1.5:47626/pair', scan: `http://192.168.1.5:47626/pair?s=${'B'.repeat(43)}&r=${'ab'.repeat(16)}#ABCD2345`, expiresAt: Date.now() + 600_000, qr: [[true]] });
  const count = (client: ReturnType<typeof createFakeHost>, m: string) => client.calls.filter((c) => c.method === m).length;
  const setVisible = (v: boolean) => {
    Object.defineProperty(document, 'visibilityState', { value: v ? 'visible' : 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  };

  it('Hide cancels it on the Mac; leaving the page cancels it', async () => {
    const client = createFakeHost({ 'phone.status': () => on2(), 'phone.startPairing': () => pairingCode() });
    const { user, unmount } = renderWithIdx(ui, { ...phone, client });
    await openMore();
    await screen.findByTestId('phone-qr');
    await user.click(screen.getByTestId('phone-pair-hide'));
    await waitFor(() => expect(count(client, 'phone.cancelPairing')).toBe(1));
    await user.click(screen.getByTestId('phone-pair-lan'));
    await screen.findByTestId('phone-qr');
    unmount();
    expect(count(client, 'phone.cancelPairing')).toBe(2);
  });

  it('the window hidden cancels it; back on screen a new one is made', async () => {
    const client = createFakeHost({ 'phone.status': () => on2(), 'phone.startPairing': () => pairingCode() });
    renderWithIdx(ui, { ...phone, client });
    await openMore();
    await screen.findByTestId('phone-qr');
    act(() => setVisible(false));
    await waitFor(() => expect(screen.queryByTestId('phone-qr')).toBeNull());
    expect(count(client, 'phone.cancelPairing')).toBe(1);
    act(() => setVisible(true));
    expect(await screen.findByTestId('phone-qr')).toBeInTheDocument();
    expect(count(client, 'phone.startPairing')).toBe(2);
  });

  it('review D-11: a listener still starting waits; the QR follows once the Mac listens', async () => {
    const starting = on({ listening: 'off' });
    const client = createFakeHost({ 'phone.status': () => starting, 'phone.startPairing': () => pairingCode() });
    renderWithIdx(ui, { ...phone, client });
    await openMore();
    await screen.findByTestId('phone-turn-off');
    expect(count(client, 'phone.startPairing')).toBe(0);
    act(() => { client.emit('phone.changed', on2()); });
    expect(await screen.findByTestId('phone-qr')).toBeInTheDocument();
  });
});
