import { sha256 } from '@noble/hashes/sha2.js';
import { fail } from './errors.js';

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';

/**
 * macId = base32(SHA-256(raw 32-byte X25519 public key))[0:32].
 * Alphabet is RFC 4648, lowercase, no padding. The spec writes "base32" and does not name the case.
 */
export function macId(publicKey: Uint8Array): string {
  if (publicKey.length !== 32) fail('malformed');
  const digest = sha256(publicKey);
  let bits = 0;
  let val = 0;
  let out = '';
  for (const b of digest) {
    val = (val << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32[(val >> bits) & 31];
      if (out.length === 32) return out;
    }
  }
  fail('malformed');
}

export const MAC_ID_RE = /^[a-z2-7]{32}$/;
