import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { randomBytes } from '@noble/hashes/utils.js';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItemAsync: jest.fn(async (k: string) => mockStore.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => { mockStore.set(k, v); }),
  deleteItemAsync: jest.fn(async (k: string) => { mockStore.delete(k); }),
}));

// eslint-disable-next-line import/first -- after the mock
import { parsePairingUrl } from '@idx/phone-core';
import { addHost, loadHosts, originsOf, type PairedHost } from '../src/hosts';
import { connect, pair } from '../src/net';
import { relayRandom, relayRandomOverride } from '../src/secure/device';

/**
 * IDX-1685: the iPhone app's relay path, by capability. The wire proof (pair, chat, reconnect, no plaintext) is
 * `apps/host/test/phone-relay-apps.test.ts`, which runs the same `@idx/phone-relay/phone` code against a local relay and the real Mac.
 */
const TOKEN = 'd'.repeat(64);
const ROOM = 'ab'.repeat(16);
const RELAY = `relay+wss://relay.example/v1/rooms/${ROOM}`;
const PSK = 'B'.repeat(43);
const home = 'http://192.168.1.4:47624';
const host = (over: Partial<PairedHost> = {}): PairedHost => ({ origin: RELAY, deviceId: 'dev1', token: TOKEN, label: 'relay.example', pairedAt: 1, relay: { psk: PSK }, ...over });

const opened: string[] = [];
class FakeWs {
  readyState = 0;
  binaryType = 'blob';
  constructor(public url: string) { opened.push(url); }
  send() { /* never answered */ }
  close() { this.readyState = 3; }
  addEventListener() { /* no events */ }
}
const origWs = globalThis.WebSocket;
beforeEach(() => { opened.length = 0; mockStore.clear(); (globalThis as { WebSocket: unknown }).WebSocket = FakeWs; });
afterEach(() => { (globalThis as { WebSocket: unknown }).WebSocket = origWs; relayRandomOverride.current = undefined; });

const firstSocket = (h: PairedHost): string | undefined => {
  opened.length = 0;
  const c = connect(h);
  c.start();
  c.stop();
  return opened[0];
};

describe('the relay in the iPhone app', () => {
  it('opens the relay socket for a phone that paired through it, when the binary has a secure random source', () => {
    relayRandomOverride.current = (n) => randomBytes(n);
    expect(firstSocket(host())).toBe(`wss://relay.example/v1/rooms/${ROOM}/phone`);
  });

  it('tries Tailscale first and the relay last, never plain home Wi-Fi', () => {
    expect(originsOf(host({ origin: RELAY, addresses: [home, 'https://studio.tail1.ts.net'] }))).toEqual(['https://studio.tail1.ts.net', RELAY]);
    relayRandomOverride.current = (n) => randomBytes(n);
    expect(firstSocket(host({ addresses: [home, 'https://studio.tail1.ts.net'] }))).toBe('wss://studio.tail1.ts.net/ws');
  });

  it('opens nothing without a secure random source, or for a phone that did not pair through the relay', () => {
    relayRandomOverride.current = null;
    expect(firstSocket(host())).toBeUndefined();
    relayRandomOverride.current = (n) => randomBytes(n);
    const { relay: _gone, ...noPsk } = host();
    expect(firstSocket(noPsk as PairedHost)).toBeUndefined();
  });

  it('a relay QR with no secure random source sends nothing and says it cannot', async () => {
    relayRandomOverride.current = null;
    const t = parsePairingUrl(`idxr1:wss://relay.example/v1/rooms/${ROOM}#ABCD2345.${PSK}`)!;
    expect(t.relay?.roomId).toBe(ROOM);
    const r = await pair(t, 'iPhone');
    expect(r).toMatchObject({ ok: false, error: 'failed' });
    expect(opened).toEqual([]);
    expect(relayRandom()).toBeNull();
  });

  it('keeps a relay pairing in the Keychain list that only a binary with the parts reads', async () => {
    relayRandomOverride.current = (n) => randomBytes(n);
    await addHost(host());
    expect((await loadHosts())[0]?.relay?.psk).toBe(PSK);
    relayRandomOverride.current = null;
    expect(await loadHosts()).toEqual([]);
  });
});
