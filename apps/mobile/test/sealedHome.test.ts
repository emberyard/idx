import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { p256 } from '@noble/curves/nist.js';
import { randomBytes } from '@noble/hashes/utils.js';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItemAsync: jest.fn(async (k: string) => mockStore.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => { mockStore.set(k, v); }),
  deleteItemAsync: jest.fn(async (k: string) => { mockStore.delete(k); }),
}));

// eslint-disable-next-line import/first -- after the mock
import { Connection, parsePairingUrl, type Negotiated } from '@idx/phone-core';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_LINK } from '@idx/protocol/config-phone-link';
import { PHONE_REMOTE } from '@idx/protocol/config';
// The Mac's own challenge code.
import { issueStepUp } from '@idx/link';
import { APP_VERSION } from '../src/appInfo';
import { addHost, loadHosts, type PairedHost } from '../src/hosts';
import { connect, pair, secureAfterHello, type PhoneConnection } from '../src/net';
import { deviceSecurity, deviceSecurityOverride, type DeviceSecurity } from '../src/secure/device';

/**
 * IDX-1347: the iPhone app's side of the sealed home Wi-Fi path, by capability. A binary without the native parts (every released one)
 * behaves exactly as before; one with them never sends its token unsealed to a home address once it has its sealed secret.
 */

const TOKEN = 'c'.repeat(64);
const LINK = { psk: 'A'.repeat(43), room: 'ab'.repeat(16) };
const home = 'http://192.168.1.4:47624';
const ts = 'https://studio.tail1.ts.net';
const host = (over: Partial<PairedHost> = {}): PairedHost => ({ origin: home, deviceId: 'dev1', token: TOKEN, label: '192.168.1.4:47624', pairedAt: 1, addresses: [ts], ...over });

const b64 = (b: Uint8Array): string => {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i]! << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    out += A[(n >> 18) & 63]! + A[(n >> 12) & 63]! + (i + 1 < b.length ? A[(n >> 6) & 63]! : '=') + (i + 2 < b.length ? A[n & 63]! : '=');
  }
  return out;
};

function softwareKey(): DeviceSecurity & { signed: number } {
  const secret = p256.utils.randomSecretKey();
  const pub = b64(p256.getPublicKey(secret, false));
  const k = {
    secureEnclave: false, signed: 0,
    random: (n: number) => randomBytes(n),
    publicKey: async () => pub,
    sign: async (m: Uint8Array) => { k.signed += 1; return p256.sign(m, secret, { prehash: true, format: 'der' }); },
  };
  return k;
}

/** Every socket the app opens: its URL and the options (the bearer header rides there). */
const opened: Array<{ url: string; opts: unknown; args: number }> = [];
class FakeWs {
  readyState = 0;
  binaryType = 'blob';
  constructor(public url: string, _p?: unknown, opts?: unknown) { opened.push({ url, opts, args: arguments.length }); }
  send() { /* never answered */ }
  close() { this.readyState = 3; }
  addEventListener() { /* no events */ }
}
const origWs = globalThis.WebSocket;
const origFetch = globalThis.fetch;
beforeEach(() => { opened.length = 0; mockStore.clear(); (globalThis as { WebSocket: unknown }).WebSocket = FakeWs; });
afterEach(() => { (globalThis as { WebSocket: unknown }).WebSocket = origWs; globalThis.fetch = origFetch; deviceSecurityOverride.current = undefined; jest.restoreAllMocks(); });

const firstSocket = (h: PairedHost): { url: string; opts: unknown; args: number } => {
  opened.length = 0;
  const c = connect(h);
  c.start();
  c.stop();
  return opened[0]!;
};

describe('a binary without the native parts (every released app) behaves as on dev', () => {
  it('has no device security in the test runtime (no native module), so detection is off by itself', () => {
    expect(deviceSecurity()).toBeNull();
  });

  it('uses the plain socket with the bearer for home, even if a sealed secret were stored', () => {
    deviceSecurityOverride.current = null;
    const s = firstSocket(host({ link: LINK }));
    expect(s.url).toBe(`ws://192.168.1.4:47624/ws`);
    expect(s.opts).toEqual({ headers: { Authorization: `Bearer ${TOKEN}` } });
  });

  it('pairs from a new Mac\'s QR (with the sealed secret) by the plain POST, body exactly as before', async () => {
    deviceSecurityOverride.current = null;
    const seen: Array<{ url: string; body?: string }> = [];
    globalThis.fetch = jest.fn(async (url: unknown, init?: RequestInit) => {
      seen.push({ url: String(url), ...(init?.body ? { body: String(init.body) } : {}) });
      const info = { app: 'idx', hostVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: [PHONE_LINK.feature], pairing: { native: true }, link: { path: PHONE_LINK.path, room: LINK.room } };
      const json = String(url).endsWith('/api/info') ? info : { ok: true, token: TOKEN, deviceId: 'dev1' };
      return { status: 200, json: async () => json, clone() { return this; } } as unknown as Response;
    }) as typeof fetch;
    const t = parsePairingUrl(`${home}/pair?${PHONE_LINK.qrParam}=${'B'.repeat(43)}#ABCD2345`)!;
    expect(t.link).toBe('B'.repeat(43));
    const r = await pair(t, 'iPhone');
    expect(r).toMatchObject({ ok: true, host: { token: TOKEN } });
    expect(r.ok && r.host.link).toBeFalsy();
    expect(JSON.parse(seen[1]!.body!)).toEqual({ code: 'ABCD2345', name: 'iPhone', client: PHONE_REMOTE.native.pairClient, appVersion: APP_VERSION, protocol: PHONE_COMPAT.protocol, features: PHONE_COMPAT.features.map((f) => f.id) });
    expect(opened).toEqual([]);
  });
});

describe('a binary with the native parts', () => {
  it('reaches a home address only through the seal (no header at all) and Tailscale as before', () => {
    deviceSecurityOverride.current = softwareKey();
    const s = firstSocket(host({ link: LINK }));
    expect(s.url).toBe(`ws://192.168.1.4:47624${PHONE_LINK.path}`);
    expect(s.args).toBe(1);
    const t = firstSocket(host({ origin: ts, addresses: [], link: LINK }));
    expect(t.url).toBe('wss://studio.tail1.ts.net/ws');
    expect(t.opts).toEqual({ headers: { Authorization: `Bearer ${TOKEN}` } });
  });

  it('without a sealed secret yet (an old Mac, or not fetched), home stays plain as before', () => {
    deviceSecurityOverride.current = softwareKey();
    expect(firstSocket(host()).url).toBe('ws://192.168.1.4:47624/ws');
  });

  it('never asks a sealed home address with the token in the clear when checking whether it is still paired', async () => {
    deviceSecurityOverride.current = softwareKey();
    const asked: Array<{ url: string; headers: unknown }> = [];
    globalThis.fetch = jest.fn(async (url: unknown, init?: RequestInit) => { asked.push({ url: String(url), headers: init?.headers }); throw new Error('offline'); }) as typeof fetch;
    const c = connect(host({ link: LINK, addresses: ['http://mac.local:47624', ts] }));
    const probe = (c as unknown as { probePaired: () => Promise<boolean> }).probePaired;
    await expect(probe()).rejects.toThrow('unreachable');
    expect(asked.map((a) => a.url)).toEqual([`${ts}/`]);
  });

  it('pairs inside the seal when the QR carries the secret and the Mac has the sealed path: the code is never POSTed', async () => {
    deviceSecurityOverride.current = softwareKey();
    const urls: string[] = [];
    globalThis.fetch = jest.fn(async (url: unknown) => {
      urls.push(String(url));
      const info = { app: 'idx', hostVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: [PHONE_LINK.feature], pairing: { native: true }, link: { path: PHONE_LINK.path, room: LINK.room } };
      return { status: 200, json: async () => info, clone() { return this; } } as unknown as Response;
    }) as typeof fetch;
    const t = parsePairingUrl(`${home}/pair?${PHONE_LINK.qrParam}=${'B'.repeat(43)}#ABCD2345`)!;
    const r = await pair(t, 'iPhone'); // the fake socket never answers: the seal times out, and nothing falls back to plain
    expect(r).toEqual({ ok: false, error: 'failed' });
    expect(urls).toEqual([`${home}/api/info`]);
    expect(opened.map((o) => o.url)).toEqual([`ws://192.168.1.4:47624${PHONE_LINK.path}`]);
  }, 20_000);

  it('against a Mac on the current release (no sealed path) pairs by the plain POST as before, adding only its public key', async () => {
    const sec = softwareKey();
    deviceSecurityOverride.current = sec;
    const bodies: string[] = [];
    globalThis.fetch = jest.fn(async (url: unknown, init?: RequestInit) => {
      if (init?.body) bodies.push(String(init.body));
      const json = String(url).endsWith('/api/info') ? { app: 'idx', hostVersion: '0.1.88', protocol: PHONE_COMPAT.protocol, features: ['chat.core'], pairing: { native: true } } : { ok: true, token: TOKEN, deviceId: 'dev1' };
      return { status: 200, json: async () => json, clone() { return this; } } as unknown as Response;
    }) as typeof fetch;
    const r = await pair(parsePairingUrl(`${home}/pair#ABCD2345`)!, 'iPhone');
    expect(r.ok && r.host.stepUp).toBeFalsy(); // that Mac did not take the key, so Bypass stays on today's rule
    expect(JSON.parse(bodies[0]!)).toMatchObject({ code: 'ABCD2345', stepUpKey: await sec.publicKey() });
  });
});

describe('after the handshake (no prompt, nothing shown)', () => {
  const negotiated = (features: string[]): Negotiated => ({ source: 'hello', hostVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: new Set(features), phoneMin: null, phoneLatest: null, verdict: 'ok' });
  const fakeConn = (h: PairedHost, activeUrl: string, answer: (m: string, p: unknown) => unknown) => {
    const calls: Array<{ m: string; p: unknown }> = [];
    const c = { secure: { host: h, unpaired: false }, activeUrl, call: async (m: string, p: unknown) => { calls.push({ m, p }); return answer(m, p); } };
    return { c: c as unknown as PhoneConnection, calls };
  };

  it('(e) an already paired phone registers its key once and fetches its sealed secret only over Tailscale', async () => {
    deviceSecurityOverride.current = softwareKey();
    await addHost(host());
    const f = fakeConn(host(), 'wss://studio.tail1.ts.net/ws', (m) => (m === 'phone.stepUp.register' ? { ok: true, macId: 'mac-id' } : { psk: LINK.psk, room: LINK.room }));
    await secureAfterHello(f.c, negotiated([PHONE_LINK.feature, 'bypass.stepup']));
    expect(f.calls.map((x) => x.m)).toEqual(['phone.stepUp.register', 'phone.link.enroll']);
    expect((await loadHosts())[0]).toMatchObject({ link: LINK, stepUp: { macId: 'mac-id' }, token: TOKEN });
    expect(f.c.secure.host.link).toEqual(LINK);
    // Next connect: nothing more to do.
    await secureAfterHello(f.c, negotiated([PHONE_LINK.feature, 'bypass.stepup']));
    expect(f.calls).toHaveLength(2);
  });

  it('on plain home Wi-Fi it may register the key but never asks for the sealed secret', async () => {
    deviceSecurityOverride.current = softwareKey();
    await addHost(host());
    const f = fakeConn(host(), 'ws://192.168.1.4:47624/ws', () => ({ ok: true, macId: 'mac-id' }));
    await secureAfterHello(f.c, negotiated([PHONE_LINK.feature, 'bypass.stepup']));
    expect(f.calls.map((x) => x.m)).toEqual(['phone.stepUp.register']);
  });

  it('(d) a Mac on the current release (no sealed path) is never called with the new methods; a binary without the parts calls nothing', async () => {
    deviceSecurityOverride.current = softwareKey();
    const f = fakeConn(host(), 'wss://studio.tail1.ts.net/ws', () => ({}));
    await secureAfterHello(f.c, negotiated(['chat.core', 'bypass.stepup']));
    expect(f.calls).toEqual([]);
    deviceSecurityOverride.current = null;
    await secureAfterHello(f.c, negotiated([PHONE_LINK.feature, 'bypass.stepup']));
    expect(f.calls).toEqual([]);
  });

  it('a Mac that went back to an older IDX (answering over Tailscale) makes the phone forget its sealed secret', async () => {
    deviceSecurityOverride.current = softwareKey();
    await addHost(host({ link: LINK }));
    const f = fakeConn(host({ link: LINK }), 'wss://studio.tail1.ts.net/ws', () => ({}));
    await secureAfterHello(f.c, negotiated(['chat.core']));
    expect((await loadHosts())[0]!.link).toBeUndefined();
    expect(f.c.secure.host.link).toBeUndefined();
  });
});

describe('Run without asking: the step-up is signed silently', () => {
  it('adds the signed proof to the same call the screen sends, only for a phone with a key on a Mac that has step-up', async () => {
    const sec = softwareKey();
    deviceSecurityOverride.current = sec;
    const c = connect(host({ stepUp: { macId: 'abcdefghijklmnopqrstuvwxyz234567' } }));
    c.compat = { source: 'hello', hostVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: new Set(['bypass.stepup']), phoneMin: null, phoneLatest: null, verdict: 'ok' };
    const sent: Array<{ m: string; p: Record<string, unknown> }> = [];
    jest.spyOn(Connection.prototype, 'call').mockImplementation(async (m: string, p: unknown) => {
      sent.push({ m, p: p as Record<string, unknown> });
      if (m === 'phone.stepUp.start') {
        const text = 'Run without asking: this chat (setMode chat-1)';
        const ch = issueStepUp({ macId: 'abcdefghijklmnopqrstuvwxyz234567', deviceId: 'dev1', permissionId: 'setMode-chat-1', decision: 'bypass', actionText: text, now: Date.now() });
        return { id: 'c1', message: b64(ch.message), actionText: text, expiresAtSec: ch.expiresAtSec, macId: ch.macId } as never;
      }
      return { permissionMode: 'bypass' } as never;
    });
    await c.call('session.setMode', { id: 'chat-1', mode: 'bypass', confirmBypass: true } as never);
    expect(sent.map((x) => x.m)).toEqual(['phone.stepUp.start', 'session.setMode']);
    expect(sent[1]!.p).toMatchObject({ id: 'chat-1', mode: 'bypass', confirmBypass: true, stepUp: { id: 'c1' } });
    expect(sec.signed).toBe(1);
    // Any other call is untouched.
    sent.length = 0;
    await c.call('session.setMode', { id: 'chat-1', mode: 'plan' } as never);
    expect(sent).toEqual([{ m: 'session.setMode', p: { id: 'chat-1', mode: 'plan' } }]);
  });

  it('a phone without a key, or a Mac without step-up, sends the call exactly as before', async () => {
    deviceSecurityOverride.current = softwareKey();
    const spy = jest.spyOn(Connection.prototype, 'call').mockImplementation(async () => ({}) as never);
    const noKey = connect(host());
    noKey.compat = { source: 'hello', hostVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: new Set(['bypass.stepup']), phoneMin: null, phoneLatest: null, verdict: 'ok' };
    await noKey.call('session.setMode', { id: 'chat-1', mode: 'bypass', confirmBypass: true } as never);
    const oldMac = connect(host({ stepUp: { macId: 'abcdefghijklmnopqrstuvwxyz234567' } }));
    oldMac.compat = { source: 'hello', hostVersion: '0.1.88', protocol: PHONE_COMPAT.protocol, features: new Set(['bypass.phone']), phoneMin: null, phoneLatest: null, verdict: 'ok' };
    await oldMac.call('session.setMode', { id: 'chat-1', mode: 'bypass', confirmBypass: true } as never);
    expect(spy.mock.calls.map((x) => [x[0], x[1]])).toEqual([
      ['session.setMode', { id: 'chat-1', mode: 'bypass', confirmBypass: true }],
      ['session.setMode', { id: 'chat-1', mode: 'bypass', confirmBypass: true }],
    ]);
  });
});
