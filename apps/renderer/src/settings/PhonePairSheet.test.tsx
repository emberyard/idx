import { act, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PHONE_ENTRY, PHONE_REMOTE } from '#config';
import type { PhoneRemoteStatus } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { Sidebar } from '../sidebar/Sidebar';

/** IDX-1362: "Use IDX from your iPhone" in the sidebar footer opens a small pairing sheet. */
const C = PHONE_REMOTE.copy;
const base = (over: Partial<PhoneRemoteStatus> = {}): PhoneRemoteStatus => ({
  enabled: true, lan: false, port: 47624, listening: 'loopback', lanUrls: [], sealedPort: 47626, sealedUrls: ['http://192.168.1.5:47626'], findOn: true, unencryptedHome: false,
  tailscale: { installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(47624) },
  devices: [], ...over,
});
const code = () => ({ code: 'ABCD2345', url: 'http://192.168.1.5:47626/pair', scan: `http://192.168.1.5:47626/pair?s=${'B'.repeat(43)}&r=${'ab'.repeat(16)}#ABCD2345`, expiresAt: Date.now() + 600_000, qr: [[true, false], [false, true]] });

describe('IDX-1362 Use IDX from your iPhone', () => {
  it('one button in the sidebar footer opens the sheet: the QR at once, one line, and "Listening on this Wi-Fi"', async () => {
    const client = createFakeHost({ 'phone.status': () => base(), 'phone.startPairing': () => code() });
    const { user } = renderWithIdx(<Sidebar />, { client });
    const footer = screen.getByTestId('sidebar-footer');
    const btn = within(footer).getByRole('button', { name: PHONE_ENTRY.label });
    await user.click(btn);
    const sheet = await screen.findByTestId('phone-pair-sheet');
    expect(await within(sheet).findByTestId('phone-qr')).toBeInTheDocument();
    expect(within(sheet).getByTestId('phone-sheet-scan')).toHaveTextContent(PHONE_ENTRY.scan);
    // One quiet status line (state · expiry); the TestFlight hint because no phone is paired; Done is the primary button.
    expect(within(sheet).getByTestId('phone-sheet-state')).toHaveTextContent(/^Listening on this Wi-Fi · code expires in \d+ min$/);
    expect(within(sheet).getByTestId('phone-sheet-get-app')).toHaveTextContent(PHONE_ENTRY.getApp);
    expect(screen.getByTestId('phone-sheet-done')).toHaveAttribute('data-variant', 'primary');
    expect(screen.getByTestId('phone-sheet-settings')).toHaveAttribute('data-variant', 'quiet');
    expect(client.calls.find((c) => c.method === 'phone.startPairing')?.params).toEqual({ via: 'lan' });
    expect(screen.getByRole('dialog', { name: PHONE_ENTRY.label })).toBeInTheDocument();
  });

  it('a phone already paired: names it and offers "Pair another" (no code until asked)', async () => {
    const client = createFakeHost({ 'phone.status': () => base({ devices: [{ id: 'd1', name: 'Ada’s iPhone', pairedAt: 1, connected: 1 }] }), 'phone.startPairing': () => code() });
    const { user } = renderWithIdx(<Sidebar />, { client });
    await user.click(within(screen.getByTestId('sidebar-footer')).getByRole('button', { name: PHONE_ENTRY.label }));
    expect(await screen.findByTestId('phone-sheet-paired')).toHaveTextContent('Ada’s iPhone');
    expect(screen.queryByTestId('phone-sheet-get-app')).toBeNull();
    expect(client.calls.some((c) => c.method === 'phone.startPairing')).toBe(false);
    await user.click(screen.getByTestId('phone-sheet-pair-another'));
    expect(await screen.findByTestId('phone-qr')).toBeInTheDocument();
  });

  it('phone access off: says so and offers Turn on, which turns it on and shows the QR', async () => {
    let st = base({ enabled: false, listening: 'off', sealedUrls: [] });
    const client = createFakeHost({
      'phone.status': () => st,
      'phone.configure': () => { st = base(); return st; },
      'phone.startPairing': () => code(),
    });
    const { user } = renderWithIdx(<Sidebar />, { client });
    await user.click(within(screen.getByTestId('sidebar-footer')).getByRole('button', { name: PHONE_ENTRY.label }));
    expect(await screen.findByTestId('phone-sheet-state')).toHaveTextContent(PHONE_ENTRY.off);
    await user.click(screen.getByTestId('phone-sheet-turn-on'));
    expect(client.calls.find((c) => c.method === 'phone.configure')?.params).toEqual({ enabled: true });
    expect(await screen.findByTestId('phone-qr')).toBeInTheDocument();
  });

  it('the problem in Settings › Phone\'s own words (no free port), and the QR waits', async () => {
    const client = createFakeHost({ 'phone.status': () => base({ listening: 'off', error: C.portBusy(47624), sealedUrls: [] }) });
    const { user } = renderWithIdx(<Sidebar />, { client });
    await user.click(within(screen.getByTestId('sidebar-footer')).getByRole('button', { name: PHONE_ENTRY.label }));
    expect(await screen.findByTestId('phone-sheet-state')).toHaveTextContent(C.portBusy(47624));
    expect(screen.queryByTestId('phone-qr')).toBeNull();
  });

  it('a phone pairs while the sheet is open: the used code goes away and the phone is named', async () => {
    const client = createFakeHost({ 'phone.status': () => base(), 'phone.startPairing': () => code() });
    const { user } = renderWithIdx(<Sidebar />, { client });
    await user.click(within(screen.getByTestId('sidebar-footer')).getByRole('button', { name: PHONE_ENTRY.label }));
    await screen.findByTestId('phone-qr');
    act(() => { client.emit('phone.changed', base({ devices: [{ id: 'd1', name: 'iPhone', pairedAt: Date.now(), connected: 1 }] })); });
    expect(await screen.findByTestId('phone-sheet-paired')).toHaveTextContent('iPhone');
    expect(screen.queryByTestId('phone-qr')).toBeNull();
  });
});
