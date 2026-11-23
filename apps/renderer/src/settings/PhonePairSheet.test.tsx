import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PHONE_ENTRY, PHONE_REMOTE } from '#config';
import type { PhoneRemoteStatus } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { Sidebar } from '../sidebar/Sidebar';
import * as marker from '../lib/devMarker';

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
    expect(within(sheet).getByTestId('phone-sheet-get-app')).toHaveTextContent(PHONE_ENTRY.getApp(false));
    // Lead nit: the first focus is on Done, not on Phone settings.
    expect(screen.getByTestId('phone-sheet-done')).toHaveFocus();
    expect(screen.getByTestId('phone-sheet-done')).toHaveAttribute('data-variant', 'primary');
    expect(screen.getByTestId('phone-sheet-settings')).toHaveAttribute('data-variant', 'quiet');
    expect(client.calls.find((c) => c.method === 'phone.startPairing')?.params).toEqual({ via: 'lan' });
    expect(screen.getByRole('dialog', { name: PHONE_ENTRY.label })).toBeInTheDocument();
  });

  it('IDX-1365: old pairings (none connected since this Mac app started) keep the QR up, each named with its age, and the Mac says why an attempt was refused', async () => {
    const day = 86_400_000;
    const now = Date.now();
    const client = createFakeHost({
      'phone.status': () => base({
        pairRefusal: { at: now - 60_000, reason: 'appOld' },
        devices: [
          { id: 'd1', name: 'iPhone', pairedAt: now - 26 * day, lastSeenAt: now - 3 * day, connected: 0, cannotConnect: 'plainOff' },
          { id: 'd2', name: 'iPhone', pairedAt: now - 22 * day, connected: 0, pending: true, device: { kind: 'iPhone', model: 'iPhone 18 Pro Max', channel: 'nightly', build: '2611231459' } },
        ],
      }),
      'phone.startPairing': () => code(),
    });
    const { user } = renderWithIdx(<Sidebar />, { client });
    await user.click(within(screen.getByTestId('sidebar-footer')).getByRole('button', { name: PHONE_ENTRY.label }));
    const sheet = await screen.findByTestId('phone-pair-sheet');
    // The QR is up at once, labelled "Pair another"; nothing reads as if the phone in the owner's hand were paired.
    expect(await within(sheet).findByTestId('phone-qr')).toBeInTheDocument();
    expect(within(sheet).getByTestId('phone-sheet-pair-another-label')).toHaveTextContent(PHONE_ENTRY.pairAnother);
    expect(within(sheet).queryByText(/^Paired:/)).toBeNull();
    const rows = within(sheet).getAllByTestId('phone-sheet-device');
    // IDX-1373: a pairing from before phones said what they are is named so; a new one by model, channel and build.
    expect(rows[0]).toHaveTextContent('iPhone (older pairing) · paired 26d ago · last seen 3d ago');
    expect(within(rows[0]!).getByTestId('phone-sheet-cannot-connect')).toHaveTextContent(PHONE_ENTRY.cannotConnect);
    expect(rows[1]).toHaveTextContent(`iPhone 18 Pro Max · Nightly build 2611231459 · paired 22d ago · not connected yet · ${PHONE_ENTRY.pending}`);
    expect(within(sheet).getByTestId('phone-sheet-refused')).toHaveTextContent(PHONE_ENTRY.refused('appOld'));
    // No separate "Pair another" button while the QR is already up.
    expect(screen.queryByTestId('phone-sheet-pair-another')).toBeNull();
  });

  it('ticket 1369: a code the Mac ended (sent unencrypted by an old iPhone app) is replaced at once; repeats are one quiet line with a count', async () => {
    let n = 0;
    const client = createFakeHost({ 'phone.status': () => base(), 'phone.startPairing': () => { n += 1; return { ...code(), code: n === 1 ? 'ABCD2345' : 'EFGH6789' }; } });
    const { user } = renderWithIdx(<Sidebar />, { client });
    await user.click(within(screen.getByTestId('sidebar-footer')).getByRole('button', { name: PHONE_ENTRY.label }));
    expect(await screen.findByTestId('phone-qr')).toBeInTheDocument();
    expect(n).toBe(1);
    act(() => { client.emit('phone.changed', base({ pairCodeEndedAt: Date.now(), pairRefusal: { at: Date.now(), reason: 'appOld', count: 3 } })); });
    await waitFor(() => expect(n).toBe(2));
    const line = await screen.findByTestId('phone-sheet-refused');
    expect(line).toHaveTextContent(PHONE_ENTRY.refused('appOld', 3));
    expect(line).toHaveTextContent('(3 times)');
    expect(line).toHaveAttribute('role', 'status');
    expect(line.textContent).not.toMatch(/unencrypted/i);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a phone already paired: names it and offers "Pair another" (no code until asked)', async () => {
    const client = createFakeHost({ 'phone.status': () => base({ devices: [{ id: 'd1', name: 'Ada’s iPhone', pairedAt: 1, connected: 1, seenThisRun: true }] }), 'phone.startPairing': () => code() });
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
    expect(client.calls.find((c) => c.method === 'phone.configure')?.params).toEqual({ enabled: true, find: true });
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
    act(() => { client.emit('phone.changed', base({ devices: [{ id: 'd1', name: 'iPhone', pairedAt: Date.now(), connected: 1, seenThisRun: true }] })); });
    expect(await screen.findByTestId('phone-sheet-paired')).toHaveTextContent('iPhone');
    expect(screen.queryByTestId('phone-qr')).toBeNull();
  });

  afterEach(() => { vi.restoreAllMocks(); setVisible(true); });
  const setVisible = (v: boolean) => {
    Object.defineProperty(document, 'visibilityState', { value: v ? 'visible' : 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  const cancels = (client: ReturnType<typeof createFakeHost>) => client.calls.filter((c) => c.method === 'phone.cancelPairing').length;
  const starts = (client: ReturnType<typeof createFakeHost>) => client.calls.filter((c) => c.method === 'phone.startPairing').length;

  it('review D-4: closing the sheet cancels its code on the Mac; reopening makes a new one', async () => {
    const client = createFakeHost({ 'phone.status': () => base(), 'phone.startPairing': () => code() });
    const { user } = renderWithIdx(<Sidebar />, { client });
    const open = () => user.click(within(screen.getByTestId('sidebar-footer')).getByRole('button', { name: PHONE_ENTRY.label }));
    await open();
    await screen.findByTestId('phone-qr');
    expect(cancels(client)).toBe(0);
    await user.click(screen.getByTestId('phone-sheet-done'));
    await waitFor(() => expect(cancels(client)).toBe(1));
    await open();
    await screen.findByTestId('phone-qr');
    expect(starts(client)).toBe(2);
  });

  it('review D-4: the window hidden takes the code away (cancelled); back on screen, a new one', async () => {
    const client = createFakeHost({ 'phone.status': () => base(), 'phone.startPairing': () => code() });
    const { user } = renderWithIdx(<Sidebar />, { client });
    await user.click(within(screen.getByTestId('sidebar-footer')).getByRole('button', { name: PHONE_ENTRY.label }));
    await screen.findByTestId('phone-qr');
    act(() => setVisible(false));
    await waitFor(() => expect(screen.queryByTestId('phone-qr')).toBeNull());
    expect(cancels(client)).toBe(1);
    act(() => setVisible(true));
    expect(await screen.findByTestId('phone-qr')).toBeInTheDocument();
    expect(starts(client)).toBe(2);
  });

  it('review D-4: a phone pairing ends the code without a cancel call (the Mac already used it up), and nothing is left to cancel on close', async () => {
    const client = createFakeHost({ 'phone.status': () => base(), 'phone.startPairing': () => code() });
    const { user } = renderWithIdx(<Sidebar />, { client });
    await user.click(within(screen.getByTestId('sidebar-footer')).getByRole('button', { name: PHONE_ENTRY.label }));
    await screen.findByTestId('phone-qr');
    act(() => { client.emit('phone.changed', base({ devices: [{ id: 'd1', name: 'iPhone', pairedAt: Date.now(), connected: 1, seenThisRun: true }] })); });
    await waitFor(() => expect(screen.queryByTestId('phone-qr')).toBeNull());
    await user.click(screen.getByTestId('phone-sheet-done'));
    expect(cancels(client)).toBe(0);
  });

  it('review D-11: while the listener starts the sheet says "Starting…", then shows the QR when the Mac says it listens', async () => {
    const starting = base({ listening: 'off', sealedPort: undefined, sealedUrls: [] });
    const client = createFakeHost({ 'phone.status': () => starting, 'phone.startPairing': () => code() });
    const { user } = renderWithIdx(<Sidebar />, { client });
    await user.click(within(screen.getByTestId('sidebar-footer')).getByRole('button', { name: PHONE_ENTRY.label }));
    expect(await screen.findByTestId('phone-sheet-state')).toHaveTextContent(PHONE_ENTRY.starting);
    expect(starts(client)).toBe(0);
    act(() => { client.emit('phone.changed', base()); });
    expect(await screen.findByTestId('phone-qr')).toBeInTheDocument();
    expect(screen.getByTestId('phone-sheet-state')).toHaveTextContent(PHONE_ENTRY.listening);
  });

  it('review D-12: every hint in the sheet names only what the sheet shows (no "under Advanced", no "below")', async () => {
    const states: PhoneRemoteStatus[] = [
      base(), base({ enabled: false, listening: 'off', sealedUrls: [] }), base({ findOn: false, sealedPort: undefined, sealedUrls: [] }),
      base({ sealedPort: undefined, sealedUrls: [] }), base({ listening: 'off', error: C.portBusy(47624), sealedUrls: [] }),
      base({ listening: 'off', sealedPort: undefined, sealedUrls: [] }),
    ];
    for (const st of states) {
      const client = createFakeHost({ 'phone.status': () => st, 'phone.startPairing': () => code() });
      const { user, unmount } = renderWithIdx(<Sidebar />, { client });
      await user.click(within(screen.getByTestId('sidebar-footer')).getByRole('button', { name: PHONE_ENTRY.label }));
      const dialog = await screen.findByRole('dialog', { name: PHONE_ENTRY.label });
      await screen.findByTestId('phone-sheet-state');
      const text = dialog.textContent ?? '';
      expect(text).not.toMatch(/under Advanced|\bAdvanced\b|\bbelow\b|\babove\b/);
      // A control a hint names ("in Phone settings") is a button in the sheet.
      if (/Phone settings/.test(screen.getByTestId('phone-sheet-state').textContent ?? '')) expect(within(dialog).getByRole('button', { name: PHONE_ENTRY.settings })).toBeInTheDocument();
      unmount();
    }
  });

  it('lead nit: the TestFlight hint names the iPhone app of this Mac\'s channel (IDX Nightly in Nightly)', async () => {
    vi.spyOn(marker, 'nightlyFlavor').mockReturnValue(true);
    const client = createFakeHost({ 'phone.status': () => base(), 'phone.startPairing': () => code() });
    const { user } = renderWithIdx(<Sidebar />, { client });
    await user.click(within(screen.getByTestId('sidebar-footer')).getByRole('button', { name: PHONE_ENTRY.label }));
    expect(await screen.findByTestId('phone-sheet-get-app')).toHaveTextContent('No app yet? IDX Nightly is on TestFlight.');
  });
});
