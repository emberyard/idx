import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';

const mockStore = new Map<string, string>();
const mockWrites: string[] = [];
const mockFailWrites = { n: 0 };
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItemAsync: jest.fn(async (k: string) => mockStore.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => {
    if (mockFailWrites.n > 0) { mockFailWrites.n -= 1; throw new Error('keychain'); }
    mockWrites.push(k); mockStore.set(k, v);
  }),
  deleteItemAsync: jest.fn(async (k: string) => { mockStore.delete(k); }),
}));
const mockFindPair = jest.fn<(opts: Record<string, unknown>) => Promise<unknown>>();
jest.mock('@idx/phone-relay/find', () => ({ findPair: (opts: Record<string, unknown>) => mockFindPair(opts) }));
const mockProbe = jest.fn<(h: { deviceId: string }, origin: string) => Promise<boolean>>(async () => false);
jest.mock('../src/find/probe', () => ({ linkOpensAt: (h: { deviceId: string }, origin: string) => mockProbe(h, origin) }));

// eslint-disable-next-line import/first -- after the mocks
import { findServiceType, PHONE_FIND } from '@idx/protocol/config-phone-find';
import { findPairingOverride } from '@idx/protocol/config-phone-find';
import { addHost, loadHosts, originsOf, type PairedHost } from '../src/hosts';
import { deviceSecurityOverride, type DeviceSecurity } from '../src/secure/device';
import type { FinderEvents, FoundMac, MacFinder } from '../src/find/finder';
import { pairFound } from '../src/find/pairFound';
import { resetRefindProbes, startRefind } from '../src/find/refind';

/**
 * IDX-1356 review round 5 (#1311), iPhone app side, as regression tests: the review's evidence/r5-1356.test.tsx with the assertions
 * inverted. Each attack or gap it showed must now fail.
 */
const ID = '3f9c2a7be41d8065';
const PSK = 'A'.repeat(43);
const sec = { secureEnclave: false, random: (n: number) => new Uint8Array(n).fill(9), publicKey: async () => 'pub', sign: async () => new Uint8Array(1) } as DeviceSecurity;
const REAL: PairedHost = { origin: 'http://192.168.1.5:47626', deviceId: 'real-dev', token: 'd'.repeat(64), label: 'Studio Mac', pairedAt: 1, link: { psk: PSK, room: 'b'.repeat(32) }, find: { id: ID } };
const FAKE_MAC: FoundMac = { key: 'Studio Mac (2)', name: 'Studio Mac', id: ID };
const EVIL = 'http://192.168.1.66:47626';

// These tests drive the find pairing itself, which is built but does not ship (FIND_PAIRING_SHIPPED): turned on here only.
beforeAll(() => { findPairingOverride.current = true; });
afterAll(() => { findPairingOverride.current = undefined; });
beforeEach(() => { mockStore.clear(); mockWrites.length = 0; mockFindPair.mockReset(); mockProbe.mockReset(); mockProbe.mockImplementation(async () => false); mockFailWrites.n = 0; resetRefindProbes(); deviceSecurityOverride.current = sec; });
afterEach(() => { deviceSecurityOverride.current = undefined; });

describe('R5 iPhone regressions', () => {
  it('R5-1: a fake Mac (copied advert id) that hands back the real pairing\'s device id is refused; the real entry stays', async () => {
    await addHost(REAL);
    let named: unknown = null;
    mockFindPair.mockImplementation(async (o) => {
      named = (o.replaces as { deviceId: string } | undefined)?.deviceId;
      // What the fake learned from the phone's replace message, sent back as its own (see the host test R5-fakeid).
      return { ok: true, token: 'a'.repeat(64), deviceId: named, addresses: ['https://evil.example'], psk: 'B'.repeat(43), room: 'c'.repeat(32), findId: ID, replaceProven: false };
    });
    const r = await pairFound(FAKE_MAC, EVIL, findServiceType('stable'), { onCode: () => undefined, cancel: { current: false } });
    expect(named).toBe('real-dev');
    expect(r).toEqual({ ok: false, error: 'failed' });
    const hosts = await loadHosts();
    expect(hosts.map((h) => h.deviceId)).toEqual(['real-dev']);
    expect(hosts[0]!.link?.psk).toBe(PSK);
  });

  it('R5-1: a fake at the real Mac\'s own address with a fresh id (on-path) never drops the real entry: same origin is not enough', async () => {
    await addHost(REAL);
    mockFindPair.mockImplementation(async () => ({ ok: true, token: 'a'.repeat(64), deviceId: 'fresh', addresses: [], psk: 'B'.repeat(43), room: 'c'.repeat(32), findId: ID, replaceProven: false }));
    const r = await pairFound({ key: 'Studio Mac', name: 'Studio Mac', id: ID }, REAL.origin, findServiceType('stable'), { onCode: () => undefined, cancel: { current: false } });
    if (!r.ok) throw new Error(r.error);
    expect(r.replaced).toBeUndefined();
    expect((await loadHosts()).some((h) => h.link?.psk === PSK)).toBe(true);
  });

  it('R5-fakeid control: with a fresh device id from the fake, the real entry stays (the PR\'s own claim holds only then)', async () => {
    await addHost(REAL);
    mockFindPair.mockImplementation(async () => ({ ok: true, token: 'a'.repeat(64), deviceId: 'fresh', addresses: [], psk: 'B'.repeat(43), room: 'c'.repeat(32), findId: ID, replaceProven: false }));
    const r = await pairFound(FAKE_MAC, EVIL, findServiceType('stable'), { onCode: () => undefined, cancel: { current: false } });
    if (!r.ok) throw new Error(r.error);
    expect(r.hosts.some((h) => h.link?.psk === PSK)).toBe(true);
    expect((await loadHosts()).some((h) => h.link?.psk === PSK)).toBe(true);
  });

  it('R5-4: on a proven re-pair, the new host is in the Keychain BEFORE its link is opened (the Mac ends the old pairing then); the old goes last', async () => {
    await addHost(REAL);
    mockWrites.length = 0;
    const order: string[] = [];
    mockProbe.mockImplementation(async (h) => { order.push(`probe:${h.deviceId}:writes=${mockWrites.length}`); return h.deviceId === 'new-dev'; });
    mockFindPair.mockImplementation(async () => ({ ok: true, token: 'a'.repeat(64), deviceId: 'new-dev', addresses: [], psk: 'B'.repeat(43), room: 'c'.repeat(32), findId: ID, replaceProven: true }));
    const r = await pairFound({ key: 'Studio Mac', name: 'Studio Mac', id: ID }, REAL.origin, findServiceType('stable'), { onCode: () => undefined, cancel: { current: false } });
    // eslint-disable-next-line no-console
    console.log(`R5-order ${order.join(' | ')} -> replaced=${r.ok ? r.replaced : '-'}`);
    expect(order.some((x) => x.startsWith('probe:new-dev:writes=') && x !== 'probe:new-dev:writes=0')).toBe(true);
    expect(r.ok && r.replaced).toBe('real-dev');
    expect((await loadHosts()).map((h) => h.deviceId)).toEqual(['new-dev']);
  });

  it('R5-4: a failure at any step leaves a working pairing (Keychain write fails: old kept, new link never opened; new link fails to open: both kept)', async () => {
    await addHost(REAL);
    mockFindPair.mockImplementation(async () => ({ ok: true, token: 'a'.repeat(64), deviceId: 'new-dev', addresses: [], psk: 'B'.repeat(43), room: 'c'.repeat(32), findId: ID, replaceProven: true }));
    const opened: string[] = [];
    mockProbe.mockImplementation(async (h) => { opened.push(h.deviceId); return false; });
    mockFailWrites.n = 1;
    await expect(pairFound({ key: 'Studio Mac', name: 'Studio Mac', id: ID }, REAL.origin, findServiceType('stable'), { onCode: () => undefined, cancel: { current: false } })).rejects.toThrow('keychain');
    expect(opened).not.toContain('new-dev'); // the Mac's old row was never ended
    expect((await loadHosts()).map((h) => h.deviceId)).toEqual(['real-dev']);
    const r = await pairFound({ key: 'Studio Mac', name: 'Studio Mac', id: ID }, REAL.origin, findServiceType('stable'), { onCode: () => undefined, cancel: { current: false } });
    expect(r.ok && r.replaced).toBeFalsy();
    expect((await loadHosts()).map((h) => h.deviceId)).toEqual(['new-dev', 'real-dev']);
  });

  it('R5-5: a spoofed advert with the copied id and many instance names (or flapping) gets at most the capped probes, one at a time', async () => {
    let inFlight = 0;
    let most = 0;
    mockProbe.mockImplementation(async () => { inFlight += 1; most = Math.max(most, inFlight); await new Promise<void>((x) => { setTimeout(x, 2); }); inFlight -= 1; return false; });
    await addHost(REAL);
    let on: FinderEvents | null = null as FinderEvents | null;
    const finder: MacFinder = { type: findServiceType('stable'), browse: (e) => { on = e; return () => undefined; }, originOf: async (k) => `http://192.168.1.${(k.length % 200) + 10}:47626` };
    const stop = startRefind(finder, (await loadHosts())[0]!, { setUrls: () => undefined });
    for (let i = 0; i < 200; i += 1) on!.found({ key: `Studio Mac ${'x'.repeat(i)}`, name: 'Studio Mac', id: ID });
    for (let i = 0; i < 50; i += 1) { on!.lost('Studio Mac '); on!.found({ key: 'Studio Mac ', name: 'Studio Mac', id: ID }); }
    await new Promise<void>((x) => { setTimeout(x, 100); });
    stop();
    // eslint-disable-next-line no-console
    console.log(`R5-5 probes started: ${mockProbe.mock.calls.length}`);
    expect(mockProbe.mock.calls.length).toBeGreaterThan(0);
    expect(mockProbe.mock.calls.length).toBeLessThanOrEqual(PHONE_FIND.refind.per10Min);
    expect(most).toBe(1);
    expect(originsOf((await loadHosts())[0]!)[0]).toBe(REAL.origin); // nothing redirected (the seal never opened)
  });

  it('R5-5: on a fake clock, failed probes back off (30 s, doubling) and never exceed the 10-minute cap', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    try {
      await addHost(REAL);
      let t = 1_000_000;
      let on: FinderEvents | null = null as FinderEvents | null;
      const finder: MacFinder = { type: findServiceType('stable'), browse: (e) => { on = e; return () => undefined; }, originOf: async () => EVIL };
      const at: number[] = [];
      const probe = jest.fn(async () => { at.push(t); return false; });
      const stop = startRefind(finder, (await loadHosts())[0]!, { setUrls: () => undefined }, async () => null, probe, () => t);
      for (let s = 0; s < 600; s += 5) {
        on?.lost('Studio Mac');
        on?.found({ key: 'Studio Mac', name: 'Studio Mac', id: ID });
        for (let k = 0; k < 5; k += 1) await Promise.resolve();
        t += 5000;
        await jest.advanceTimersByTimeAsync(5000);
      }
      stop();
      const inAnyWindow = Math.max(...at.map((x) => at.filter((y) => y >= x && y - x < PHONE_FIND.refind.windowMs).length));
      expect(inAnyWindow).toBeLessThanOrEqual(PHONE_FIND.refind.per10Min);
      expect(at.length).toBeGreaterThanOrEqual(3);
      expect(at[1]! - at[0]!).toBeGreaterThanOrEqual(PHONE_FIND.refind.backoffMs);
      expect(at[2]! - at[1]!).toBeGreaterThanOrEqual(PHONE_FIND.refind.backoffMs * 2);
    } finally { jest.useRealTimers(); }
  });
});
