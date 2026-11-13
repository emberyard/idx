// @ts-nocheck
import { describe, expect, it } from '@jest/globals';
import { createPairingQr, derivePsk, generateX25519, issueStepUp, startHandshake } from '@idx/link';
import { b64urlDecode, b64urlEncode } from '../src/link/b64';
import { setApprovalEnclave, type ApprovalEnclave } from '../src/link/enclave';
import { approveGuest } from '../src/link/guest';
import { installOsRandom } from '../src/link/install-random';
import { lockDue } from '../src/link/lock';
import { pairFromQr } from '../src/link/pair';
import { deviceSocketUrl, fakeRelaySocket } from '../src/link/relay';
import { openInitiator } from '../src/link/session';
import { confirmStepUp } from '../src/link/stepup';


const read = (rel: string): string => require('node:fs').readFileSync(`${process.cwd()}/${rel}`, 'utf8');
const NOW = 1_700_000_000_000;
const PUB = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

function enclave(sign: ApprovalEnclave['sign']): ApprovalEnclave {
  return { publicKey: async () => PUB, sign };
}

function macAnswer(opts: { mac: ReturnType<typeof generateX25519>; psk: Uint8Array; hello: string; now: number; payload: Uint8Array }) {
  const hs = startHandshake({ pattern: 'IKpsk2', role: 'responder', staticKey: opts.mac, psk: opts.psk, now: opts.now });
  hs.readMessage(b64urlDecode(opts.hello.slice(2)));
  const reply = `h.${b64urlEncode(hs.writeMessage())}`;
  const transport = hs.transport;
  if (!transport) throw new Error('transport');
  return { reply, transport, seal: (obj: unknown) => `t.${b64urlEncode(transport.encrypt(new TextEncoder().encode(JSON.stringify(obj)), opts.now))}` };
}

describe('IDX-1185 L4 native link', () => {
  it('installs an OS random source before Noise (D16)', () => {
    const g = globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } };
    const prev = g.crypto;
    g.crypto = {} as { getRandomValues: (a: Uint8Array) => Uint8Array };
    const fn = installOsRandom();
    const buf = new Uint8Array(16);
    fn(buf);
    expect(buf.some((b) => b !== 0)).toBe(true);
    if (prev) g.crypto = prev;
  });

  it('keeps the keychain item on this device only', () => {
    const hosts = read('src/hosts.ts');
    const secure = read('src/secure.ts');
    expect(hosts).toContain('WHEN_UNLOCKED_THIS_DEVICE_ONLY');
    expect(secure).toContain('WHEN_UNLOCKED_THIS_DEVICE_ONLY');
    expect(hosts).not.toContain('AFTER_FIRST_UNLOCK');
    expect(secure).not.toContain('AFTER_FIRST_UNLOCK');
    const swift = read('modules/idx-secure-enclave/ios/IdxSecureEnclaveModule.swift');
    expect(swift).toContain('kSecAttrAccessibleWhenUnlockedThisDeviceOnly');
    expect(swift).toContain('kSecAttrSynchronizable as String: false');
    expect(swift).not.toContain('kSecAttrSynchronizable as String: true');
  });

  it('does not export the Secure Enclave private key', () => {
    const swift = read('modules/idx-secure-enclave/ios/IdxSecureEnclaveModule.swift');
    expect(swift).toContain('compactRepresentable: false');
    expect(swift).toContain('.biometryCurrentSet');
    expect(swift).toContain('.privateKeyUsage');
    const body = swift.slice(swift.indexOf('public func definition()'));
    expect(body).not.toContain('dataRepresentation)');
    expect(body).toContain('publicKey.x963Representation');
    expect(body).toContain('derRepresentation');
  });

  it('pairs over a fake relay and shows the same four words', async () => {
    const mac = generateX25519();
    const created = createPairingQr({ relayHost: 'relay.example', macStaticPub: mac.publicKey, now: NOW });
    const secret = created.qr.secret.slice();
    const sock = fakeRelaySocket();
    const pending = pairFromQr({ url: created.url, name: 'Phone', now: NOW, sock, enclave: enclave(async () => new Uint8Array(64)) });
    for (let i = 0; i < 8; i++) await Promise.resolve();
    sock.push(JSON.stringify({ type: 'authed', deviceId: 'pair-0011223344556677' }));
    const hello = JSON.parse(sock.buffered.at(-1) ?? '{}') as { body?: string };
    expect(hello.body?.startsWith('h.')).toBe(true);
    const answered = macAnswer({ mac, psk: derivePsk(secret), hello: hello.body ?? '', now: NOW, payload: new Uint8Array() });
    sock.push(JSON.stringify({ type: 'frame', from: 'mac', body: answered.reply }));
    await Promise.resolve();
    const pairFrame = JSON.parse(sock.buffered.at(-1) ?? '{}') as { body?: string };
    const plain = new TextDecoder().decode(answered.transport.decrypt(b64urlDecode((pairFrame.body ?? '').slice(2))));
    const msg = JSON.parse(plain) as { type: string; kind: string; deviceStaticPub: string };
    expect(msg.type).toBe('pair');
    expect(msg.kind).toBe('native');
    const token = 'relaytokenrelaytokenrelaytokenrelaytokenAAA';
    sock.push(JSON.stringify({ type: 'frame', from: 'mac', body: answered.seal({ type: 'paired', deviceId: 'dev-1', relayToken: token, macId: created.qr.macId }) }));
    const result = await pending;
    expect(result).not.toBe('cancelled');
    if (typeof result === 'string') throw new Error(result);
    expect(result.words.join(' ')).toBe(answered.transport.fingerprint.join(' '));
    expect(result.relayToken).toBe(token);
    secret.fill(0);
  });

  it('sends nothing when Face ID is cancelled', async () => {
    const mac = generateX25519();
    const created = createPairingQr({ relayHost: 'relay.example', macStaticPub: mac.publicKey, now: NOW });
    const sock = fakeRelaySocket();
    const result = await pairFromQr({ url: created.url, name: 'Phone', now: NOW, sock, enclave: enclave(async () => 'cancelled') });
    expect(result).toBe('cancelled');
    expect(sock.buffered).toEqual([]);
    const sent: unknown[] = [];
    const step = await confirmStepUp({
      shown: challenge(created.qr.macId),
      enclave: enclave(async () => 'cancelled'),
      send: (body) => sent.push(body),
      nowSec: Math.floor(NOW / 1000),
    });
    expect(step).toBe('cancelled');
    expect(sent).toEqual([]);
    const guestSent: unknown[] = [];
    const guest = await approveGuest({
      url: `idx://guest?v=2&k=${PUB}&n=Browser`,
      enclave: enclave(async () => 'cancelled'),
      send: (body) => guestSent.push(body),
    });
    expect(guest).toBe('cancelled');
    expect(guestSent).toEqual([]);
    setApprovalEnclave(enclave(async () => 'cancelled'));
    setApprovalEnclave(null);
  });

  it('refuses an expired QR, a wrong psk, a tampered frame and a replay', async () => {
    const mac = generateX25519();
    const created = createPairingQr({ relayHost: 'relay.example', macStaticPub: mac.publicKey, now: NOW });
    const expired = await pairFromQr({
      url: created.url, name: 'Phone', now: created.qr.expiresAtSec * 1000, sock: fakeRelaySocket(),
      enclave: enclave(async () => new Uint8Array(8)),
    });
    expect(expired).toBe('expired');

    const device = generateX25519();
    const wrong = openInitiator({ pattern: 'IKpsk2', staticKey: device, macStaticPub: mac.publicKey, secret: created.qr.secret, now: NOW });
    const badPsk = derivePsk(new Uint8Array(32).fill(7));
    const badHs = startHandshake({ pattern: 'IKpsk2', role: 'responder', staticKey: mac, psk: badPsk, now: NOW });
    badHs.readMessage(b64urlDecode(wrong.hello.slice(2)));
    const badReply = `h.${b64urlEncode(badHs.writeMessage())}`;
    expect(() => wrong.readReply(badReply)).toThrow();

    const session = openInitiator({ pattern: 'IKpsk2', staticKey: generateX25519(), macStaticPub: mac.publicKey, secret: created.qr.secret, now: NOW });
    const good = startHandshake({ pattern: 'IKpsk2', role: 'responder', staticKey: mac, psk: derivePsk(created.qr.secret), now: NOW });
    good.readMessage(b64urlDecode(session.hello.slice(2)));
    session.readReply(`h.${b64urlEncode(good.writeMessage())}`);
    const frame = session.seal(new TextEncoder().encode('{"type":"pair"}'), NOW);
    const bytes = b64urlDecode(frame.slice(2));
    bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 1;
    expect(() => session.open(`t.${b64urlEncode(bytes)}`)).toThrow();
    expect(() => session.seal(new Uint8Array([1]), NOW)).toThrow();

    const again = openInitiator({ pattern: 'IK', staticKey: device, macStaticPub: mac.publicKey, now: NOW });
    const ik = startHandshake({ pattern: 'IK', role: 'responder', staticKey: mac, now: NOW });
    ik.readMessage(b64urlDecode(again.hello.slice(2)));
    again.readReply(`h.${b64urlEncode(ik.writeMessage())}`);
    const a = again.seal(new Uint8Array([1]), NOW);
    const b = again.seal(new Uint8Array([2]), NOW);
    const macT = ik.transport;
    if (!macT) throw new Error('transport');
    expect(macT.decrypt(b64urlDecode(a.slice(2)))[0]).toBe(1);
    expect(() => macT.decrypt(b64urlDecode(a.slice(2)))).toThrow();
    expect(() => macT.decrypt(b64urlDecode(b.slice(2)))).toThrow();
    expect(deviceSocketUrl('relay.example', created.qr.macId)).toBe(`wss://relay.example/v1/dev/${created.qr.macId}`);
    expect(deviceSocketUrl('127.0.0.1:8787', created.qr.macId).startsWith('ws://')).toBe(true);
    expect(() => deviceSocketUrl('ws://relay.example', created.qr.macId)).toThrow();
  });

  it('locks after five minutes in the background and not before', () => {
    expect(lockDue(NOW, NOW + 4 * 60_000, 5)).toBe(false);
    expect(lockDue(NOW, NOW + 5 * 60_000, 5)).toBe(true);
    expect(lockDue(null, NOW + 60 * 60_000, 5)).toBe(false);
    expect(lockDue(NOW, NOW + 60_000, 1)).toBe(true);
  });

  it('refuses a step-up whose text does not match the card', async () => {
    const sent: unknown[] = [];
    const shown = challenge('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    shown.actionText = 'rm -rf /';
    const result = await confirmStepUp({
      shown,
      enclave: enclave(async () => new Uint8Array(64)),
      send: (body) => sent.push(body),
      nowSec: Math.floor(NOW / 1000),
    });
    expect(result).toBe('refused');
    expect(sent).toEqual([]);
  });
});

function challenge(macId: string) {
  const issued = issueStepUp({
    macId,
    deviceId: 'dev-1',
    permissionId: 'perm-1',
    decision: 'allow',
    actionText: 'pnpm test',
    now: NOW,
  });
  return {
    messageB64: b64urlEncode(issued.message),
    actionText: 'pnpm test',
    decision: 'allow' as const,
    macId,
    deviceId: 'dev-1',
    permissionId: 'perm-1',
    expiresAt: Math.floor(NOW / 1000) + 120,
  };
}
