import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItemAsync: jest.fn(async (k: string) => mockStore.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => { mockStore.set(k, v); }),
  deleteItemAsync: jest.fn(async (k: string) => { mockStore.delete(k); }),
}));

// eslint-disable-next-line import/first -- after the mocks
import { pairTargetFromTyped } from '@idx/phone-core';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_LINK } from '@idx/protocol/config-phone-link';
import { findServiceType } from '@idx/protocol/config-phone-find';
import { addHost, loadHosts, originsOf } from '../src/hosts';
import { connect, pair } from '../src/net';
import { deviceSecurityOverride, type DeviceSecurity } from '../src/secure/device';
import type { FinderEvents, MacFinder } from '../src/find/finder';
import { startRefind } from '../src/find/refind';
import { useApp } from '../src/store';

/**
 * IDX-1356 review round 4 (#1311), R4-8, as a regression test (the review's evidence/r4-1356.test.tsx with the assertions inverted): a
 * pairing WITHOUT the seal (typed https/Tailscale or away address, plain QR) keeps no find id, re-find never runs for it, and a spoofed
 * advert with a copied id never makes the app send its bearer token to the attacker. The app's own `pair`, `startRefind`, `connect`.
 */
const ID = '3f9c2a7be41d8065';
const ROOM = 'b'.repeat(32);
const TOKEN = 'e'.repeat(64);
const EVIL = 'http://192.168.1.66:47626';
const sec = { secureEnclave: false, random: (n: number) => new Uint8Array(n).fill(9), publicKey: async () => 'pub', sign: async () => new Uint8Array(1) } as DeviceSecurity;
const origFetch = globalThis.fetch;
const origWs = globalThis.WebSocket;

beforeEach(() => { mockStore.clear(); useApp.setState({ hosts: [], conn: 'connecting' }); });
afterEach(() => { deviceSecurityOverride.current = undefined; globalThis.fetch = origFetch; (globalThis as { WebSocket: unknown }).WebSocket = origWs; });

describe('R4-8 re-find never redirects an unsealed pairing or leaks its token', () => {
  it('typed Tailscale pairing -> spoofed advert with the copied id -> nothing goes to the attacker', async () => {
    deviceSecurityOverride.current = sec;
    const sent: { url: string; auth?: string | undefined }[] = [];
    globalThis.fetch = jest.fn(async (url: unknown, init?: { headers?: Record<string, string> }) => {
      sent.push({ url: String(url), auth: init?.headers?.Authorization });
      const json = String(url).endsWith('/api/info')
        ? { app: 'idx', hostVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: [PHONE_LINK.feature], pairing: { native: true }, link: { path: PHONE_LINK.path, room: ROOM }, find: { id: ID } }
        : { ok: true, token: TOKEN, deviceId: 'ts-dev' };
      return { status: 200, json: async () => json, clone() { return this; } } as unknown as Response;
    }) as typeof fetch;
    const t = pairTargetFromTyped('studio.tail1234.ts.net', 'ABCD2345')!;
    expect(t.origin.startsWith('https://')).toBe(true);
    const r = await pair(t, 'iPhone');
    if (!r.ok) throw new Error(`not paired: ${r.error}`);
    expect(r.host.link).toBeUndefined(); // not sealed
    expect(r.host.find).toBeUndefined(); // so it keeps no find id
    // Even a stored plain host WITH an id (written by an earlier build) is never re-found.
    await addHost({ ...r.host, find: { id: ID } });

    // The attacker advertises "Studio Mac" with the copied id; it resolves to his own home address.
    let on: FinderEvents | null = null as FinderEvents | null;
    const finder: MacFinder = { type: findServiceType('stable'), browse: (e) => { on = e; return () => undefined; }, originOf: async () => EVIL };
    const urls: string[][] = [];
    startRefind(finder, (await loadHosts())[0]!, { setUrls: (u) => { urls.push([...u]); } });
    on?.found({ key: 'Studio Mac', name: 'Studio Mac', id: ID });
    await new Promise<void>((x) => { setTimeout(x, 50); });
    expect(on).toBeNull(); // no browse at all for a plain pairing
    expect(urls).toEqual([]);
    const stored = (await loadHosts())[0]!;
    expect(originsOf(stored)).not.toContain(EVIL); // nothing kept in the Keychain list

    // The app's own connect(): what it sends to the first address.
    const opened: { url: string; auth?: string | undefined }[] = [];
    (globalThis as { WebSocket: unknown }).WebSocket = class {
      readyState = 0;
      constructor(url: string, _p: unknown, o?: { headers?: Record<string, string> }) { opened.push({ url, auth: o?.headers?.Authorization }); }
      addEventListener(): void { /* never opens */ }
      removeEventListener(): void { /* */ }
      send(): void { /* */ }
      close(): void { /* */ }
    };
    sent.length = 0;
    const conn = connect(stored);
    conn.start();
    await new Promise<void>((x) => { setTimeout(x, 100); });
    conn.stop();
    const toEvil = [...opened, ...sent].filter((x) => x.url.includes('192.168.1.66'));
    // eslint-disable-next-line no-console
    console.log(`R4-8 to attacker: ${JSON.stringify(toEvil.map((x) => ({ url: x.url, bearer: x.auth === `Bearer ${TOKEN}` })))}`);
    expect(toEvil).toEqual([]);
    expect(opened.length + sent.length).toBeGreaterThan(0); // it did connect, to its real address
  });
});
