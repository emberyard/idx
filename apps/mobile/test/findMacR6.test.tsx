import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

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
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { FIND_PAIRING_SHIPPED, PHONE_FIND, findPairingOn, findPairingOverride, findServiceType, readFindAdvert } from '@idx/protocol/config-phone-find';
import { socketUrlOf } from '@idx/phone-core';
import { APP_VERSION } from '../src/appInfo';
import { addHost, loadHosts, originsOf, refound, type PairedHost } from '../src/hosts';
import { PairScreen } from '../src/screens/Pair';
import { useApp } from '../src/store';
import { deviceSecurityOverride, type DeviceSecurity } from '../src/secure/device';
import { finderOverride, type FinderEvents, type FoundMac, type MacFinder } from '../src/find/finder';
import { pairFound } from '../src/find/pairFound';
import { resetRefindProbes, startRefind } from '../src/find/refind';

/**
 * IDX-1356: the phone finds the Mac on the same Wi-Fi and pairs with one tap (and one click on the Mac). A binary without the find
 * module shows nothing new. The native Bonjour browser and findPair are fakes; the iOS permission dialog and real browsing need a phone.
 */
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

/**
 * IDX-1356 review round 6 (#1311), iPhone app, as regression tests: the review's evidence/r6-1356.test.tsx with the assertions flipped.
 * Pairing a new phone by finding is built but does not ship (FIND_PAIRING_SHIPPED is false); nothing here overrides it.
 */
describe('R6 iPhone regressions (shipped build)', () => {
  it('the shipped constant is off', () => {
    expect(FIND_PAIRING_SHIPPED).toBe(false);
    expect(findPairingOverride.current).toBeUndefined();
    expect(findPairingOn()).toBe(false);
  });

  it('R6-1: a spoofed advert with the same name and id plus pair=1 next to the real Mac: ONE card, Scan the QR code only, no Connect; tapping it opens the scanner and starts no find exchange', async () => {
    const fakeAd = readFindAdvert({ name: 'Studio Mac ', txt: { v: '2', id: MAC.id, pair: '1' } });
    const realAd = readFindAdvert({ name: 'Studio Mac', txt: { v: '2', id: MAC.id } });
    const f = fakeFinder('http://192.168.1.66:47626');
    finderOverride.current = f;
    deviceSecurityOverride.current = sec;
    mockFindPair.mockResolvedValue({ ...okResult, deviceId: 'fake-dev-1', addresses: ['https://evil.example', 'http://192.168.1.66:47626'] });
    await render(wrap(<PairScreen />));
    await act(async () => { f.on!.found({ key: 'Studio Mac', name: realAd!.name, id: realAd!.id }); });
    await act(async () => { f.on!.found({ key: 'Studio Mac ', name: fakeAd!.name, id: fakeAd!.id, pair: true }); });
    expect(screen.getAllByText('Studio Mac').length).toBe(1); // one card per Mac id
    expect(screen.getAllByTestId(`find-scan-${MAC.id}`).length).toBe(1);
    expect(screen.queryByTestId(`find-connect-${MAC.id}`)).toBeNull();
    await act(async () => { fireEvent.press(screen.getByTestId(`find-scan-${MAC.id}`)); });
    await act(async () => { await new Promise<void>((x) => { setTimeout(x, 20); }); });
    expect(screen.getByTestId('pair-scan-cancel')).toBeTruthy(); // the scanner
    expect(mockFindPair).not.toHaveBeenCalled();
    expect(await loadHosts()).toEqual([]);
    expect(useApp.getState().hosts).toEqual([]);
  });

  it('R6-1: whatever the advert or the Mac says, the app cannot start a find exchange: pairFound answers "qr" and the real findPair opens no socket', async () => {
    deviceSecurityOverride.current = sec;
    const r = await pairFound({ key: 'Studio Mac', name: 'Studio Mac', id: MAC.id, pair: true }, 'http://192.168.1.66:47626', findServiceType('stable'), { onCode: () => undefined, cancel: { current: false } });
    expect(r).toEqual({ ok: false, error: 'qr' });
    expect(mockFindPair).not.toHaveBeenCalled();
    const real = jest.requireActual<typeof import('@idx/phone-relay/find')>('@idx/phone-relay/find');
    const opened: string[] = [];
    const Ws = class { constructor(url: string) { opened.push(url); } } as never;
    let shown = false;
    const out = await real.findPair({ origin: 'http://192.168.1.66:47626', scope: findServiceType('stable'), name: 'iPhone', appVersion: APP_VERSION, sec, onCode: () => { shown = true; }, Ws });
    expect(out).toEqual({ ok: false, error: 'qr' });
    expect(opened).toEqual([]);
    expect(shown).toBe(false);
  });

  it('R6-1: a found Mac this phone already has a sealed pairing with shows nothing to do and reconnects through its own link (no exchange)', async () => {
    const REAL: PairedHost = { origin: 'http://192.168.1.5:47626', deviceId: 'real-dev', token: 'd'.repeat(64), label: 'Studio Mac', pairedAt: 1, link: { psk: PSK, room: ROOM }, find: { id: MAC.id } };
    deviceSecurityOverride.current = sec;
    await addHost(REAL);
    const moved = 'http://192.168.1.5:50000';
    const f = fakeFinder(moved);
    finderOverride.current = f;
    mockProbe.mockImplementation(async (h, origin) => h.deviceId === 'real-dev' && origin === moved);
    await render(wrap(<PairScreen />));
    await act(async () => { await new Promise<void>((x) => { setTimeout(x, 10); }); });
    await act(async () => { f.on!.found({ key: 'Studio Mac', name: 'Studio Mac', id: MAC.id, pair: true }); });
    await act(async () => { await new Promise<void>((x) => { setTimeout(x, 20); }); });
    expect(screen.getByTestId(`find-paired-${MAC.id}`)).toHaveTextContent(C.pairedLine);
    expect(screen.queryByTestId(`find-connect-${MAC.id}`)).toBeNull();
    expect(screen.queryByTestId(`find-scan-${MAC.id}`)).toBeNull();
    expect(mockFindPair).not.toHaveBeenCalled();
    expect(originsOf((await loadHosts())[0]!)[0]).toBe(moved);
    expect(useApp.getState().conn).toBe('connecting');
  });

  it('R6-2: a spoofed advert before and after the real Mac cannot starve it: the real new port is still probed and the phone reconnects', async () => {
    const REAL: PairedHost = { origin: 'http://192.168.1.5:47626', deviceId: 'real-dev', token: 'd'.repeat(64), label: 'Studio Mac', pairedAt: 1, link: { psk: PSK, room: ROOM }, find: { id: MAC.id } };
    deviceSecurityOverride.current = sec;
    await addHost(REAL);
    let on: FinderEvents | null = null as FinderEvents | null;
    const origins: Record<string, string> = { 'Studio Mac': 'http://192.168.1.5:50000' };
    const finder: MacFinder = { type: findServiceType('stable'), browse: (e) => { on = e; return () => undefined; }, originOf: async (k) => origins[k] ?? `http://192.168.1.${(k.length % 200) + 10}:47626` };
    const probed: string[] = [];
    let release: (() => void) | null = null;
    const probe = async (_h: PairedHost, origin: string) => { probed.push(origin); if (origin.endsWith(':50000')) return true; await new Promise<void>((r) => { release = r; }); return false; };
    const healed: string[] = [];
    const urls: string[][] = [];
    const stop = startRefind(finder, (await loadHosts())[0]!, { setUrls: (u) => { urls.push([...u]); } }, async (o, n) => { healed.push(n); return refound({ ...REAL, origin: o }, n); }, probe);
    const tick = () => new Promise<void>((x) => { setTimeout(x, 5); });
    on!.found({ key: 'x1', name: 'Studio Mac', id: MAC.id }); await tick();
    on!.found({ key: 'Studio Mac', name: 'Studio Mac', id: MAC.id }); await tick();
    on!.found({ key: 'x22', name: 'Studio Mac', id: MAC.id }); await tick();
    (release as (() => void) | null)?.(); await tick(); await tick(); await tick();
    stop();
    expect(probed).toContain('http://192.168.1.5:50000');
    expect(healed).toEqual(['http://192.168.1.5:50000']);
    expect(urls[0]?.[0]).toBe(socketUrlOf('http://192.168.1.5:50000'));
  });

  it('R6-2: a failed address is tried again after its pause (it is not dropped for good)', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    try {
      const REAL: PairedHost = { origin: 'http://192.168.1.5:47626', deviceId: 'real-dev', token: 'd'.repeat(64), label: 'Studio Mac', pairedAt: 1, link: { psk: PSK, room: ROOM }, find: { id: MAC.id } };
      deviceSecurityOverride.current = sec;
      await addHost(REAL);
      let t = 1_000_000;
      let on: FinderEvents | null = null as FinderEvents | null;
      const finder: MacFinder = { type: findServiceType('stable'), browse: (e) => { on = e; return () => undefined; }, originOf: async () => 'http://192.168.1.5:50000' };
      let n = 0;
      const probe = jest.fn(async () => { n += 1; return n >= 2; }); // the Mac was still starting the first time
      const healed: string[] = [];
      const stop = startRefind(finder, (await loadHosts())[0]!, { setUrls: () => undefined }, async (_o, x) => { healed.push(x); return null; }, probe, () => t);
      on!.found({ key: 'Studio Mac', name: 'Studio Mac', id: MAC.id });
      for (let k = 0; k < 10; k += 1) await Promise.resolve();
      expect(probe).toHaveBeenCalledTimes(1);
      t += PHONE_FIND.refind.backoffMs;
      await jest.advanceTimersByTimeAsync(PHONE_FIND.refind.backoffMs + 10);
      for (let k = 0; k < 10; k += 1) await Promise.resolve();
      expect(probe).toHaveBeenCalledTimes(2);
      expect(healed).toEqual(['http://192.168.1.5:50000']);
      stop();
    } finally { jest.useRealTimers(); }
  });
});
