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
import { Connection, parsePairingUrl } from '@idx/phone-core';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_LINK } from '@idx/protocol/config-phone-link';
import { PHONE_REMOTE } from '@idx/protocol/config';
// The Mac's own challenge code.
import { issueStepUp } from '@idx/link';
import { APP_VERSION } from '../src/appInfo';
import { addHost, loadHosts, type PairedHost } from '../src/hosts';
import { connect, pair, type PhoneConnection } from '../src/net';
import * as netModule from '../src/net';
import { methods as schemaMethods } from '@idx/protocol/schemas';
import { useApp } from '../src/store';
import * as linkClient from '@idx/phone-relay/link';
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
/** A socket that opens, receives the Mac's leg announcement, then closes without a handshake (the Mac no longer holds that secret). */
class RefusingWs {
  readyState = 0;
  binaryType = 'arraybuffer';
  private l = new Map<string, Array<(e: unknown) => void>>();
  constructor(public url: string) {
    opened.push({ url, opts: undefined, args: 1 });
    setTimeout(() => {
      this.readyState = 1;
      this.fire('open', {});
      // The Mac announces leg 1 (relay frame: version 1, kind HELLO = 2, u64 leg id, no payload).
      this.fire('message', { data: Uint8Array.of(1, 2, 0, 0, 0, 0, 0, 0, 0, 1).buffer });
    }, 0);
  }
  fire(t: string, e: unknown) { for (const f of this.l.get(t) ?? []) f(e); }
  send() { setTimeout(() => { this.readyState = 3; this.fire('close', {}); }, 0); }
  close() { this.readyState = 3; }
  addEventListener(t: string, f: (e: unknown) => void) { this.l.set(t, [...(this.l.get(t) ?? []), f]); }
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
    expect(JSON.parse(seen[1]!.body!)).toEqual({ code: 'ABCD2345', name: 'iPhone', client: PHONE_REMOTE.native.pairClient, appVersion: APP_VERSION, protocol: PHONE_COMPAT.protocol, features: PHONE_COMPAT.features.map((f) => f.id), device: expect.any(Object) });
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
    await expect(probe()).resolves.toBe(true); // no answer is not "removed" (ticket 1899)
    // Only the encrypted address is asked with the token; a plain address at most gets the public, token-free probe (for the hint).
    expect(asked.filter((a) => a.headers !== undefined).map((a) => a.url)).toEqual([`${ts}/`]);
    expect(asked.filter((a) => a.url.startsWith('http://')).every((a) => a.headers === undefined && a.url.endsWith(PHONE_COMPAT.infoPath))).toBe(true);
  });

  it('a sealed phone never opens a plain socket, not even to a 100.x Tailscale address', () => {
    deviceSecurityOverride.current = softwareKey();
    const plainTs = 'http://100.101.102.103:47624';
    opened.length = 0;
    const c = connect(host({ origin: plainTs, addresses: [], link: LINK }));
    c.start();
    c.stop();
    expect(opened).toEqual([]);
  });

  it('home answers without the sealed path and nothing encrypted answers: one line says how to reconnect; nothing is sent in the clear', async () => {
    deviceSecurityOverride.current = softwareKey();
    useApp.setState({ sealedStranded: false });
    const asked: Array<{ url: string; headers: unknown }> = [];
    globalThis.fetch = jest.fn(async (url: unknown, init?: RequestInit) => {
      asked.push({ url: String(url), headers: init?.headers });
      if (String(url).startsWith(home) && String(url).endsWith(PHONE_COMPAT.infoPath)) {
        return { status: 200, json: async () => ({ app: 'idx', hostVersion: '0.1.90', protocol: PHONE_COMPAT.protocol, features: ['chat.core'] }) } as unknown as Response;
      }
      throw new Error('offline');
    }) as typeof fetch;
    const c = connect(host({ link: LINK }));
    const probe = (c as unknown as { probePaired: () => Promise<boolean> }).probePaired;
    await expect(probe()).resolves.toBe(true); // no answer is not "removed" (ticket 1899)
    for (let i = 0; i < 5 && !useApp.getState().sealedStranded; i += 1) await new Promise<void>((r) => { setTimeout(r, 0); });
    expect(useApp.getState().sealedStranded).toBe(true);
    expect(asked.filter((a) => a.url.startsWith('http://')).every((a) => a.headers === undefined)).toBe(true);
    expect(opened.filter((o) => o.url.endsWith('/ws') && o.url.startsWith('ws://'))).toEqual([]);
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
    expect(r).toMatchObject({ ok: false, error: 'failed' });
    expect(urls).toEqual([`${home}/api/info`]);
    expect(opened.map((o) => o.url)).toEqual([`ws://192.168.1.4:47624${PHONE_LINK.path}`]);
  }, 20_000);

  it('IDX-1364: a QR on the Mac\'s encrypted listener (with the room) pairs inside the seal with NO request in the clear first', async () => {
    deviceSecurityOverride.current = softwareKey();
    const urls: string[] = [];
    globalThis.fetch = jest.fn(async (url: unknown) => { urls.push(String(url)); throw new Error('the encrypted listener answers nothing plain'); }) as typeof fetch;
    const sealedHome = 'http://192.168.1.4:47627';
    const t = parsePairingUrl(`${sealedHome}/pair?${PHONE_LINK.qrParam}=${'B'.repeat(43)}&${PHONE_LINK.qrRoomParam}=${LINK.room}#ABCD2345`)!;
    expect(t).toMatchObject({ origin: sealedHome, link: 'B'.repeat(43), room: LINK.room });
    const spy = jest.spyOn(linkClient, 'pairSealed').mockResolvedValue({ ok: true, token: TOKEN, deviceId: 'dev9', psk: LINK.psk, addresses: [] } as never);
    const r = await pair(t, 'iPhone');
    expect(urls).toEqual([]);
    expect(spy.mock.calls[0]![0]).toMatchObject({ origin: sealedHome, room: LINK.room, secret: 'B'.repeat(43), code: 'ABCD2345' });
    expect(r).toMatchObject({ ok: true, host: { origin: sealedHome, deviceId: 'dev9', link: { psk: LINK.psk, room: LINK.room } } });
  });

  it('IDX-1364: a room in a QR without the secret, or a malformed room, changes nothing (the probe path as before)', () => {
    expect(parsePairingUrl(`${home}/pair?${PHONE_LINK.qrRoomParam}=${LINK.room}#ABCD2345`)).toEqual({ origin: home, code: 'ABCD2345' });
    expect(parsePairingUrl(`${home}/pair?${PHONE_LINK.qrParam}=${'B'.repeat(43)}&${PHONE_LINK.qrRoomParam}=xyz#ABCD2345`)).toEqual({ origin: home, code: 'ABCD2345', link: 'B'.repeat(43) });
  });

  it('against a Mac on the current release (no sealed path) pairs by the plain POST as before; the key goes only over https', async () => {
    const sec = softwareKey();
    deviceSecurityOverride.current = sec;
    const bodies: string[] = [];
    globalThis.fetch = jest.fn(async (url: unknown, init?: RequestInit) => {
      if (init?.body) bodies.push(String(init.body));
      const json = String(url).endsWith('/api/info') ? { app: 'idx', hostVersion: '0.1.88', protocol: PHONE_COMPAT.protocol, features: ['chat.core'], pairing: { native: true } } : { ok: true, token: TOKEN, deviceId: 'dev1' };
      return { status: 200, json: async () => json, clone() { return this; } } as unknown as Response;
    }) as typeof fetch;
    const r = await pair(parsePairingUrl(`${home}/pair#ABCD2345`)!, 'iPhone');
    expect(r.ok && r.host.stepUp).toBeFalsy();
    expect(JSON.parse(bodies[0]!)).not.toHaveProperty('stepUpKey'); // plain http: exactly as on dev
    await pair(parsePairingUrl(`${ts}/pair#ABCD2345`)!, 'iPhone');
    expect(JSON.parse(bodies[1]!)).toMatchObject({ code: 'ABCD2345', stepUpKey: await sec.publicKey() });
  });

  it('pairing again from a home QR names the earlier pairing inside the seal, so the Mac ends it', async () => {
    deviceSecurityOverride.current = softwareKey();
    await addHost(host());
    globalThis.fetch = jest.fn(async () => {
      const info = { app: 'idx', hostVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: [PHONE_LINK.feature], pairing: { native: true }, link: { path: PHONE_LINK.path, room: LINK.room } };
      return { status: 200, json: async () => info, clone() { return this; } } as unknown as Response;
    }) as typeof fetch;
    const spy = jest.spyOn(linkClient, 'pairSealed').mockResolvedValue({ ok: false, error: 'failed' });
    await pair(parsePairingUrl(`${home}/pair?${PHONE_LINK.qrParam}=${'B'.repeat(43)}#ABCD2345`)!, 'iPhone');
    expect(spy.mock.calls[0]![0]).toMatchObject({ replaces: { deviceId: 'dev1', token: TOKEN } });
  });

  it('plain home Wi-Fi off on the Mac (403 at home): one line says so; nothing else changes', async () => {
    deviceSecurityOverride.current = softwareKey();
    useApp.setState({ plainOffAtHome: false });
    globalThis.fetch = jest.fn(async () => ({ status: 403 }) as unknown as Response) as typeof fetch;
    const c = connect(host({ addresses: [] }));
    const probe = (c as unknown as { probePaired: () => Promise<boolean> }).probePaired;
    expect(await probe()).toBe(true); // still paired: no "removed"
    expect(useApp.getState().plainOffAtHome).toBe(true);
  });
});

describe('nothing after pairing sets a key or a secret', () => {
  it('the app exports no post-pairing setup call, and the protocol has no method that sets a key or a secret', async () => {
    expect(netModule).not.toHaveProperty('secureAfterHello');
    const methods = Object.keys(schemaMethods);
    expect(methods).not.toContain('phone.link.enroll');
    expect(methods).not.toContain('phone.stepUp.register');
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

describe('IDX-1347 review: pairing cannot be downgraded (was evidence/advDowngrade.test.ts, now inverted)', () => {
  it('a QR WITH the sealed secret + a /api/info answer stripped on the Wi-Fi: nothing is POSTed, the code and token never cross in clear', async () => {
    deviceSecurityOverride.current = softwareKey();
    const calls: Array<{ url: string; body?: string }> = [];
    globalThis.fetch = jest.fn(async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), ...(init?.body ? { body: String(init.body) } : {}) });
      // Attacker on the Wi-Fi removed `link` and the link.v1 feature from the plain-HTTP probe answer.
      const json = String(url).endsWith('/api/info') ? { app: 'idx', hostVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: ['chat.core'], pairing: { native: true } } : { ok: true, token: TOKEN, deviceId: 'dev1' };
      return { status: 200, json: async () => json, clone() { return this; } } as unknown as Response;
    }) as typeof fetch;
    const t = parsePairingUrl(`${home}/pair?${PHONE_LINK.qrParam}=${'B'.repeat(43)}#ABCD2345`)!;
    expect(t.link).toBeTruthy();
    const r = await pair(t, 'iPhone');
    expect(r).toMatchObject({ ok: false, error: 'noSeal' });
    expect(calls.map((c) => c.url)).toEqual([`${home}/api/info`]);
    expect(calls.some((c) => c.body?.includes('ABCD2345'))).toBe(false);
    expect(opened.length).toBe(0);
  });

  it('a QR whose one-time secret was already used (the Camera opened it first): says so, nothing is POSTed', async () => {
    deviceSecurityOverride.current = softwareKey();
    const calls: string[] = [];
    globalThis.fetch = jest.fn(async (url: unknown) => {
      calls.push(String(url));
      const json = { app: 'idx', hostVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: [PHONE_LINK.feature], pairing: { native: true }, link: { path: PHONE_LINK.path, room: LINK.room } };
      return { status: 200, json: async () => json, clone() { return this; } } as unknown as Response;
    }) as typeof fetch;
    (globalThis as { WebSocket: unknown }).WebSocket = RefusingWs;
    const r = await pair(parsePairingUrl(`${home}/pair?${PHONE_LINK.qrParam}=${'B'.repeat(43)}#ABCD2345`)!, 'iPhone');
    expect(r).toMatchObject({ ok: false, error: 'sealUsed' });
    expect(calls).toEqual([`${home}/api/info`]);
  });
});

describe('IDX-1347 round 3', () => {
  it('a sealed pairing is kept under its own Keychain key; a binary without the native parts never reads it', async () => {
    deviceSecurityOverride.current = softwareKey();
    await addHost(host({ link: LINK }));
    expect(mockStore.has(PHONE_REMOTE.native.secureKeys.hostsSealed)).toBe(true);
    expect(mockStore.get(PHONE_REMOTE.native.secureKeys.hosts) ?? '').not.toContain(TOKEN);
    expect((await loadHosts()).map((h) => h.link)).toEqual([LINK]);
    // What an older build (no native parts) sees: no pairing, so nothing to send in the clear.
    deviceSecurityOverride.current = null;
    expect(await loadHosts()).toEqual([]);
  });

  it('a sealed re-pair drops the pairing it replaced, even when that one was paired on another address', async () => {
    deviceSecurityOverride.current = softwareKey();
    await addHost(host({ origin: ts, addresses: [] }));
    const next = await addHost(host({ deviceId: 'dev2', link: LINK }), 'dev1');
    expect(next.map((h) => h.deviceId)).toEqual(['dev2']);
    expect((await loadHosts()).map((h) => h.deviceId)).toEqual(['dev2']);
  });

  it('home refuses this phone\'s sealed secret again and again: one line says to pair again', async () => {
    deviceSecurityOverride.current = softwareKey();
    useApp.setState({ sealNotKnown: false });
    (globalThis as { WebSocket: unknown }).WebSocket = RefusingWs;
    const h = host({ link: LINK, addresses: [], deviceId: 'refused-dev' });
    for (let i = 0; i < PHONE_LINK.refusedBeforeLine; i += 1) {
      expect(useApp.getState().sealNotKnown).toBe(false);
      const c = connect(h);
      c.start();
      await new Promise<void>((ok) => { setTimeout(ok, 30); });
      c.stop();
    }
    expect(useApp.getState().sealNotKnown).toBe(true);
  });
});
