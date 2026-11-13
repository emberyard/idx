import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { equalBytes } from '../src/bytes.ts';
import { LinkError, createPairingQr, createQrSlot, decodePairingQr, derivePsk, fingerprintWords, generateX25519, macId, pairingTicket, startHandshake, ticketsEqual, x25519Public } from '../src/index.ts';
import { transportTestHooks } from '../src/transport.ts';
import { REKEY_EVERY_MESSAGES, REKEY_EVERY_MS } from '../src/index.ts';

const NOW = 1_700_000_000_000;

function session(psk?: Uint8Array) {
  const mac = generateX25519(() => Uint8Array.from({ length: 32 }, (_, i) => i + 1));
  const phone = generateX25519(() => Uint8Array.from({ length: 32 }, (_, i) => 200 - i));
  const pattern = psk ? 'IKpsk2' as const : 'IK' as const;
  const initiator = startHandshake({
    pattern, role: 'initiator', staticKey: phone, remoteStatic: mac.publicKey, now: NOW, ...(psk ? { psk } : {}),
  });
  const responder = startHandshake({
    pattern, role: 'responder', staticKey: mac, now: NOW, ...(psk ? { psk } : {}),
  });
  const m0 = initiator.writeMessage();
  responder.readMessage(m0);
  const m1 = responder.writeMessage();
  initiator.readMessage(m1);
  return { initiator: initiator.transport!, responder: responder.transport!, mac, phone };
}

function secretHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex');
}

describe('frames', () => {
  it('rejects a tampered byte, a replay and a reorder, and then stays closed', () => {
    const { initiator, responder } = session();
    const a = initiator.encrypt(Uint8Array.of(1), NOW);
    const b = initiator.encrypt(Uint8Array.of(2), NOW);
    const tampered = new Uint8Array(a);
    tampered[tampered.length - 1]! ^= 0xff;
    expect(() => responder.decrypt(tampered)).toThrow(LinkError);
    expect(() => responder.decrypt(a)).toThrowError(/closed/);
    const again = session();
    const f1 = again.initiator.encrypt(Uint8Array.of(1), NOW);
    const f2 = again.initiator.encrypt(Uint8Array.of(2), NOW);
    expect(again.responder.decrypt(f1)).toEqual(Uint8Array.of(1));
    expect(() => again.responder.decrypt(f1)).toThrowError(/decrypt_failed|closed/);
    const third = session();
    const g1 = third.initiator.encrypt(Uint8Array.of(1), NOW);
    const g2 = third.initiator.encrypt(Uint8Array.of(2), NOW);
    expect(() => third.responder.decrypt(g2)).toThrowError(/decrypt_failed/);
    expect(() => third.responder.decrypt(g1)).toThrowError(/closed/);
    void b;
    void f2;
  });

  it('rejects a frame from before rekey', () => {
    const { initiator, responder } = session();
    const old = initiator.encrypt(Uint8Array.of(7), NOW);
    expect(responder.decrypt(old)).toEqual(Uint8Array.of(7));
    const fresh = initiator.encrypt(Uint8Array.of(8), NOW + REKEY_EVERY_MS);
    expect(fresh[0]).toBe(1);
    expect(responder.decrypt(fresh)).toEqual(Uint8Array.of(8));
    expect(() => responder.decrypt(old)).toThrow(LinkError);
  });

  it('rekeys on the 2^20 boundary and refuses a nonce of 2^64-1', () => {
    const { initiator, responder } = session();
    const hooksI = transportTestHooks.get(initiator)!;
    const hooksR = transportTestHooks.get(responder)!;
    const before = hooksI.sendKey();
    hooksI.setNonces(BigInt(REKEY_EVERY_MESSAGES), 0n);
    hooksR.setNonces(0n, BigInt(REKEY_EVERY_MESSAGES));
    const frame = initiator.encrypt(Uint8Array.of(9), NOW);
    expect(frame[0]).toBe(1);
    expect(equalBytes(before, hooksI.sendKey())).toBe(false);
    expect(responder.decrypt(frame)).toEqual(Uint8Array.of(9));
    hooksI.setNonces((1n << 64n) - 1n, 0n);
    expect(() => initiator.encrypt(Uint8Array.of(1), NOW)).toThrowError(/nonce_exhausted/);
  });

  it('rejects the wrong pre-shared key', () => {
    const mac = generateX25519(() => Uint8Array.from({ length: 32 }, (_, i) => i + 3));
    const phone = generateX25519(() => Uint8Array.from({ length: 32 }, (_, i) => i + 9));
    const psk = Uint8Array.from({ length: 32 }, () => 4);
    const wrong = Uint8Array.from({ length: 32 }, () => 5);
    const initiator = startHandshake({ pattern: 'IKpsk2', role: 'initiator', staticKey: phone, remoteStatic: mac.publicKey, psk, now: NOW });
    const responder = startHandshake({ pattern: 'IKpsk2', role: 'responder', staticKey: mac, psk: wrong, now: NOW });
    const m0 = initiator.writeMessage();
    responder.readMessage(m0);
    const m1 = responder.writeMessage(Uint8Array.of(2));
    expect(() => initiator.readMessage(m1)).toThrow(LinkError);
  });
});

describe('secrets stay out of errors', () => {
  it('does not put the psk or a private key in a thrown error', () => {
    const mac = generateX25519(() => Uint8Array.from({ length: 32 }, (_, i) => i + 4));
    const phone = generateX25519(() => Uint8Array.from({ length: 32 }, (_, i) => i + 8));
    const psk = Uint8Array.from({ length: 32 }, (_, i) => i + 11);
    const initiator = startHandshake({ pattern: 'IKpsk2', role: 'initiator', staticKey: phone, remoteStatic: mac.publicKey, psk, now: NOW });
    const responder = startHandshake({
      pattern: 'IKpsk2', role: 'responder', staticKey: mac, psk: Uint8Array.from({ length: 32 }, () => 9), now: NOW,
    });
    let caught: unknown;
    try {
      const m0 = initiator.writeMessage();
      responder.readMessage(m0);
      const m1 = responder.writeMessage();
      initiator.readMessage(m1);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(LinkError);
    const text = `${(caught as Error).name} ${(caught as Error).message} ${(caught as Error).stack ?? ''}`;
    expect(text).not.toContain(secretHex(psk));
    expect(text).not.toContain(secretHex(mac.secretKey));
    expect(text).not.toContain(secretHex(phone.secretKey));
    expect((caught as LinkError).message).toBe((caught as LinkError).code);
  });
});

describe('comparison and purity', () => {
  it('compares tickets with the noble constant-time helper', () => {
    const secret = Uint8Array.from({ length: 32 }, (_, i) => i);
    const a = pairingTicket(secret);
    const b = pairingTicket(secret);
    expect(ticketsEqual(a, b)).toBe(true);
    expect(ticketsEqual(a, derivePsk(secret))).toBe(false);
    const src = readFileSync(new URL('../src/bytes.ts', import.meta.url), 'utf8');
    expect(src).toContain("from '@noble/ciphers/utils.js'");
    expect(src).toContain('nobleEqual');
  });

  it('imports no node builtin, file system, network or clock', () => {
    const dir = new URL('../src/', import.meta.url);
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts') && f !== 'bip39-english.ts');
    for (const f of files) {
      const text = readFileSync(new URL(f, dir), 'utf8');
      expect(text).not.toMatch(/from ['"]node:/);
      expect(text).not.toMatch(/\b(Date\.now|Math\.random|fs|process\.|fetch\(|require\(|Buffer\b)/);
    }
  });
});

describe('qr', () => {
  it('rejects an expired QR, a reused secret, and extra, missing or oversized fields', () => {
    const mac = generateX25519(() => Uint8Array.from({ length: 32 }, (_, i) => i + 1));
    const { url } = createPairingQr({ relayHost: 'relay.example', macStaticPub: mac.publicKey, now: NOW, secret: Uint8Array.from({ length: 32 }, () => 7) });
    const slot = createQrSlot();
    const qr = slot.accept(url, NOW);
    expect(qr.macId).toBe(macId(mac.publicKey));
    expect(fingerprintWords(new Uint8Array(32)).length).toBe(4);
    expect(() => slot.accept(url, NOW)).toThrowError(/reused/);
    expect(() => decodePairingQr(url) && createQrSlot().accept(url, NOW + 5 * 60 * 1000)).toThrowError(/expired/);
    expect(() => decodePairingQr(`${url}&x=1`)).toThrow(LinkError);
    expect(() => decodePairingQr(url.replace('&e=', '&e=').replace(/&s=[^&]+/, ''))).toThrow(LinkError);
    const missing = url.replace(/&e=[0-9]+$/, '');
    expect(() => decodePairingQr(missing)).toThrow(LinkError);
    const oversizedKey = url.replace(/k=[^&]+/, `k=${'A'.repeat(80)}`);
    expect(() => decodePairingQr(oversizedKey)).toThrow(LinkError);
    const oversizedHost = url.replace('r=relay.example', `r=${'a'.repeat(300)}.com`);
    expect(() => decodePairingQr(oversizedHost)).toThrow(LinkError);
    expect(x25519Public(mac.secretKey)).toEqual(mac.publicKey);
  });

  it('a replaced QR secret stays dead (a new code cancels the old one)', () => {
    const mac = generateX25519(() => Uint8Array.from({ length: 32 }, (_, i) => i + 1));
    const first = createPairingQr({ relayHost: 'relay.example', macStaticPub: mac.publicKey, now: NOW, secret: Uint8Array.from({ length: 32 }, () => 7) }).url;
    const second = createPairingQr({ relayHost: 'relay.example', macStaticPub: mac.publicKey, now: NOW, secret: Uint8Array.from({ length: 32 }, () => 8) }).url;
    const slot = createQrSlot();
    slot.accept(first, NOW);
    slot.accept(second, NOW);
    expect(() => slot.accept(first, NOW)).toThrowError(/reused/);
    expect(() => slot.accept(second, NOW)).toThrowError(/reused/);
  });
});
