import { describe, expect, it } from 'vitest';
import { p256 } from '@noble/curves/nist.js';
import { findCommit, findHelloMessage, findIdent, findProof, findRefusalFrame, readFindRefusal, startFindHost, startFindPhone, verifyFindHello } from '../src/find-session.js';

const ID = findIdent('key', 'Ana’s iPhone');

/** IDX-1356: the find pairing's key exchange on its own (no network). */
function run(scopeP = 's', scopeH = 's') {
  const p = startFindPhone({ scope: scopeP, ident: ID });
  const h = startFindHost({ scope: scopeH });
  const keys = h.receive(p.commit).reply[0]!;
  const reveal = p.session.receive(keys).reply[0]!;
  h.receive(reveal);
  return { p: p.session, h };
}

describe('IDX-1356 find session', () => {
  it('both sides get the same 6-digit code and can seal frames both ways', () => {
    const { p, h } = run();
    expect(p.ready && h.ready).toBe(true);
    expect(p.code()).toMatch(/^\d{6}$/);
    expect(h.code()).toBe(p.code());
    const m = h.receive(p.send(new TextEncoder().encode('hi'))).messages[0]!;
    expect(new TextDecoder().decode(m)).toBe('hi');
    expect(new TextDecoder().decode(p.receive(h.send(new TextEncoder().encode('yo'))).messages[0]!)).toBe('yo');
  });

  it('a replayed or changed frame is refused', () => {
    const { p, h } = run();
    const f = p.send(new Uint8Array([1, 2, 3]));
    h.receive(f);
    expect(() => h.receive(f)).toThrow();
    const { p: p2, h: h2 } = run();
    const g = p2.send(new Uint8Array([1, 2, 3]));
    g[g.length - 1]! ^= 1;
    expect(() => h2.receive(g)).toThrow();
  });

  it('a reveal that does not match the commitment is refused (the code cannot be steered after seeing the Mac nonce)', () => {
    const p = startFindPhone({ scope: 's', ident: ID });
    const h = startFindHost({ scope: 's' });
    h.receive(p.commit);
    const bad = new Uint8Array(34);
    bad[0] = 1; bad[1] = 3;
    expect(() => h.receive(bad)).toThrow();
    expect(h.ready).toBe(false);
  });

  it('a different scope (the other channel) gives other keys: the first frame does not open', () => {
    const { p, h } = run('_idx-phone._tcp', '_idx-nightly._tcp');
    expect(() => h.receive(p.send(new Uint8Array([1])))).toThrow();
  });

  it('the commitment binds the public key and the nonce', () => {
    const a = new Uint8Array(32).fill(1);
    const n = new Uint8Array(32).fill(2);
    expect(findCommit(a, n)).not.toEqual(findCommit(n, a));
  });

  it('frames before the exchange, or out of order, are refused', () => {
    const h = startFindHost({ scope: 's' });
    expect(() => h.receive(new Uint8Array([1, 4, 0, 0, 0, 0, 0, 0, 0, 0]))).toThrow();
    expect(() => startFindHost({ scope: 's' }).receive(new Uint8Array([1, 3, ...new Uint8Array(32)]))).toThrow();
  });

  it('R4-3: the phone\'s name and key are bound into the number; the host reads them back, and another ident gives another number', () => {
    const a = run();
    expect(a.h.ident()).toEqual(ID);
    const p = startFindPhone({ scope: 's', ident: findIdent('key', 'Other name'), random: () => new Uint8Array(32).fill(5) });
    const q = startFindPhone({ scope: 's', ident: ID, random: () => new Uint8Array(32).fill(5) });
    const h1 = startFindHost({ scope: 's', random: () => new Uint8Array(32).fill(6) });
    const h2 = startFindHost({ scope: 's', random: () => new Uint8Array(32).fill(6) });
    h1.receive(p.session.receive(h1.receive(p.commit).reply[0]!).reply[0]!);
    h2.receive(q.session.receive(h2.receive(q.commit).reply[0]!).reply[0]!);
    expect(h1.code()).not.toBe(h2.code());
    expect(h1.transcriptHash()).not.toEqual(h2.transcriptHash());
  });

  it('R4-3: a hello signature verifies only for its own exchange and key', () => {
    const sk = p256.utils.randomSecretKey();
    const pk = p256.getPublicKey(sk, false);
    const a = run();
    const b = run();
    const sig = p256.sign(findHelloMessage(a.p.transcriptHash()!), sk, { prehash: true, format: 'der' });
    expect(verifyFindHello(pk, sig, a.h.transcriptHash()!)).toBe(true);
    expect(verifyFindHello(pk, sig, b.h.transcriptHash()!)).toBe(false);
    expect(verifyFindHello(p256.getPublicKey(p256.utils.randomSecretKey(), false), sig, a.h.transcriptHash()!)).toBe(false);
  });

  it('R4-2: replace proofs are bound to the exchange and the label', () => {
    const psk = new Uint8Array(32).fill(3);
    const a = run();
    const b = run();
    expect(findProof(psk, 'replace', a.p.transcriptHash()!)).toEqual(findProof(psk, 'replace', a.h.transcriptHash()!));
    expect(findProof(psk, 'replace', a.p.transcriptHash()!)).not.toEqual(findProof(psk, 'replace', b.h.transcriptHash()!));
    expect(findProof(psk, 'replace', a.p.transcriptHash()!)).not.toEqual(findProof(psk, 'replaced', a.p.transcriptHash()!));
  });

  it('R4-1: a refusal before the exchange reads back; nothing else reads as one', () => {
    expect(readFindRefusal(findRefusalFrame('limited'))).toBe('limited');
    expect(readFindRefusal(findRefusalFrame('busy'))).toBe('busy');
    expect(readFindRefusal(new Uint8Array(66))).toBeNull();
  });
});
