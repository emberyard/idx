import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItemAsync: jest.fn(async (k: string) => mockStore.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => { mockStore.set(k, v); }),
  deleteItemAsync: jest.fn(async (k: string) => { mockStore.delete(k); }),
}));
// The find pairing itself (key exchange, code) is tested against the real Mac code in packages/phone-relay; here it is a fake.
const mockFindPair = jest.fn<(opts: Record<string, unknown>) => Promise<unknown>>();
jest.mock('@idx/phone-relay/find', () => ({ findPair: (opts: Record<string, unknown>) => mockFindPair(opts) }));
/** R4-2/R4-8: does a pairing's sealed link open at a found address (only the real Mac can open it). Default: no. */
const mockProbe = jest.fn<(h: { deviceId: string }, origin: string) => Promise<boolean>>(async () => false);
jest.mock('../src/find/probe', () => ({ linkOpensAt: (h: { deviceId: string }, origin: string) => mockProbe(h, origin) }));
jest.mock('expo-camera', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    CameraView: (p: { testID?: string }) => React.createElement(View, { testID: p.testID }),
    useCameraPermissions: () => [{ granted: true }, async () => ({ granted: true })],
  };
});

// eslint-disable-next-line import/first -- after the mocks
import { Linking } from 'react-native';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PHONE_FIND, findServiceType } from '@idx/protocol/config-phone-find';
import { findPairingOverride } from '@idx/protocol/config-phone-find';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { socketUrlOf } from '@idx/phone-core';
import { APP_VERSION } from '../src/appInfo';
import { addHost, loadHosts, originsOf, refound, type PairedHost } from '../src/hosts';
import { pair } from '../src/net';
import * as linkClient from '@idx/phone-relay/link';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_LINK } from '@idx/protocol/config-phone-link';
import { parsePairingUrl } from '@idx/phone-core';
import { PairScreen } from '../src/screens/Pair';
import { useApp } from '../src/store';
import { deviceSecurityOverride, type DeviceSecurity } from '../src/secure/device';
import { findChannel, finderOf, finderOverride, macFinder, originOfResolved, type FinderEvents, type FoundMac, type MacFinder } from '../src/find/finder';
import { NONE_FOUND_MS } from '../src/find/FindSection';
import { FIND_ERROR_COPY, pairFound } from '../src/find/pairFound';
import { resetRefindProbes, startRefind } from '../src/find/refind';

/**
 * IDX-1356: the phone finds the Mac on the same Wi-Fi and pairs with one tap (and one click on the Mac). A binary without the find
 * module shows nothing new. The native Bonjour browser and findPair are fakes; the iOS permission dialog and real browsing need a phone.
 */
declare const require: (id: string) => unknown;
const C = PHONE_FIND.copy;
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };
const wrap = (el: React.ReactElement) => <SafeAreaProvider initialMetrics={frame}>{el}</SafeAreaProvider>;
const MAC: FoundMac = { key: 'Studio Mac', name: 'Studio Mac', id: '3f9c2a7be41d8065', pair: true };
const ORIGIN = 'http://192.168.1.5:47626';
const PSK = 'A'.repeat(43);
const ROOM = 'b'.repeat(32);
const sec = { secureEnclave: false, random: (n: number) => new Uint8Array(n).fill(9), publicKey: async () => 'pub', sign: async () => new Uint8Array(1) } as DeviceSecurity;

/** A fake finder the test drives: `emit` is whoever browses. */
function fakeFinder(origin: string | null = ORIGIN): MacFinder & { on: FinderEvents | null; stops: number } {
  const f = {
    type: findServiceType('stable'), on: null as FinderEvents | null, stops: 0,
    browse(on: FinderEvents) { f.on = on; return () => { f.stops += 1; f.on = null; }; },
    originOf: jest.fn(async () => origin),
  };
  return f;
}
const okResult = { ok: true, token: 'c'.repeat(64), deviceId: 'dev-1', addresses: ['http://studio.local:47624', 'https://studio.tail1.ts.net'], psk: PSK, room: ROOM, findId: MAC.id, stepUpMacId: 'mac-1', replaceProven: false };

// These tests drive the find pairing itself, which is built but does not ship (FIND_PAIRING_SHIPPED): turned on here only.
beforeAll(() => { findPairingOverride.current = true; });
afterAll(() => { findPairingOverride.current = undefined; });
beforeEach(() => {
  mockStore.clear();
  mockFindPair.mockReset();
  mockProbe.mockReset();
  mockProbe.mockImplementation(async () => false);
  resetRefindProbes();
  useApp.setState({ hosts: [], conn: 'connecting' });
});
afterEach(() => {
  cleanup();
  finderOverride.current = undefined;
  deviceSecurityOverride.current = undefined;
  jest.useRealTimers();
  globalThis.fetch = origFetch;
  jest.restoreAllMocks();
});
const origFetch = globalThis.fetch;

describe('an older binary (no find module)', () => {
  it('has no finder, and the pairing screen shows no Connect row at all', async () => {
    deviceSecurityOverride.current = sec;
    expect(macFinder()).toBeNull();
    await render(wrap(<PairScreen />));
    expect(screen.queryByTestId('find-section')).toBeNull();
    expect(screen.queryByText(C.connect)).toBeNull();
    expect(screen.getByTestId('pair-scan')).toBeTruthy();
    // The screen is exactly as before: the QR steps, the idle frame, and no "Other ways" row.
    expect(screen.getByTestId('pair-steps')).toBeTruthy();
    expect(screen.getByTestId('pair-reticle')).toBeTruthy();
    expect(screen.queryByTestId('pair-other-ways')).toBeNull();
  });

  it('a finder without the device key shows nothing either (pairing by find needs the key)', async () => {
    finderOverride.current = fakeFinder();
    deviceSecurityOverride.current = null;
    await render(wrap(<PairScreen />));
    expect(screen.queryByTestId('find-section')).toBeNull();
    expect(screen.queryByTestId('pair-other-ways')).toBeNull();
    expect(screen.getByTestId('pair-scan')).toBeTruthy();
  });
});

/** The QR ways are hidden under "Other ways to pair" (no steps, no Scan, no idle frame, no bottom bar). */
const qrHidden = (): void => {
  expect(screen.getByTestId('pair-other-ways')).toHaveTextContent(C.otherWays);
  expect(screen.queryByTestId('pair-steps')).toBeNull();
  expect(screen.queryByTestId('pair-scan')).toBeNull();
  expect(screen.queryByTestId('pair-type')).toBeNull();
  expect(screen.queryByTestId('pair-reticle')).toBeNull();
  expect(screen.queryByTestId('pair-actions')).toBeNull();
};

describe('On this Wi-Fi', () => {
  it('a found Mac is the screen: its card with the name and Connect (the one primary action); the QR waits under Other ways', async () => {
    const f = fakeFinder();
    finderOverride.current = f;
    deviceSecurityOverride.current = sec;
    await render(wrap(<PairScreen />));
    expect(screen.getByTestId('find-searching')).toHaveTextContent(C.searching);
    expect(screen.queryByTestId('find-help')).toBeNull();
    qrHidden();
    await act(async () => { f.on!.state?.('ready'); f.on!.found(MAC); });
    expect(screen.getByTestId(`find-row-${MAC.id}`)).toHaveTextContent(/Studio Mac/);
    expect(screen.getByTestId(`find-row-${MAC.id}`)).toHaveTextContent(new RegExp(C.sectionTitle));
    expect(screen.getByTestId(`find-connect-${MAC.id}`)).toHaveTextContent(C.connect);
    qrHidden();
    await act(async () => { f.on!.lost(MAC.key); });
    expect(screen.queryByTestId(`find-row-${MAC.id}`)).toBeNull();
  });

  it('IDX-1362: nothing found after a few seconds: still looking, plus the real causes in order (IDX closed, another Wi-Fi, phone access off on the Mac); Other ways stays', async () => {
    jest.useFakeTimers();
    finderOverride.current = fakeFinder();
    deviceSecurityOverride.current = sec;
    await render(wrap(<PairScreen />));
    await act(async () => { jest.advanceTimersByTime(NONE_FOUND_MS + 10); });
    expect(screen.getByTestId('find-searching')).toHaveTextContent(C.searching);
    expect(screen.getByTestId('find-help')).toHaveTextContent(new RegExp(`^${C.searchingCausesTitle.replace(/[.]/g, '\\.')}`));
    expect(screen.getByTestId('find-help-1')).toHaveTextContent(/IDX is not open on the Mac/);
    expect(screen.getByTestId('find-help-2')).toHaveTextContent(/another Wi-Fi/);
    expect(screen.getByTestId('find-help-3')).toHaveTextContent(/Phone access is turned off on the Mac, or could not start .*Settings ▸ Phone/);
    qrHidden();
  });

  it('Other ways opens the QR steps with Scan and Type (Scan quiet beside a found Mac); the scanner and typing work as before', async () => {
    const f = fakeFinder();
    finderOverride.current = f;
    deviceSecurityOverride.current = sec;
    await render(wrap(<PairScreen />));
    await act(async () => { f.on!.found(MAC); });
    await act(async () => { fireEvent.press(screen.getByTestId('pair-other-ways')); });
    expect(screen.getByTestId('pair-other-ways').props.accessibilityState).toMatchObject({ expanded: true });
    expect(screen.getByTestId('pair-steps')).toBeTruthy();
    expect(screen.getByTestId('pair-type')).toBeTruthy();
    // The found Mac keeps the primary action; no empty frame at rest.
    expect(screen.getByTestId(`find-connect-${MAC.id}`)).toBeTruthy();
    expect(screen.queryByTestId('pair-reticle')).toBeNull();
    await act(async () => { fireEvent.press(screen.getByTestId('pair-scan')); });
    expect(screen.getByTestId('pair-camera')).toBeTruthy();
    expect(screen.getByTestId('pair-looking')).toHaveTextContent(PHONE_REMOTE.native.copy.lookingForCode);
    await act(async () => { fireEvent.press(screen.getByTestId('pair-scan-cancel')); });
    expect(screen.queryByTestId('pair-camera')).toBeNull();
    await act(async () => { fireEvent.press(screen.getByTestId('pair-type')); });
    expect(screen.getByTestId('pair-address')).toBeTruthy();
    expect(screen.getByTestId('pair-submit')).toBeTruthy();
    // The row stays while typing; closing it hides the ways again and the found Mac is the screen.
    await act(async () => { fireEvent.press(screen.getByTestId('pair-other-ways')); });
    qrHidden();
    expect(screen.queryByTestId('pair-address')).toBeNull();
    expect(screen.getByTestId(`find-connect-${MAC.id}`)).toBeTruthy();
  });

  it('Local Network off: the line says how to turn it on, with Open Settings', async () => {
    const f = fakeFinder();
    finderOverride.current = f;
    deviceSecurityOverride.current = sec;
    const open = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined as never);
    await render(wrap(<PairScreen />));
    await act(async () => { f.on!.state?.('denied'); });
    expect(screen.getByTestId('find-denied')).toContainElement(screen.getByText(C.denied));
    await act(async () => { fireEvent.press(screen.getByTestId('find-open-settings')); });
    expect(open).toHaveBeenCalled();
    qrHidden();
    await act(async () => { fireEvent.press(screen.getByTestId('pair-other-ways')); });
    expect(screen.getByTestId('pair-scan')).toBeTruthy();
  });
});

describe('Connect', () => {
  async function tapConnect(f: ReturnType<typeof fakeFinder>): Promise<void> {
    await render(wrap(<PairScreen />));
    await act(async () => { f.on!.found(MAC); });
    await act(async () => { fireEvent.press(screen.getByTestId(`find-connect-${MAC.id}`)); });
  }

  it('shows the code big in two groups ("123 456"), with the Mac name; Cancel closes the request and brings the row back', async () => {
    const f = fakeFinder();
    finderOverride.current = f;
    deviceSecurityOverride.current = sec;
    let seen: Record<string, unknown> = {};
    mockFindPair.mockImplementation(async (opts) => {
      seen = opts;
      (opts.onCode as (c: string) => void)('123456');
      return new Promise(() => undefined);
    });
    await tapConnect(f);
    expect(f.originOf).toHaveBeenCalledWith(MAC.key);
    expect(seen).toMatchObject({ origin: ORIGIN, scope: findServiceType('stable'), name: PHONE_REMOTE.pairPage.defaultName, appVersion: APP_VERSION, sec });
    expect(seen.replaces).toBeUndefined();
    expect(screen.getByText(C.codeTitle)).toBeTruthy();
    expect(screen.getByTestId('find-code')).toHaveTextContent('123 456');
    expect(screen.getByText(C.codeBody('Studio Mac'))).toBeTruthy();
    expect(screen.getByText(C.codeWaiting)).toBeTruthy();
    const cancel = seen.cancel as { current: boolean; close?: () => void };
    const close = jest.fn();
    cancel.close = close;
    await act(async () => { fireEvent.press(screen.getByTestId('find-cancel')); });
    expect(cancel.current).toBe(true);
    expect(close).toHaveBeenCalled();
    expect(screen.queryByTestId('find-code')).toBeNull();
    expect(screen.getByTestId(`find-connect-${MAC.id}`)).toBeTruthy();
  });

  it('Allow on the Mac: a sealed pairing like the QR one, named after the Mac, with its find id; the app moves on', async () => {
    const f = fakeFinder();
    finderOverride.current = f;
    deviceSecurityOverride.current = sec;
    mockFindPair.mockImplementation(async (opts) => { (opts.onCode as (c: string) => void)('123456'); return okResult; });
    await tapConnect(f);
    const h = useApp.getState().hosts![0]!;
    expect(h).toMatchObject({ origin: ORIGIN, deviceId: 'dev-1', label: 'Studio Mac', link: { psk: PSK, room: ROOM }, stepUp: { macId: 'mac-1' }, find: { id: MAC.id } });
    expect(h.addresses).toEqual(okResult.addresses);
    expect(useApp.getState().conn).toBe('connecting');
    expect((await loadHosts())[0]).toMatchObject({ origin: ORIGIN, find: { id: MAC.id } });
  });

  const OLD: PairedHost = { origin: 'http://192.168.1.9:47626', deviceId: 'old-dev', token: 'd'.repeat(64), label: 'Studio Mac', pairedAt: 1, link: { psk: PSK, room: ROOM }, find: { id: MAC.id } };

  it('R4-2: pairing the same Mac again sends no token (old device id + its sealed secret for a proof); replaced only when the Mac proved it and the new link opened', async () => {
    deviceSecurityOverride.current = sec;
    await addHost(OLD);
    const f = fakeFinder();
    finderOverride.current = f;
    let seen: Record<string, unknown> = {};
    mockProbe.mockImplementation(async (h) => h.deviceId === 'dev-1'); // the old link does not open here; the new one does
    mockFindPair.mockImplementation(async (opts) => { seen = opts; return { ...okResult, replaceProven: true }; });
    await act(async () => { await pairFound(MAC, ORIGIN, findServiceType('stable'), { onCode: () => undefined, cancel: { current: false } }); });
    expect(seen.replaces).toEqual({ deviceId: 'old-dev', psk: PSK });
    expect(JSON.stringify(seen.replaces)).not.toContain('d'.repeat(64));
    expect((await loadHosts()).map((x) => x.deviceId)).toEqual(['dev-1']);
  });

  it('R4-2: a Mac that did not prove it held the old pairing (a fake with a copied advert) never removes the real entry', async () => {
    deviceSecurityOverride.current = sec;
    await addHost(OLD);
    const f = fakeFinder();
    finderOverride.current = f;
    mockProbe.mockImplementation(async (h) => h.deviceId === 'dev-1');
    mockFindPair.mockImplementation(async () => ({ ...okResult, replaceProven: false }));
    await act(async () => { await pairFound(MAC, ORIGIN, findServiceType('stable'), { onCode: () => undefined, cancel: { current: false } }); });
    expect((await loadHosts()).map((x) => x.deviceId).sort()).toEqual(['dev-1', 'old-dev']);
  });

  it('R4-2: a Mac this phone already holds a sealed pairing for: the stored link is tried at the found address first, and if it opens nothing is paired', async () => {
    deviceSecurityOverride.current = sec;
    await addHost(OLD);
    const f = fakeFinder();
    finderOverride.current = f;
    mockProbe.mockImplementation(async (h, origin) => h.deviceId === 'old-dev' && origin === ORIGIN);
    // R6-1: the card has nothing to do: the stored link is tried at the found address by itself.
    await render(wrap(<PairScreen />));
    await act(async () => { await new Promise<void>((x) => { setTimeout(x, 10); }); });
    await act(async () => { f.on!.found(MAC); });
    await act(async () => { await new Promise<void>((x) => { setTimeout(x, 20); }); });
    expect(screen.getByTestId(`find-paired-${MAC.id}`)).toHaveTextContent(C.pairedLine);
    expect(screen.queryByTestId(`find-connect-${MAC.id}`)).toBeNull();
    expect(mockFindPair).not.toHaveBeenCalled();
    const hosts = await loadHosts();
    expect(hosts.map((x) => x.deviceId)).toEqual(['old-dev']);
    expect(originsOf(hosts[0]!)[0]).toBe(ORIGIN);
    expect(useApp.getState().conn).toBe('connecting');
  });

  it('R4-1: "Too many tries" shows the QR way at once', async () => {
    const f = fakeFinder();
    finderOverride.current = f;
    deviceSecurityOverride.current = sec;
    mockFindPair.mockResolvedValue({ ok: false, error: 'limited' });
    await tapConnect(f);
    expect(screen.getByTestId('find-error')).toHaveTextContent(C.limited);
    expect(C.limited).toBe('Too many tries. Use the QR code, or wait a few minutes.');
    expect(screen.getByTestId('pair-scan')).toBeTruthy();
  });

  const errors = ['macClosed', 'denied', 'ignored', 'busy', 'limited', 'expired', 'failed', 'full', 'later'] as const;
  for (const e of errors) {
    it(`the answer "${e}" shows its words, and the row is back`, async () => {
      const f = fakeFinder();
      finderOverride.current = f;
      deviceSecurityOverride.current = sec;
      mockFindPair.mockResolvedValue({ ok: false, error: e });
      await tapConnect(f);
      expect(screen.getByTestId('find-error')).toHaveTextContent(FIND_ERROR_COPY[e]);
      expect(screen.getByTestId(`find-connect-${MAC.id}`)).toBeTruthy();
      expect(useApp.getState().hosts).toEqual([]);
    });
  }

  it('default (the Mac pairs new phones by QR): the found Mac card stays the screen with "On that Mac: Settings › Phone › Show QR code" and "Scan the QR code", which opens the scanner', async () => {
    const f = fakeFinder();
    finderOverride.current = f;
    deviceSecurityOverride.current = sec;
    await render(wrap(<PairScreen />));
    const qrMac: FoundMac = { key: MAC.key, name: MAC.name, id: MAC.id };
    await act(async () => { f.on!.found(qrMac); });
    expect(screen.getByText(MAC.name)).toBeTruthy();
    expect(screen.getByTestId(`find-qr-line-${MAC.id}`)).toHaveTextContent(C.qrLine);
    expect(screen.queryByTestId(`find-connect-${MAC.id}`)).toBeNull();
    expect(screen.getByTestId('pair-other-ways')).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByTestId(`find-scan-${MAC.id}`)); });
    expect(mockFindPair).not.toHaveBeenCalled();
    expect(screen.getByTestId('pair-scan-cancel')).toBeTruthy(); // the scanner is open
  });

  it('a Mac whose advert said "pair" but answers "pair by QR" turns its card into Scan the QR code, with no error line', async () => {
    const f = fakeFinder();
    finderOverride.current = f;
    deviceSecurityOverride.current = sec;
    mockFindPair.mockResolvedValue({ ok: false, error: 'qr' });
    await tapConnect(f);
    expect(screen.getByTestId(`find-scan-${MAC.id}`)).toBeTruthy();
    expect(screen.queryByTestId('find-error')).toBeNull();
  });

  it('each answer maps to the agreed copy ("denied" is the Mac saying no)', () => {
    expect(FIND_ERROR_COPY).toEqual({ macClosed: C.macClosed, denied: C.denied2, ignored: C.ignored, busy: C.busy, limited: C.limited, expired: C.expired, failed: C.failed, full: C.full, later: C.later, qr: C.qr });
  });

  it('a Mac that cannot be resolved (gone, or IPv6 only) says "could not connect" without sending anything', async () => {
    const f = fakeFinder(null);
    finderOverride.current = f;
    deviceSecurityOverride.current = sec;
    await tapConnect(f);
    expect(mockFindPair).not.toHaveBeenCalled();
    expect(screen.getByTestId('find-error')).toHaveTextContent(C.failed);
  });
});

describe('the native wrapper', () => {
  function fakeNative() {
    const ls: Record<string, ((e: never) => void)[]> = {};
    const n = {
      started: [] as string[], stopped: 0,
      start: (t: string) => { n.started.push(t); }, stop: () => { n.stopped += 1; },
      resolve: jest.fn(async (_name: string, _type: string) => ({ host: '192.168.1.5', port: 47626 }) as { host?: unknown; port?: unknown } | null),
      addListener: (ev: string, fn: (e: never) => void) => { (ls[ev] ??= []).push(fn); return { remove: () => { ls[ev] = ls[ev]!.filter((x) => x !== fn); } }; },
      emit: (ev: string, e: unknown) => { for (const fn of [...(ls[ev] ?? [])]) fn(e as never); },
    };
    return n;
  }

  it('one native browser for every caller; only adverts this app can pair with; a late caller gets what was seen', async () => {
    const n = fakeNative();
    const f = finderOf(n as never, '_idx-phone._tcp');
    const a: FoundMac[] = [];
    const stopA = f.browse({ found: (m) => a.push(m), lost: () => undefined });
    expect(n.started).toEqual(['_idx-phone._tcp']);
    n.emit('onFound', { name: 'Studio Mac', txt: { v: PHONE_FIND.txtVersion, id: MAC.id, pair: '1' } });
    n.emit('onFound', { name: 'Old Mac', txt: { v: '1', id: MAC.id } });
    n.emit('onFound', { name: 'Odd', txt: { v: PHONE_FIND.txtVersion, id: 'nothex' } });
    expect(a).toEqual([MAC]);
    const b: FoundMac[] = [];
    const stopB = f.browse({ found: (m) => b.push(m), lost: () => undefined });
    expect(n.started).toHaveLength(1);
    expect(b).toEqual([MAC]);
    stopA();
    expect(n.stopped).toBe(0);
    stopB();
    expect(n.stopped).toBe(1);
    expect(await f.originOf('Studio Mac')).toBe(ORIGIN);
    expect(n.resolve).toHaveBeenCalledWith('Studio Mac', '_idx-phone._tcp');
  });

  it('a resolved address is used only as plain IPv4 and a real port', () => {
    expect(originOfResolved({ host: '10.0.0.2', port: 47627 })).toBe('http://10.0.0.2:47627');
    for (const bad of [null, { host: 'fe80::1', port: 1 }, { host: 'studio.local', port: 47626 }, { host: '10.0.0.2', port: 0 }, { host: '10.0.0.2', port: 70000 }, { host: '999.1.1.1', port: 5 }]) {
      expect(originOfResolved(bad)).toBeNull();
    }
  });

  it('the channel picks the service type: Nightly and stable never browse each other', () => {
    const prev = process.env.EXPO_PUBLIC_IDX_VARIANT;
    try {
      delete process.env.EXPO_PUBLIC_IDX_VARIANT;
      expect(findChannel()).toBe('stable');
      process.env.EXPO_PUBLIC_IDX_VARIANT = 'nightly';
      expect(findChannel()).toBe('nightly');
    } finally {
      if (prev === undefined) delete process.env.EXPO_PUBLIC_IDX_VARIANT; else process.env.EXPO_PUBLIC_IDX_VARIANT = prev;
    }
    expect(findServiceType('stable')).not.toBe(findServiceType('nightly'));
  });
});

describe('Info.plist: each app may browse only its own channel', () => {
  const appJson = (require('../app.json') as { expo: { ios: { infoPlist: Record<string, unknown> } } }).expo;
  const resolve = require('../app.config.js') as (a: { config: unknown }) => { ios: { infoPlist: Record<string, unknown> } };
  const plist = (variant: 'stable' | 'nightly'): Record<string, unknown> => {
    const prev = process.env.IDX_PHONE_VARIANT;
    try {
      if (variant === 'nightly') process.env.IDX_PHONE_VARIANT = 'nightly'; else delete process.env.IDX_PHONE_VARIANT;
      return resolve({ config: appJson }).ios.infoPlist;
    } finally {
      if (prev === undefined) delete process.env.IDX_PHONE_VARIANT; else process.env.IDX_PHONE_VARIANT = prev;
    }
  };
  it('stable lists only the stable type, Nightly only the Nightly type, and both say why in one sentence', () => {
    expect(plist('stable').NSBonjourServices).toEqual([findServiceType('stable')]);
    expect(plist('nightly').NSBonjourServices).toEqual([findServiceType('nightly')]);
    expect(plist('stable').NSBonjourServices).not.toEqual(plist('nightly').NSBonjourServices);
    for (const v of ['stable', 'nightly'] as const) expect(plist(v).NSLocalNetworkUsageDescription).toBe('Finds your Mac on this Wi-Fi and connects to it.');
  });
});

describe('finding a paired Mac again', () => {
  const host: PairedHost = { origin: ORIGIN, deviceId: 'dev-1', token: 'c'.repeat(64), label: 'Studio Mac', pairedAt: 1, addresses: ['https://studio.tail1.ts.net'], link: { psk: PSK, room: ROOM }, stepUp: { macId: 'mac-1' }, find: { id: MAC.id } };

  it('a new IP goes first; every other address and the pairing itself stay', () => {
    const next = refound(host, 'http://192.168.1.77:47626', 5)!;
    expect(originsOf(next)[0]).toBe('http://192.168.1.77:47626');
    expect(originsOf(next)).toEqual(expect.arrayContaining([ORIGIN, 'https://studio.tail1.ts.net']));
    expect(next).toMatchObject({ origin: ORIGIN, deviceId: 'dev-1', token: host.token, link: host.link, stepUp: host.stepUp, find: host.find });
  });

  it('a new port on the same IP heals too', () => {
    const next = refound(host, 'http://192.168.1.5:50111', 5)!;
    expect(originsOf(next)[0]).toBe('http://192.168.1.5:50111');
    expect(originsOf(next)).toContain(ORIGIN);
  });

  it('nothing changes when it is already first, for a pairing not made by find, or for an address that is not home', () => {
    expect(refound(host, ORIGIN)).toBeNull();
    const { find: _f, ...qr } = host;
    expect(refound(qr, 'http://192.168.1.77:47626')).toBeNull();
    // R4-8: a plain pairing (no sealed secret) is never pointed at a found address, even with a find id.
    const { link: _l, ...plain } = host;
    expect(refound(plain, 'http://192.168.1.77:47626')).toBeNull();
    expect(refound(host, 'http://203.0.113.9:47626')).toBeNull();
    expect(refound(host, 'not an address')).toBeNull();
  });

  it('while browsing: only its own Mac (same id) is resolved, kept, and handed to the live connection', async () => {
    const f = fakeFinder('http://192.168.1.77:47626');
    const setUrls = jest.fn();
    const heal = jest.fn(async (origin: string, found: string) => refound({ ...host, origin }, found));
    const probe = jest.fn(async (_h: PairedHost, _o: string) => true);
    const stop = startRefind(f, host, { setUrls }, heal, probe);
    await act(async () => { f.on!.found({ key: 'Other Mac', name: 'Other Mac', id: '0000000000000000' }); });
    expect(f.originOf).not.toHaveBeenCalled();
    await act(async () => { f.on!.found(MAC); });
    expect(probe).toHaveBeenCalledWith(host, 'http://192.168.1.77:47626');
    expect(heal).toHaveBeenCalledWith(ORIGIN, 'http://192.168.1.77:47626');
    expect(setUrls).toHaveBeenCalledTimes(1);
    expect((setUrls.mock.calls[0]![0] as string[])[0]).toBe(socketUrlOf('http://192.168.1.77:47626'));
    stop();
    expect(f.stops).toBe(1);
  });

  it('R4-8: a found address where the sealed link does NOT open (a fake advert) is never used, kept or counted; known addresses are untouched', async () => {
    const f = fakeFinder('http://192.168.1.66:47626');
    const setUrls = jest.fn();
    const heal = jest.fn(async () => null);
    const stop = startRefind(f, host, { setUrls }, heal, jest.fn(async () => false));
    await act(async () => { f.on!.found(MAC); });
    expect(heal).not.toHaveBeenCalled();
    expect(setUrls).not.toHaveBeenCalled();
    stop();
    // A plain pairing is never re-found at all.
    const { link: _l, ...plain } = host;
    const g = fakeFinder('http://192.168.1.66:47626');
    startRefind(g, plain, { setUrls }, heal, jest.fn(async () => true))();
    expect(g.on).toBeNull();
  });

  it('kept in the Keychain', async () => {
    deviceSecurityOverride.current = sec;
    await addHost(host);
    const { refoundHost } = require('../src/hosts') as typeof import('../src/hosts');
    const next = await refoundHost(ORIGIN, 'http://192.168.1.77:47626');
    expect(next).not.toBeNull();
    expect(originsOf((await loadHosts())[0]!)[0]).toBe('http://192.168.1.77:47626');
  });
});

describe('the stored find id', () => {
  it('a pairing with a well-formed find id reads back; a damaged one reads as none', async () => {
    deviceSecurityOverride.current = sec;
    const good: PairedHost = { origin: ORIGIN, deviceId: 'a', token: 'c'.repeat(64), label: 'Studio Mac', pairedAt: 1, link: { psk: PSK, room: ROOM }, find: { id: MAC.id } };
    const bad = { ...good, origin: 'http://192.168.1.6:47626', deviceId: 'b', find: { id: 'NOT-HEX' } };
    const worse = { ...good, origin: 'http://192.168.1.7:47626', deviceId: 'c', find: 'x' };
    mockStore.set(PHONE_REMOTE.native.secureKeys.hostsSealed, JSON.stringify([good, bad, worse]));
    expect((await loadHosts()).map((h) => h.deviceId)).toEqual(['a']);
  });
});

describe('one entry per Mac (QR and find pair the same Mac identity)', () => {
  const QR_HOME = 'http://192.168.1.20:47624';
  const qr = (origin = QR_HOME) => parsePairingUrl(`${origin}/pair?${PHONE_LINK.qrParam}=${'B'.repeat(43)}#ABCD2345`)!;
  const info = (withId = true) => ({ app: 'idx', hostVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: [PHONE_LINK.feature], pairing: { native: true }, link: { path: PHONE_LINK.path, room: ROOM }, ...(withId ? { find: { id: MAC.id } } : {}) });
  const macAnswers = (withId = true): void => {
    globalThis.fetch = jest.fn(async (url: unknown) => {
      const json = String(url).endsWith('/api/info') ? info(withId) : { ok: true, token: 'e'.repeat(64), deviceId: 'qr-plain' };
      return { status: 200, json: async () => json, clone() { return this; } } as unknown as Response;
    }) as typeof fetch;
  };
  const sealedOk = { ok: true as const, token: 'f'.repeat(64), deviceId: 'qr-dev', addresses: [], psk: PSK };
  const findHost: PairedHost = { origin: ORIGIN, deviceId: 'find-dev', token: 'd'.repeat(64), label: 'Studio Mac', pairedAt: 1, link: { psk: PSK, room: ROOM }, find: { id: MAC.id } };

  it('QR then find: the QR pairing keeps the Mac id the Mac gave inside the seal; finding the Mac later proves the old pairing and replaces it', async () => {
    deviceSecurityOverride.current = sec;
    macAnswers();
    jest.spyOn(linkClient, 'pairSealed').mockResolvedValue({ ...sealedOk, findId: MAC.id });
    const r = await pair(qr(), 'iPhone');
    expect(r).toMatchObject({ ok: true, host: { origin: QR_HOME, deviceId: 'qr-dev', find: { id: MAC.id } } });
    if (!r.ok) throw new Error('not paired');
    await addHost(r.host, r.replaced);
    const f = fakeFinder();
    finderOverride.current = f;
    let seen: Record<string, unknown> = {};
    mockProbe.mockImplementation(async (h) => h.deviceId === 'dev-1');
    mockFindPair.mockImplementation(async (opts) => { seen = opts; return { ...okResult, replaceProven: true }; });
    await act(async () => { await pairFound(MAC, ORIGIN, findServiceType('stable'), { onCode: () => undefined, cancel: { current: false } }); });
    expect(seen.replaces).toEqual({ deviceId: 'qr-dev', psk: PSK });
    expect((await loadHosts()).map((x) => x.deviceId)).toEqual(['dev-1']);
  });

  it('R4-8: an /api/info answer on the Wi-Fi (unauthenticated) never gives a pairing a find id: only the Mac inside the seal does', async () => {
    deviceSecurityOverride.current = sec;
    macAnswers();
    jest.spyOn(linkClient, 'pairSealed').mockResolvedValue(sealedOk);
    const r = await pair(qr(), 'iPhone');
    expect(r.ok && r.host.find).toBeUndefined();
  });

  it('QR first (the default): the QR sealed pairing keeps the Mac id from inside the seal, so re-find runs with no extra step and a moved Mac is reached by itself', async () => {
    deviceSecurityOverride.current = sec;
    macAnswers();
    jest.spyOn(linkClient, 'pairSealed').mockResolvedValue({ ...sealedOk, findId: MAC.id });
    const r = await pair(qr(), 'iPhone');
    if (!r.ok) throw new Error('not paired');
    expect(r.host).toMatchObject({ link: { psk: PSK }, find: { id: MAC.id } });
    await addHost(r.host, r.replaced);
    const moved = 'http://192.168.1.88:50123';
    const f = fakeFinder(moved);
    const setUrls = jest.fn();
    const probe = jest.fn(async (_h: PairedHost, _o: string) => true);
    const stop = startRefind(f, (await loadHosts())[0]!, { setUrls }, undefined, probe);
    expect(f.on).not.toBeNull();
    await act(async () => { f.on!.found({ key: MAC.key, name: MAC.name, id: MAC.id }); });
    await act(async () => { await new Promise<void>((x) => { setTimeout(x, 20); }); });
    expect(probe).toHaveBeenCalledWith(expect.objectContaining({ deviceId: 'qr-dev' }), moved);
    expect((setUrls.mock.calls[0]![0] as string[])[0]).toBe(socketUrlOf(moved));
    expect(originsOf((await loadHosts())[0]!)[0]).toBe(moved);
    stop();
  });

  it('R5-9: find then QR on another address: the QR pairing names no earlier pairing (only the exact stored origin is ever named), so an /api/info id never sends another pairing\'s token', async () => {
    deviceSecurityOverride.current = sec;
    await addHost(findHost);
    macAnswers();
    const spy = jest.spyOn(linkClient, 'pairSealed').mockResolvedValue({ ...sealedOk, findId: MAC.id });
    const r = await pair(qr(), 'iPhone');
    expect((spy.mock.calls[0]![0] as { replaces?: unknown }).replaces).toBeUndefined();
    expect(r).toMatchObject({ ok: true, host: { find: { id: MAC.id } } });
    if (!r.ok) throw new Error('not paired');
    expect(r.replaced).toBeUndefined();
    expect((await addHost(r.host, r.replaced)).map((x) => x.deviceId)).toEqual(['qr-dev', 'find-dev']);
  });

  it('a Mac without the id in /api/info: the QR pairing has none, and the address match still names the earlier pairing', async () => {
    deviceSecurityOverride.current = sec;
    const { find: _id, ...noId } = findHost;
    await addHost({ ...noId, origin: QR_HOME });
    macAnswers(false);
    const spy = jest.spyOn(linkClient, 'pairSealed').mockResolvedValue(sealedOk);
    const r = await pair(qr(), 'iPhone');
    expect(spy.mock.calls[0]![0]).toMatchObject({ replaces: { deviceId: 'find-dev' } });
    expect(r.ok && r.host.find).toBeUndefined();
  });

  it('R4-8: a plain QR pairing (a build without the native parts) keeps no find id, so it is never re-found or merged', async () => {
    deviceSecurityOverride.current = sec;
    await addHost(findHost);
    deviceSecurityOverride.current = null;
    macAnswers();
    const r = await pair(qr(), 'iPhone');
    expect(r).toMatchObject({ ok: true, host: { origin: QR_HOME, deviceId: 'qr-plain' } });
    expect(r.ok && r.host.find).toBeUndefined();
    expect(r.ok && r.host.link).toBeFalsy();
  });

  it('R4-2: a public find id alone never merges two pairings (anyone can copy it); another Mac stays', async () => {
    deviceSecurityOverride.current = sec;
    const other: PairedHost = { ...findHost, origin: 'http://192.168.1.30:47626', deviceId: 'other', find: { id: '0000000000000000' } };
    await addHost(other);
    await addHost({ ...findHost, origin: 'http://192.168.1.21:47626', deviceId: 'p1', pairedAt: 2 });
    const next = await addHost({ ...findHost, origin: 'http://192.168.1.66:47626', deviceId: 'fake', pairedAt: 3 });
    expect(next.map((x) => x.deviceId)).toEqual(['fake', 'p1', 'other']);
  });

  it('lists written by different builds that both hold the SAME pairing read as one entry; different pairings with one id stay two', async () => {
    deviceSecurityOverride.current = sec;
    mockStore.set(PHONE_REMOTE.native.secureKeys.hostsSealed, JSON.stringify([{ ...findHost, pairedAt: 1 }]));
    mockStore.set(PHONE_REMOTE.native.secureKeys.hosts, JSON.stringify([{ origin: QR_HOME, deviceId: 'find-dev', token: 'a'.repeat(64), label: 'Studio', pairedAt: 9, find: { id: MAC.id } }]));
    expect((await loadHosts()).map((x) => x.deviceId)).toEqual(['find-dev']);
    mockStore.set(PHONE_REMOTE.native.secureKeys.hosts, JSON.stringify([{ origin: QR_HOME, deviceId: 'newer', token: 'a'.repeat(64), label: 'Studio', pairedAt: 9, find: { id: MAC.id } }]));
    expect((await loadHosts()).map((x) => x.deviceId).sort()).toEqual(['find-dev', 'newer']);
  });
});
