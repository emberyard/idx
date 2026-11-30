import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItemAsync: jest.fn(async (k: string) => mockStore.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => { mockStore.set(k, v); }),
  deleteItemAsync: jest.fn(async (k: string) => { mockStore.delete(k); }),
}));

// eslint-disable-next-line import/first -- after the mock
import { originOfSocketUrl, socketUrlOf, type Connection } from '@idx/phone-core';
// eslint-disable-next-line import/first
import { PHONE_REMOTE } from '@idx/protocol/config';
// eslint-disable-next-line import/first
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
// eslint-disable-next-line import/first
import { decodeFrame, encodeResult } from '@idx/protocol/rpc';
// eslint-disable-next-line import/first
import { connect, learnAddresses, pair } from '../src/net';
// eslint-disable-next-line import/first
import { addHost, loadHosts, originsOf, updateAddresses, type PairedHost } from '../src/hosts';

/**
 * IDX-1344: the iPhone app's own code (connect, learnAddresses, the Keychain) against a fake Mac and a fake network.
 * Paired at home on Wi-Fi; the Mac sends its addresses on connect; the owner leaves (home dies), comes back (home returns).
 */
const HOME = 'http://192.168.1.4:47624';
const LOCAL = 'http://studio.local:47624';
const TS = 'https://studio.tail1.ts.net';
const AWAY = 'https://mac.example.com';
const TOKEN = 'a'.repeat(64);
const up = new Set<string>();
const sockets: FakeWs[] = [];
let macAddresses: string[] | null = [HOME, LOCAL, TS, AWAY];

class FakeWs {
  readyState = 0;
  answers = true;
  private l: Record<string, Array<(e: unknown) => void>> = {};
  constructor(readonly url: string, _p: unknown, readonly opts: { headers: Record<string, string> }) {
    sockets.push(this);
    if (up.has(originOfSocketUrl(url))) setTimeout(() => { if (this.readyState === 0) { this.readyState = 1; this.emit('open', {}); } }, 20);
  }
  send(raw: string): void {
    const d = decodeFrame(raw);
    if (!d || d.kind !== 'request' || !this.answers || !up.has(originOfSocketUrl(this.url))) return;
    const { id, method } = d.frame;
    const hello = {
      hostVersion: '0.1.90', protocol: { ...PHONE_COMPAT.protocol }, features: PHONE_COMPAT.features.map((f) => f.id), methods: [...PHONE_REMOTE.methods],
      events: [...PHONE_REMOTE.events], deprecated: [], phoneMin: null, phoneLatest: null, ...(macAddresses ? { addresses: macAddresses } : {}),
    };
    const result = method === 'host.ping' ? { pong: true, ts: Date.now() } : method === 'host.hello' ? hello : null;
    if (result) setTimeout(() => this.emit('message', { data: encodeResult(id, result) }), 20);
  }
  close(): void { if (this.readyState === 3) return; this.readyState = 3; this.emit('close', {}); }
  addEventListener(t: string, f: (e: unknown) => void): void { (this.l[t] ??= []).push(f); }
  private emit(t: string, e: unknown): void { for (const f of this.l[t] ?? []) f(e); }
}

const realWs = globalThis.WebSocket;
const realFetch = globalThis.fetch;
const paired: PairedHost = { origin: HOME, deviceId: 'd', token: TOKEN, label: '192.168.1.4:47624', pairedAt: 1 };
const at = (c: Connection) => originOfSocketUrl(c.activeUrl);

/** The app's wiring (App.tsx useLive): every handshake hands the Mac's addresses to learnAddresses. */
function start(h: PairedHost): Connection {
  const c = connect(h);
  c.onCompat((n) => { void learnAddresses(c, h.origin, n.addresses); });
  c.start();
  return c;
}

beforeEach(() => {
  mockStore.clear();
  sockets.length = 0;
  up.clear();
  macAddresses = [HOME, LOCAL, TS, AWAY];
  globalThis.WebSocket = FakeWs as unknown as typeof WebSocket;
  globalThis.fetch = jest.fn(async () => ({ status: 200 }) as Response) as typeof fetch;
});
afterEach(() => {
  jest.useRealTimers();
  globalThis.WebSocket = realWs;
  globalThis.fetch = realFetch;
});

describe('IDX-1344 phone follows you (the iPhone app code)', () => {
  it('simulated run, fake clock: home dies -> Tailscale, home returns -> home, no re-pair, nothing to tap', async () => {
    jest.useFakeTimers();
    const step = async (ok: () => boolean, max: number): Promise<number> => {
      const t0 = Date.now();
      while (!ok() && Date.now() - t0 < max) await jest.advanceTimersByTimeAsync(50);
      return Date.now() - t0;
    };
    await addHost(paired);
    up.add(HOME).add(TS);
    const c = start(paired);
    await step(() => c.state === 'online', 2000);
    expect(at(c)).toBe(HOME);
    // The Mac told the phone its addresses on this connect; they are in the Keychain and on the live connection.
    await step(() => c.addresses.length > 1, 1000);
    const stored = (await loadHosts())[0]!;
    expect(stored.addresses).toEqual([HOME, LOCAL, TS, AWAY]);
    expect(stored.token).toBe(TOKEN);
    expect(c.addresses.map(originOfSocketUrl)).toEqual([HOME, LOCAL, TS, AWAY]);

    // Leaves home: Wi-Fi is gone (home and .local hang), the open socket drops.
    up.delete(HOME);
    const t0 = Date.now();
    sockets.find((s) => originOfSocketUrl(s.url) === HOME && s.readyState === 1)!.close();
    const failover = await step(() => c.state === 'online' && at(c) === TS, 15_000);
    expect(at(c)).toBe(TS);
    // home and .local each get the short home window, then Tailscale opens.
    expect(Date.now() - t0).toBeLessThanOrEqual(2 * PHONE_REMOTE.app.homeTryMs + 1000);
    // The device token rides every socket as a header, never in the address.
    expect(sockets.every((s) => s.opts.headers.Authorization === `Bearer ${TOKEN}` && !s.url.includes(TOKEN))).toBe(true);

    // Home again: the background check moves the phone back.
    up.add(HOME);
    const back = await step(() => at(c) === HOME, PHONE_REMOTE.app.betterEveryMs + 10_000);
    expect(at(c)).toBe(HOME);
    expect(c.state).toBe('online');
    console.log(`IDX-1344 app simulated: fail-over ${failover} ms, back home ${back} ms (fake clock)`);
    c.stop();
  });

  it('real clock: measured fail-over time from home to Tailscale', async () => {
    await addHost({ ...paired, addresses: [TS], addressesAt: 1 });
    up.add(HOME).add(TS);
    const c = connect({ ...paired, addresses: [TS], addressesAt: 1 });
    c.start();
    const wait = async (ok: () => boolean, max: number) => { const t0 = Date.now(); while (!ok() && Date.now() - t0 < max) await new Promise<void>((r) => { setTimeout(() => r(), 10); }); return Date.now() - t0; };
    await wait(() => c.state === 'online', 2000);
    expect(at(c)).toBe(HOME);
    up.delete(HOME);
    sockets.find((s) => originOfSocketUrl(s.url) === HOME && s.readyState === 1)!.close();
    const ms = await wait(() => c.state === 'online' && at(c) === TS, 8000);
    expect(at(c)).toBe(TS);
    expect(ms).toBeLessThan(PHONE_REMOTE.app.homeTryMs + 1500);
    console.log(`IDX-1344 app measured (real clock): fail-over home -> Tailscale ${ms} ms`);
    c.stop();
  }, 15_000);

  it('a Mac on the current release (no addresses in hello): the pairing list stays, nothing is written', async () => {
    jest.useFakeTimers();
    macAddresses = null;
    const h = { ...paired, addresses: [AWAY] };
    await addHost(h);
    const before = mockStore.get(PHONE_REMOTE.native.secureKeys.hosts);
    up.add(HOME);
    const c = start(h);
    for (let i = 0; i < 40 && c.state !== 'online'; i += 1) await jest.advanceTimersByTimeAsync(50);
    await jest.advanceTimersByTimeAsync(200);
    expect(c.state).toBe('online');
    expect(mockStore.get(PHONE_REMOTE.native.secureKeys.hosts)).toBe(before);
    expect(c.addresses.map(originOfSocketUrl)).toEqual([HOME, AWAY]);
    c.stop();
  });

  it('the same list on the next connect is not written again; a changed one is', async () => {
    await addHost(paired);
    expect(await updateAddresses(HOME, [LOCAL, TS], 10)).not.toBeNull();
    expect(await updateAddresses(HOME, [LOCAL, TS], 20)).toBeNull();
    expect((await updateAddresses(HOME, [HOME, LOCAL, TS, AWAY, 'http://evil.example.com', 7], 30))?.addresses).toEqual([HOME, LOCAL, TS, AWAY]);
    expect(await updateAddresses('https://other.ts.net', [TS])).toBeNull();
  });

  it('the Mac home IP changed: the Mac\'s current home addresses come before the stale pairing address', () => {
    const h: PairedHost = { ...paired, addresses: ['http://192.168.1.9:47624', LOCAL, TS], addressesAt: 5 };
    expect(originsOf(h)).toEqual(['http://192.168.1.9:47624', LOCAL, HOME, TS]);
    // Before the Mac ever sent a list (an older Mac): exactly as before.
    expect(originsOf({ ...paired, addresses: [TS] })).toEqual([HOME, TS]);
  });

  it('pairing on a new Mac keeps .local and the Tailscale name; an old Keychain entry (no addressesAt) still loads', async () => {
    globalThis.fetch = jest.fn(async (url: unknown) => String(url).endsWith('/api/info')
      ? ({ status: 401, json: async () => ({}) } as Response)
      : ({ status: 200, json: async () => ({ ok: true, token: TOKEN, deviceId: 'd', addresses: [HOME, LOCAL, TS, AWAY] }) } as Response)) as typeof fetch;
    const r = await pair({ origin: HOME, code: 'ABCD2345' }, 'iPhone');
    expect(r.ok && r.host.addresses).toEqual([LOCAL, TS, AWAY]);
    mockStore.set(PHONE_REMOTE.native.secureKeys.hosts, JSON.stringify([{ ...paired, addresses: [TS] }]));
    expect(await loadHosts()).toEqual([{ ...paired, addresses: [TS] }]);
    expect(socketUrlOf(LOCAL)).toBe('ws://studio.local:47624/ws');
  });
});
