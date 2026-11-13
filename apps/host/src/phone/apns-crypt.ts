import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { PHONE_REMOTE } from '@idx/protocol/config';

const A = PHONE_REMOTE.push.apns;

const rotl = (v: number, n: number): number => ((v << n) | (v >>> (A.joseBytes - n))) >>> 0;

function quarter(s: Uint32Array, a: number, b: number, c: number, d: number): void {
  const [r0, r1, r2, r3] = A.rot;
  s[a] = (s[a]! + s[b]!) >>> 0;
  s[d] = rotl(s[d]! ^ s[a]!, r0);
  s[c] = (s[c]! + s[d]!) >>> 0;
  s[b] = rotl(s[b]! ^ s[c]!, r1);
  s[a] = (s[a]! + s[b]!) >>> 0;
  s[d] = rotl(s[d]! ^ s[a]!, r2);
  s[c] = (s[c]! + s[d]!) >>> 0;
  s[b] = rotl(s[b]! ^ s[c]!, r3);
}

/** HChaCha20: the first half of the XChaCha nonce mixes the key into a ChaCha20 subkey. */
export function hchacha20(key: Uint8Array, nonce16: Uint8Array): Buffer {
  if (key.length !== A.keyBytes || nonce16.length !== A.halfNonce) throw new Error('bad hchacha input');
  const s = new Uint32Array(A.stateWords);
  const sigma = A.sigma;
  for (let i = 0; i < sigma.length; i++) s[i] = sigma[i]!;
  const k = new DataView(key.buffer, key.byteOffset, key.byteLength);
  for (let i = 0; i < A.keyWords; i++) s[sigma.length + i] = k.getUint32(i * sigma.length, true);
  const n = new DataView(nonce16.buffer, nonce16.byteOffset, nonce16.byteLength);
  for (let i = 0; i < A.nonceWords; i++) s[A.sigma0 + i] = n.getUint32(i * sigma.length, true);
  const w = s.slice();
  for (let i = 0; i < A.doubleRounds; i++) {
    for (const row of A.column) quarter(w, row[0], row[1], row[2], row[3]);
    for (const row of A.diagonal) quarter(w, row[0], row[1], row[2], row[3]);
  }
  const out = Buffer.alloc(A.keyBytes);
  const o = new DataView(out.buffer);
  for (let i = 0; i < sigma.length; i++) o.setUint32(i * sigma.length, w[i]!, true);
  for (let i = 0; i < sigma.length; i++) o.setUint32(A.halfNonce + i * sigma.length, w[A.sigma0 + i]!, true);
  return out;
}

function subkeyAndIv(key: Uint8Array, nonce: Uint8Array): { sub: Buffer; iv: Buffer } {
  if (nonce.length !== A.nonceBytes) throw new Error('bad nonce');
  return {
    sub: hchacha20(key, nonce.subarray(0, A.halfNonce)),
    iv: Buffer.concat([Buffer.alloc(sigmaLen()), Buffer.from(nonce.subarray(A.halfNonce))]),
  };
}

function sigmaLen(): number {
  return A.sigma.length;
}

/** `nonce ‖ ciphertext ‖ tag`. Empty associated data. */
export function sealXChaCha(key: Uint8Array, plaintext: Uint8Array, nonce: Uint8Array = randomBytes(A.nonceBytes)): Buffer {
  const { sub, iv } = subkeyAndIv(key, nonce);
  const c = createCipheriv('chacha20-poly1305', sub, iv, { authTagLength: A.tagBytes });
  const ct = Buffer.concat([c.update(plaintext), c.final()]);
  return Buffer.concat([Buffer.from(nonce), ct, c.getAuthTag()]);
}

/** Null when the key or the tag is wrong. Never throws on a bad key. */
export function openXChaCha(key: Uint8Array, packed: Uint8Array): Buffer | null {
  if (key.length !== A.keyBytes || packed.length < A.nonceBytes + A.tagBytes) return null;
  try {
    const nonce = packed.subarray(0, A.nonceBytes);
    const tag = packed.subarray(packed.length - A.tagBytes);
    const ct = packed.subarray(A.nonceBytes, packed.length - A.tagBytes);
    const { sub, iv } = subkeyAndIv(key, nonce);
    const d = createDecipheriv('chacha20-poly1305', sub, iv, { authTagLength: A.tagBytes });
    d.setAuthTag(Buffer.from(tag));
    return Buffer.concat([d.update(ct), d.final()]);
  } catch {
    return null;
  }
}
