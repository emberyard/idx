import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  createPairingOffer,
  decodePairingQr,
  derivePsk,
  generateX25519,
  LinkError,
  MAX_TRANSPORT_PLAINTEXT,
  PAIRING_MAX_ATTEMPTS,
  startHandshake,
  type KeyPair,
} from '../src/index.ts';
import { startHandshakeForTests } from '../src/noise.ts';

const NOW = 1_700_000_000_000;

/** Seeded xorshift so a failing case can be replayed. */
function prng(seed: number) {
  let x = seed >>> 0 || 1;
  const next = () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x;
  };
  return {
    int: (n: number) => next() % n,
    bytes: (n: number) => Uint8Array.from({ length: n }, () => next() & 0xff),
  };
}

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

function keys(seed: number): { mac: KeyPair; phone: KeyPair } {
  const r = prng(seed);
  return { mac: generateX25519(() => r.bytes(32)), phone: generateX25519(() => r.bytes(32)) };
}

function handshake(seed: number, psk?: Uint8Array) {
  const { mac, phone } = keys(seed);
  const pattern = psk ? ('IKpsk2' as const) : ('IK' as const);
  const i = startHandshake({ pattern, role: 'initiator', staticKey: phone, remoteStatic: mac.publicKey, now: NOW, ...(psk ? { psk } : {}) });
  const r = startHandshake({ pattern, role: 'responder', staticKey: mac, now: NOW, ...(psk ? { psk } : {}) });
  return { i, r, mac, phone };
}

function session(seed: number, psk?: Uint8Array) {
  const h = handshake(seed, psk);
  const m0 = h.i.writeMessage();
  h.r.readMessage(m0);
  const m1 = h.r.writeMessage();
  h.i.readMessage(m1);
  return { a: h.i.transport!, b: h.r.transport!, m0, m1, ...h };
}

const PSK = Uint8Array.from({ length: 32 }, (_, i) => 0x40 + i);

describe('property: round trip and single-bit flips', () => {
  for (const psk of [undefined, PSK]) {
    const name = psk ? 'IKpsk2' : 'IK';

    it(`${name}: random messages round-trip in both directions, interleaved`, () => {
      const r = prng(psk ? 7 : 3);
      const { a, b } = session(11, psk);
      for (let n = 0; n < 300; n++) {
        const size = n % 50 === 0 ? MAX_TRANSPORT_PLAINTEXT : r.int(n % 7 === 0 ? 4096 : 64);
        const msg = r.bytes(size);
        const fromA = r.int(2) === 0;
        const [s, d] = fromA ? [a, b] : [b, a];
        const frame = s.encrypt(msg, NOW);
        expect(frame.length).toBe(1 + size + 16);
        expect(d.decrypt(frame)).toEqual(msg);
      }
    });

    it(`${name}: any single bit flip in either handshake message fails and kills the handshake`, () => {
      const base = session(21, psk);
      for (const which of [0, 1] as const) {
        const msg = which === 0 ? base.m0 : base.m1;
        for (let bit = 0; bit < msg.length * 8; bit += which === 0 ? 7 : 5) {
          const h = handshake(21, psk);
          const m0 = h.i.writeMessage();
          expect(m0.length).toBe(base.m0.length);
          let target = m0;
          if (which === 1) {
            h.r.readMessage(m0);
            target = h.r.writeMessage();
          }
          const bad = new Uint8Array(target);
          bad[bit >> 3]! ^= 1 << (bit & 7);
          const reader = which === 0 ? h.r : h.i;
          expect(() => reader.readMessage(bad)).toThrow(LinkError);
          // Destroyed: the genuine message is refused afterwards.
          expect(() => reader.readMessage(target)).toThrowError(/closed/);
          expect(reader.transport).toBeNull();
        }
      }
    }, 60_000);

    // A fresh handshake per bit is the point (a failed decrypt closes the session).
    // That is a few seconds locally and slower on CI, past the 5s default.
    it(`${name}: any single bit flip in a transport frame fails and closes the session`, () => {
      const r = prng(5);
      const msg = r.bytes(24);
      const frameLen = 1 + 24 + 16;
      for (let bit = 0; bit < frameLen * 8; bit++) {
        const { a, b } = session(31 + (bit % 3), psk);
        const frame = a.encrypt(msg, NOW);
        const bad = new Uint8Array(frame);
        bad[bit >> 3]! ^= 1 << (bit & 7);
        expect(() => b.decrypt(bad)).toThrow(LinkError);
        expect(() => b.decrypt(frame)).toThrowError(/closed/);
      }
    }, 60_000);
  }
});

describe('cross-direction and cross-session', () => {
  it('a frame cannot be reflected back to its sender, and the two directions use different keys', () => {
    const { a, b } = session(41);
    const fromA = a.encrypt(Uint8Array.of(1, 2, 3), NOW);
    const fromB = b.encrypt(Uint8Array.of(1, 2, 3), NOW);
    expect(hex(fromA)).not.toBe(hex(fromB));
    expect(() => a.decrypt(fromA)).toThrow(LinkError);
    const s2 = session(41);
    expect(() => s2.b.decrypt(s2.b.encrypt(Uint8Array.of(9), NOW))).toThrow(LinkError);
  });

  it('a transcript recorded from one session cannot be replayed into another', () => {
    for (const psk of [undefined, PSK]) {
      const rec = session(51, psk);
      const frames = [rec.a.encrypt(Uint8Array.of(1), NOW), rec.a.encrypt(Uint8Array.of(2), NOW)];
      const back = rec.b.encrypt(Uint8Array.of(3), NOW);

      // Replaying message 1 to a fresh responder is accepted by Noise (IK has no responder
      // contribution yet), but it carries no payload and yields keys the attacker cannot use.
      const { mac } = keys(51);
      const r2 = startHandshake({ pattern: psk ? 'IKpsk2' : 'IK', role: 'responder', staticKey: mac, now: NOW, ...(psk ? { psk } : {}) });
      expect(r2.readMessage(rec.m0)).toEqual(new Uint8Array(0));
      r2.writeMessage();
      expect(() => r2.transport!.decrypt(frames[0]!)).toThrow(LinkError);

      // Replaying message 2 to a fresh initiator (new ephemeral) fails.
      const h = handshake(51, psk);
      h.i.writeMessage();
      expect(() => h.i.readMessage(rec.m1)).toThrow(LinkError);

      // Recorded frames do not decrypt in a later session between the same two keys.
      const later = session(51, psk);
      expect(() => later.b.decrypt(frames[0]!)).toThrow(LinkError);
      expect(() => later.a.decrypt(back)).toThrow(LinkError);
    }
  });

  it('an IK initiator cannot complete against an IKpsk2 responder, or the reverse (no downgrade)', () => {
    const { mac, phone } = keys(61);
    for (const [ip, rp] of [['IK', 'IKpsk2'], ['IKpsk2', 'IK']] as const) {
      const i = startHandshake({ pattern: ip, role: 'initiator', staticKey: phone, remoteStatic: mac.publicKey, now: NOW, ...(ip === 'IKpsk2' ? { psk: PSK } : {}) });
      const r = startHandshake({ pattern: rp, role: 'responder', staticKey: mac, now: NOW, ...(rp === 'IKpsk2' ? { psk: PSK } : {}) });
      expect(() => r.readMessage(i.writeMessage())).toThrow(LinkError);
    }
  });
});

describe('handshake API hardening', () => {
  it('exposes the initiator static to the responder after message 1, so the Mac can check the paired list', () => {
    const h = handshake(71);
    expect(h.r.remoteStatic).toBeNull();
    h.r.readMessage(h.i.writeMessage());
    expect(h.r.remoteStatic).toEqual(h.phone.publicKey);
  });

  it('refuses a payload in message 1 (replayable 0-RTT) on both sides', () => {
    const h = handshake(72);
    expect(() => h.i.writeMessage(Uint8Array.of(1))).toThrowError(/payload_not_allowed/);
    const { mac, phone } = keys(72);
    const ti = startHandshakeForTests({ pattern: 'IK', role: 'initiator', staticKey: phone, remoteStatic: mac.publicKey, now: NOW, allowFirstMessagePayload: true });
    const r = startHandshake({ pattern: 'IK', role: 'responder', staticKey: mac, now: NOW });
    expect(() => r.readMessage(ti.writeMessage(Uint8Array.of(1)))).toThrowError(/payload_not_allowed/);
    expect(() => r.writeMessage()).toThrowError(/closed/);
  });

  it('refuses injected ephemeral keys, RNG or prologue on the public entry', () => {
    const { mac, phone } = keys(73);
    for (const extra of [{ ephemeralKey: phone }, { randomBytes: () => new Uint8Array(32) }, { prologue: new Uint8Array(0) }]) {
      expect(() => startHandshake({ pattern: 'IK', role: 'initiator', staticKey: phone, remoteStatic: mac.publicKey, now: NOW, ...extra } as never)).toThrowError(/malformed/);
    }
  });

  it('requires a 32-byte psk', () => {
    const { mac, phone } = keys(74);
    for (const psk of [new Uint8Array(16), new Uint8Array(33), new Uint8Array(0)]) {
      expect(() => startHandshake({ pattern: 'IKpsk2', role: 'initiator', staticKey: phone, remoteStatic: mac.publicKey, psk, now: NOW })).toThrow(LinkError);
    }
  });

  it('a wrong-role call destroys the handshake instead of leaving it half-advanced', () => {
    const h = handshake(75);
    expect(() => h.r.writeMessage()).toThrowError(/role/);
    expect(() => h.r.readMessage(h.i.writeMessage())).toThrowError(/closed/);
    const g = handshake(76);
    expect(() => g.r.readMessage(new Uint8Array(70_000))).toThrowError(/oversized/);
    expect(() => g.r.readMessage(g.i.writeMessage())).toThrowError(/closed/);
  });

  it('a low-order or all-zero peer key fails the handshake (no all-zero DH output is used)', () => {
    const { mac } = keys(77);
    for (const bad of [new Uint8Array(32), Uint8Array.of(1, ...new Array(31).fill(0))]) {
      const h = handshake(77);
      const m0 = h.i.writeMessage();
      const forged = new Uint8Array(m0);
      forged.set(bad, 0); // the initiator ephemeral
      const r = startHandshake({ pattern: 'IK', role: 'responder', staticKey: mac, now: NOW });
      expect(() => r.readMessage(forged)).toThrowError(/dh_failed/);
      expect(() => r.writeMessage()).toThrowError(/closed/);
    }
    const phone = keys(78).phone;
    expect(() => {
      const i = startHandshake({ pattern: 'IK', role: 'initiator', staticKey: phone, remoteStatic: new Uint8Array(32), now: NOW });
      i.writeMessage();
    }).toThrowError(/dh_failed/);
  });

  it('truncated, empty and garbage handshake messages fail without hanging', () => {
    const r = prng(79);
    for (let n = 0; n < 200; n++) {
      const h = handshake(80);
      const junk = r.bytes(r.int(200));
      expect(() => h.r.readMessage(junk)).toThrow(LinkError);
    }
    for (const f of [new Uint8Array(0), new Uint8Array(16), new Uint8Array(70_000)]) {
      const s = session(81);
      expect(() => s.b.decrypt(f)).toThrow(LinkError);
    }
  }, 60_000);
});

describe('secrets stay out of logs and JSON', () => {
  it('Handshake and Transport redact themselves', () => {
    const h = handshake(91, PSK);
    const secrets = [hex(h.mac.secretKey), hex(h.phone.secretKey), hex(PSK)];
    const before = [JSON.stringify({ h: h.i }), inspect(h.i, { depth: 10, showHidden: true }), String(h.i)];
    h.r.readMessage(h.i.writeMessage());
    h.i.readMessage(h.r.writeMessage());
    const t = h.i.transport!;
    const after = [JSON.stringify({ t }), inspect(t, { depth: 10, showHidden: true }), inspect(h.r, { depth: 10 })];
    for (const text of [...before, ...after]) {
      for (const s of secrets) expect(text).not.toContain(s);
      expect(text).toMatch(/redacted/);
    }
  });
});

describe('pairing offer (Mac side)', () => {
  const mac = keys(95).mac;
  it('gives the psk at most 3 times, never after completion, cancel or expiry', () => {
    const offer = createPairingOffer({ relayHost: 'relay.example', macStaticPub: mac.publicKey, now: NOW });
    const qr = decodePairingQr(offer.url);
    expect(offer.beginAttempt(NOW)).toEqual(derivePsk(qr.secret));
    for (let n = 1; n < PAIRING_MAX_ATTEMPTS; n++) offer.beginAttempt(NOW);
    expect(() => offer.beginAttempt(NOW)).toThrowError(/attempts/);
    expect(() => offer.beginAttempt(NOW)).toThrowError(/reused/);

    const done = createPairingOffer({ relayHost: 'relay.example', macStaticPub: mac.publicKey, now: NOW });
    done.beginAttempt(NOW);
    done.complete();
    expect(done.open).toBe(false);
    expect(() => done.beginAttempt(NOW)).toThrowError(/reused/);

    const old = createPairingOffer({ relayHost: 'relay.example', macStaticPub: mac.publicKey, now: NOW });
    expect(() => old.beginAttempt(NOW + 5 * 60 * 1000)).toThrowError(/expired/);
    expect(JSON.stringify({ old })).not.toContain(hex(decodePairingQr(old.url).secret));
  });
});
