// @ts-nocheck
import { beforeEach, describe, expect, it, jest } from '@jest/globals';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItemAsync: jest.fn(async (k: string) => mockStore.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => { mockStore.set(k, v); }),
  deleteItemAsync: jest.fn(async (k: string) => { mockStore.delete(k); }),
}));

import { generateX25519, startHandshake } from '@idx/link';
import { b64urlDecode, b64urlEncode } from '../src/link/b64';
import { DEVICE_STATIC_KEY, hostForSession, loadDeviceStatic, saveDeviceStatic, wipeDeviceStatic } from '../src/link/identity';
import { fakeRelaySocket } from '../src/link/relay';
import { macStaticFromHost, resumeRelay } from '../src/link/resume';
import { macKnowsLink, macNeedsUpdate, UPDATE_MAC } from '../src/link/ask';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { PairedHost } from '../src/hosts';

const NOW = 1_700_000_000_000;

describe('IDX-1185 reconnect', () => {
  beforeEach(() => mockStore.clear());

  it('relaunch uses the saved device key and finishes Noise IK', async () => {
    const device = generateX25519();
    const mac = generateX25519();
    await saveDeviceStatic(device);
    const loaded = await loadDeviceStatic();
    expect(loaded?.publicKey).toEqual(device.publicKey);
    const sock = fakeRelaySocket();
    const pending = resumeRelay({ staticKey: loaded, macStaticPub: mac.publicKey, now: NOW, sock });
    for (let i = 0; i < 4; i++) await Promise.resolve();
    sock.push(JSON.stringify({ type: 'authed', deviceId: 'dev-1' }));
    const hello = JSON.parse(sock.buffered.at(-1) ?? '{}') as { body?: string };
    expect(hello.body?.startsWith('h.')).toBe(true);
    const hs = startHandshake({ pattern: 'IK', role: 'responder', staticKey: mac, now: NOW });
    hs.readMessage(b64urlDecode(hello.body.slice(2)));
    sock.push(JSON.stringify({ type: 'frame', from: 'mac', body: `h.${b64urlEncode(hs.writeMessage())}` }));
    const session = await pending;
    expect(typeof session).not.toBe('string');
    if (typeof session === 'string') return;
    expect(session.words.join(' ')).toBe(hs.transport?.fingerprint.join(' '));
  });

  it('a wiped Keychain forces a new pair and sends nothing', async () => {
    const device = generateX25519();
    await saveDeviceStatic(device);
    await wipeDeviceStatic();
    expect(await loadDeviceStatic()).toBeNull();
    expect(mockStore.has(DEVICE_STATIC_KEY)).toBe(false);
    const sock = fakeRelaySocket();
    const result = await resumeRelay({ staticKey: null, macStaticPub: generateX25519().publicKey, now: NOW, sock });
    expect(result).toBe('repair');
    expect(sock.buffered).toEqual([]);
  });

  it('ignores a stored relay host while Use anywhere is off', () => {
    const host: PairedHost = {
      origin: 'wss://relay.example',
      deviceId: 'dev-1',
      token: 'a'.repeat(43),
      label: 'relay.example',
      pairedAt: 1,
      relay: { macId: 'a'.repeat(32), relayHost: 'relay.example', macStaticPub: b64urlEncode(new Uint8Array(32)) },
    };
    expect(hostForSession(host, false)).toBeNull();
    expect(hostForSession(host, true)?.relay?.relayHost).toBe('relay.example');
    expect(macStaticFromHost('@@@')).toBeNull();
  });

  it('an older Mac is a line, not a method the phone keeps waiting on', () => {
    expect(UPDATE_MAC).toBe('Update IDX on your Mac');
    expect(macKnowsLink(null)).toBe(false);
    expect(macKnowsLink({ features: new Set(['chat.core']) } as never)).toBe(false);
    expect(macKnowsLink({ features: new Set(['link.relay']) } as never)).toBe(true);
    expect(macNeedsUpdate(new RpcError(RpcErrorCode.NotSupported, 'no'))).toBe(true);
    expect(macNeedsUpdate(new RpcError(RpcErrorCode.MethodNotFound, 'no'))).toBe(true);
    expect(macNeedsUpdate(new RpcError(RpcErrorCode.Forbidden, 'no'))).toBe(false);
  });

  it('the Secure Enclave fallback is compiled only for the simulator', () => {
    const swift = require('node:fs').readFileSync(`${process.cwd()}/modules/idx-secure-enclave/ios/IdxSecureEnclaveModule.swift`, 'utf8');
    const marker = '#if targetEnvironment(simulator)\n  private func publicPoint';
    const at = swift.indexOf(marker);
    const sim = swift.slice(at, swift.indexOf('#else', at));
    const device = swift.slice(swift.indexOf('#else', at));
    expect(sim).toContain('#if targetEnvironment(simulator)');
    expect(sim).toContain('P256.Signing.PrivateKey()');
    expect(device).toContain('guard SecureEnclave.isAvailable else { throw EnclaveUnavailableException() }');
    expect(device).not.toContain('P256.Signing.PrivateKey()');
    expect(device).toContain('compactRepresentable: false');
  });
});
