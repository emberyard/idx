import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { copyBytes, wipe } from './bytes.ts';
import { fail } from './errors.ts';

/** 2^64 - 1. Reserved by Noise for REKEY, never used as a message nonce. */
export const MAX_NONCE = (1n << 64n) - 1n;

function noiseNonce(n: bigint): Uint8Array {
  const nonce = new Uint8Array(12);
  const view = new DataView(nonce.buffer);
  view.setUint32(4, Number(n & 0xffffffffn), true);
  view.setUint32(8, Number((n >> 32n) & 0xffffffffn), true);
  return nonce;
}

function aeadEncrypt(k: Uint8Array, n: bigint, ad: Uint8Array, plaintext: Uint8Array): Uint8Array {
  return chacha20poly1305(k, noiseNonce(n), ad).encrypt(plaintext);
}

function aeadDecrypt(k: Uint8Array, n: bigint, ad: Uint8Array, ciphertext: Uint8Array): Uint8Array {
  try {
    return chacha20poly1305(k, noiseNonce(n), ad).decrypt(ciphertext);
  } catch {
    fail('decrypt_failed');
  }
}

/** Noise REKEY (spec §4.2): the first 32 bytes of ENCRYPT(k, 2^64-1, empty, 32 zero bytes). */
export function rekeyKey(k: Uint8Array): Uint8Array {
  const ct = aeadEncrypt(k, MAX_NONCE, new Uint8Array(0), new Uint8Array(32));
  const next = ct.slice(0, 32);
  wipe(ct);
  return next;
}

export class CipherState {
  k: Uint8Array | null = null;
  n = 0n;

  initializeKey(key: Uint8Array | null): void {
    wipe(this.k);
    this.k = key ? copyBytes(key) : null;
    this.n = 0n;
  }

  hasKey(): boolean {
    return this.k !== null;
  }

  encryptWithAd(ad: Uint8Array, plaintext: Uint8Array): Uint8Array {
    if (this.k === null) return copyBytes(plaintext);
    if (this.n >= MAX_NONCE) fail('nonce_exhausted');
    const ct = aeadEncrypt(this.k, this.n, ad, plaintext);
    this.n += 1n;
    return ct;
  }

  decryptWithAd(ad: Uint8Array, ciphertext: Uint8Array): Uint8Array {
    if (this.k === null) return copyBytes(ciphertext);
    if (this.n >= MAX_NONCE) fail('nonce_exhausted');
    const pt = aeadDecrypt(this.k, this.n, ad, ciphertext);
    this.n += 1n;
    return pt;
  }

  rekey(): void {
    if (this.k === null) fail('closed');
    const next = rekeyKey(this.k);
    wipe(this.k);
    this.k = next;
  }

  wipe(): void {
    wipe(this.k);
    this.k = null;
  }

  toJSON(): string {
    return '[redacted cipher state]';
  }

  toString(): string {
    return '[redacted cipher state]';
  }

  [Symbol.for('nodejs.util.inspect.custom')](): string {
    return '[redacted cipher state]';
  }
}
