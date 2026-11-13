import { createPairingQr, derivePsk, generateX25519 } from '@idx/link';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Permission } from '@idx/protocol/schemas';
import { ConnContext } from '../app';
import type { Connection } from '../connection';
import { PermissionCard } from '../parts/PermissionCard';
import { NO_SAFETY, usePhone } from '../store';
import { GUEST_TTL_MS } from './constants';
import { browserConnect, publicPairError } from './LinkScreen';
import { createDeviceKey, toStored } from './keys';
import { saveRecord, loadRecord, clearRecord } from './idb';
import { guestExpiry, guestFresh, noteRisk, resetPowers, reviewOutgoing, setPowers } from './powers';
import { assertPasskey, registerPasskey } from './passkey';
import { fakeHostSocket, RelaySession } from './session';

const NOW = 1_700_000_000_000;

/** jsdom here has no IndexedDB. This is the same put/get the phone uses. */
function installIdb(): void {
  const rows = new Map<string, unknown>();
  const store = {
    put: (value: unknown, key: string) => { rows.set(key, value); },
    get: (key: string) => ({ result: rows.get(key), onsuccess: null as (() => void) | null, onerror: null as (() => void) | null }),
    delete: (key: string) => { rows.delete(key); },
  };
  const db = {
    objectStoreNames: { contains: () => true },
    createObjectStore: () => store,
    transaction: () => {
      const tx = {
        objectStore: () => ({
          put: (value: unknown, key: string) => { rows.set(key, value); },
          get: (key: string) => {
            const req = { result: rows.get(key), onsuccess: null as null | (() => void), onerror: null as null | (() => void) };
            queueMicrotask(() => req.onsuccess?.());
            return req;
          },
          delete: (key: string) => { rows.delete(key); },
        }),
        oncomplete: null as null | (() => void),
        onerror: null as null | (() => void),
      };
      queueMicrotask(() => tx.oncomplete?.());
      return tx;
    },
    close: () => undefined,
  };
  const open = () => {
    const req = {
      result: db,
      onupgradeneeded: null as null | (() => void),
      onsuccess: null as null | (() => void),
      onerror: null as null | (() => void),
    };
    queueMicrotask(() => { req.onupgradeneeded?.(); req.onsuccess?.(); });
    return req;
  };
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: { open } });
}

afterEach(() => { resetPowers(); cleanup(); });

describe('device key', () => {
  it('is created extractable: false and IndexedDB does not hold the Noise secret', async () => {
    installIdb();
    const key = await createDeviceKey();
    expect(key.privateKey.extractable).toBe(false);
    expect(key.privateKey.algorithm).toMatchObject({ name: 'X25519' });
    await expect(crypto.subtle.exportKey('pkcs8', key.privateKey)).rejects.toBeTruthy();
    await expect(crypto.subtle.exportKey('raw', key.privateKey)).rejects.toBeTruthy();
    const stored = toStored(key);
    expect(stored).not.toHaveProperty('noise');
    expect(stored).not.toHaveProperty('secretKey');
    expect(stored.privateKey.extractable).toBe(false);
    await clearRecord();
    await saveRecord({ stored, kind: 'guest', name: 'Browser', macId: 'a'.repeat(32), relayUrl: 'wss://relay.example', expiresAt: guestExpiry(NOW) });
    const loaded = await loadRecord();
    expect(loaded?.stored.privateKey.extractable).toBe(false);
    expect(JSON.stringify(loaded)).not.toContain(Buffer.from(key.noise.secretKey).toString('base64'));
    await clearRecord();
  });
});

describe('guest expiry', () => {
  it('ends at 12 hours, and the equal instant is already expired', () => {
    expect(GUEST_TTL_MS).toBe(12 * 60 * 60 * 1000);
    expect(guestExpiry(NOW)).toBe(NOW + GUEST_TTL_MS);
    expect(guestFresh(guestExpiry(NOW), NOW + GUEST_TTL_MS - 1)).toBe(true);
    expect(guestFresh(guestExpiry(NOW), NOW + GUEST_TTL_MS)).toBe(false);
  });

  it('refuses every call at expiry and does not write a frame', async () => {
    const noise = generateX25519();
    const session = new RelaySession({ connect: () => { throw new Error('no'); }, now: () => NOW + GUEST_TTL_MS, noise });
    session.kind = 'guest';
    session.expiresAt = guestExpiry(NOW);
    const before = session.sent.length;
    await expect(session.call('session.list', {})).rejects.toThrow(/expired/);
    expect(session.sent.length).toBe(before);
  });
});

describe('reduced powers', () => {
  it('never sends high-risk Allow, Always allow, or Bypass, and a low Allow needs a fresh passkey', () => {
    const browser = { channel: 'relay' as const, kind: 'browser' as const, passkeyAt: NOW };
    noteRisk('low', 'low');
    noteRisk('high', 'high');
    noteRisk('held', 'held');
    expect(reviewOutgoing(browser, 'session.answerPermission', { id: 's', permissionId: 'high', decision: 'allow' }, NOW).ok).toBe(false);
    expect(reviewOutgoing(browser, 'session.answerPermission', { id: 's', permissionId: 'held', decision: 'allow' }, NOW).ok).toBe(false);
    expect(reviewOutgoing(browser, 'session.answerPermission', { id: 's', permissionId: 'low', decision: 'always' }, NOW).ok).toBe(false);
    expect(reviewOutgoing(browser, 'session.setMode', { id: 's', mode: 'bypass' }, NOW).ok).toBe(false);
    expect(reviewOutgoing(browser, 'session.create', { permissionMode: 'bypass' }, NOW).ok).toBe(false);
    expect(reviewOutgoing(browser, 'session.answerPermission', { id: 's', permissionId: 'missing', decision: 'allow' }, NOW).ok).toBe(false);
    expect(reviewOutgoing({ channel: 'relay', kind: 'browser' }, 'session.answerPermission', { id: 's', permissionId: 'low', decision: 'allow' }, NOW).ok).toBe(false);
    expect(reviewOutgoing(browser, 'session.answerPermission', { id: 's', permissionId: 'low', decision: 'allow' }, NOW + 15 * 60 * 1000 + 1).ok).toBe(false);
    const ok = reviewOutgoing(browser, 'session.answerPermission', { id: 's', permissionId: 'low', decision: 'allow' }, NOW);
    expect(ok.ok).toBe(true);
    const guest = { channel: 'relay' as const, kind: 'guest' as const, expiresAt: NOW + 1000 };
    expect(reviewOutgoing(guest, 'session.send', { id: 's' }, NOW).ok).toBe(false);
    expect(reviewOutgoing(guest, 'session.answerPermission', { decision: 'deny' }, NOW).ok).toBe(false);
    expect(reviewOutgoing(guest, 'session.list', {}, NOW).ok).toBe(true);
  });

  it('hides the high-risk buttons on a relay browser', () => {
    setPowers({ channel: 'relay', kind: 'browser', passkeyAt: NOW });
    usePhone.setState({ conn: 'online', safety: NO_SAFETY });
    const call = async () => ({});
    const conn = { call } as unknown as Connection;
    const p = { id: 'r1', sessionId: 's1', tool: 'Bash', ts: 1, input: { command: 'rm -rf /' }, risk: { level: 'serious', reason: 'because' }, allowAlways: true } as unknown as Permission;
    render(<ConnContext.Provider value={conn}><PermissionCard sessionId="s1" p={p} /></ConnContext.Provider>);
    expect(screen.queryByTestId('review')).toBeNull();
    expect(screen.queryByTestId('allow')).toBeNull();
    expect(screen.queryByTestId('always')).toBeNull();
    expect(screen.queryByTestId('allow-confirm-send')).toBeNull();
    expect(screen.getByTestId('relay-no-high').textContent).toBe('Allow this on your Mac or with Face ID on your iPhone');
    expect(screen.getByTestId('risk-pill').textContent).toMatch(/High/);
    expect(screen.getByTestId('deny')).toBeTruthy();
  });

  it('Deny on a high-risk relay card sends deny, and Allow is absent', async () => {
    setPowers({ channel: 'relay', kind: 'browser', passkeyAt: NOW });
    usePhone.setState({ conn: 'online', safety: NO_SAFETY });
    const sent: unknown[] = [];
    const conn = { call: async (_method: string, params: unknown) => { sent.push(params); return {}; } } as unknown as Connection;
    const p = { id: 'r1', sessionId: 's1', tool: 'Bash', title: 'Delete the production database', description: 'dropdb prod', ts: 1, input: { command: 'dropdb prod' }, risk: { level: 'serious', reason: 'because' }, allowAlways: true } as unknown as Permission;
    render(<ConnContext.Provider value={conn}><PermissionCard sessionId="s1" p={p} /></ConnContext.Provider>);
    expect(screen.queryByTestId('allow')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
    await userEvent.click(screen.getByTestId('deny'));
    expect(sent).toEqual([expect.objectContaining({ permissionId: 'r1', decision: 'deny' })]);
  });
});

describe('relay session against a fake host', () => {
  it('pairs with IKpsk2, then refuses a high-risk answer on the wire', async () => {
    const mac = generateX25519();
    const phone = generateX25519();
    const now = NOW;
    const { url, qr } = createPairingQr({ relayHost: '127.0.0.1:9', macStaticPub: mac.publicKey, now });
    const secret = qr.secret.slice();
    const fake = fakeHostSocket({ macStatic: mac, psk: derivePsk(secret), pattern: 'IKpsk2', now, onPair: () => ({ deviceId: 'dev-1', relayToken: 't'.repeat(43) }) });
    const session = new RelaySession({ connect: () => fake.socket, now: () => now, noise: phone });
    const paired = await session.pair({ qrUrl: url, kind: 'browser', name: 'Browser', noise: phone, now });
    expect(paired.deviceId).toBe('dev-1');
    expect(paired.relayToken).toBe('t'.repeat(43));
    noteRisk('p', 'high');
    session.passkeyAt = now;
    const n = session.sent.length;
    await expect(session.call('session.answerPermission', { id: 's', permissionId: 'p', decision: 'allow' })).rejects.toThrow(/Allow this on your Mac/);
    expect(session.sent.length).toBe(n);
    noteRisk('p', 'low');
    await expect(session.call('session.answerPermission', { id: 's', permissionId: 'p', decision: 'always' })).rejects.toThrow(/Allow this on your Mac/);
    await expect(session.call('session.setMode', { id: 's', mode: 'bypass' })).rejects.toThrow(/Allow this on your Mac/);
    expect(session.sent.length).toBe(n);
    for (const packet of session.sent) {
      const body = (JSON.parse(packet) as { body: string }).body;
      expect(body.startsWith('h.') || body.startsWith('t.')).toBe(true);
      expect(packet.includes('"type":"pair"')).toBe(false);
      expect(packet.includes(url)).toBe(false);
    }
  });

  it('does not repeat a QR url in a pairing error', () => {
    const url = 'idx://pair?v=2&r=relay.example&m=abc&k=abc&s=secretvalue&e=1';
    expect(publicPairError(new Error(`bad ${url}`))).toBe('Could not pair');
    expect(publicPairError(new Error('name'))).toBe('name');
  });

  it('a wrong psk fails the handshake and pairs nothing', async () => {
    const mac = generateX25519();
    const phone = generateX25519();
    const { url } = createPairingQr({ relayHost: '127.0.0.1:9', macStaticPub: mac.publicKey, now: NOW });
    const fake = fakeHostSocket({ macStatic: mac, psk: derivePsk(new Uint8Array(32).fill(7)), pattern: 'IKpsk2', now: NOW });
    const session = new RelaySession({ connect: () => fake.socket, now: () => NOW, noise: phone });
    await expect(session.pair({ qrUrl: url, kind: 'guest', name: 'Guest', noise: phone, now: NOW })).rejects.toThrow();
    expect(session.relayToken).toBe('');
  });

  it('a tampered transport frame closes the session', async () => {
    const mac = generateX25519();
    const phone = generateX25519();
    const { url, qr } = createPairingQr({ relayHost: '127.0.0.1:9', macStaticPub: mac.publicKey, now: NOW });
    const fake = fakeHostSocket({ macStatic: mac, psk: derivePsk(qr.secret.slice()), pattern: 'IKpsk2', now: NOW, onPair: () => ({ deviceId: 'dev-1', relayToken: 't'.repeat(43) }) });
    const session = new RelaySession({ connect: () => fake.socket, now: () => NOW, noise: phone });
    await session.pair({ qrUrl: url, kind: 'browser', name: 'Browser', noise: phone, now: NOW });
    session.receive(JSON.stringify({ type: 'frame', body: `t.${'A'.repeat(40)}` }));
    expect(session.closed).toBe(true);
  });
});

describe('browser socket auth', () => {
  it('sends the token as the first frame and never in the URL', () => {
    const opened: Array<{ url: string; sent: string[]; fire: (type: string) => void }> = [];
    vi.stubGlobal('WebSocket', class {
      url: string;
      sent: string[] = [];
      private listeners = new Map<string, Array<() => void>>();
      constructor(url: string) {
        this.url = url;
        const row = { url, sent: this.sent, fire: (type: string) => { for (const fn of this.listeners.get(type) ?? []) fn(); } };
        opened.push(row);
      }
      send(data: string) { this.sent.push(data); }
      close() { /* unused */ }
      addEventListener(type: string, fn: () => void) {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
    });
    const sock = browserConnect('wss://relay.example/v1/dev/abc', 'relay-token-value');
    expect(opened[0]?.url).toBe('wss://relay.example/v1/dev/abc');
    opened[0]?.fire('open');
    const frame = JSON.parse(opened[0]?.sent[0] ?? '{}') as { type: string; token: string; nonce: string };
    expect(frame.type).toBe('auth');
    expect(frame.token).toBe('relay-token-value');
    expect(frame.nonce.length).toBeGreaterThanOrEqual(16);
    expect(opened[0]?.url.includes('token')).toBe(false);
    sock.close();
    vi.unstubAllGlobals();
  });
});

describe('passkey', () => {
  it('registers and asserts, and a cancelled assert sends nothing', async () => {
    const id = await registerPasskey('Browser', { create: async () => ({ type: 'public-key', rawId: new Uint8Array([1, 2, 3]).buffer }) as unknown as Credential, get: async () => null });
    expect(id.length).toBeGreaterThan(0);
    await expect(assertPasskey(id, { create: async () => null, get: async () => null })).resolves.toBe(false);
    await expect(assertPasskey(id, { create: async () => null, get: async () => ({ type: 'public-key', rawId: new Uint8Array([1]).buffer }) as unknown as Credential })).resolves.toBe(true);
  });
});
