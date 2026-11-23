import { describe, expect, it } from 'vitest';
import { findCommit, startFindHost, startFindPhone } from '../src/find-session.js';

/** IDX-1356: the find pairing's key exchange on its own (no network). */
function run(scopeP = 's', scopeH = 's') {
  const p = startFindPhone({ scope: scopeP });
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
    const p = startFindPhone({ scope: 's' });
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
});
