import { ed25519, x25519 } from '@noble/curves/ed25519.js';
import { randomBytes as nobleRandom } from '@noble/ciphers/utils.js';
import { hmac } from '@noble/hashes/hmac.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { concat, equalBytes, utf8 } from './bytes.ts';
import { fail } from './errors.ts';

export interface KeyPair {
  publicKey: Uint8Array;
  secretKey: Uint8Array;
}

export type RandomBytes = (n: number) => Uint8Array;

export function randomBytes(n: number): Uint8Array {
  return nobleRandom(n);
}

function fill(n: number, rng: RandomBytes): Uint8Array {
  const b = rng(n);
  if (b.length !== n) fail('malformed');
  return b;
}

export function generateX25519(rng: RandomBytes = randomBytes): KeyPair {
  const secretKey = fill(32, rng);
  const publicKey = x25519.getPublicKey(secretKey);
  return { publicKey, secretKey };
}

export function x25519Public(secretKey: Uint8Array): Uint8Array {
  if (secretKey.length !== 32) fail('malformed');
  return x25519.getPublicKey(secretKey);
}

export function generateEd25519(rng: RandomBytes = randomBytes): KeyPair {
  const secretKey = fill(32, rng);
  const publicKey = ed25519.getPublicKey(secretKey);
  return { publicKey, secretKey };
}

/**
 * Pairing PSK = HKDF-SHA256(ikm = 32-byte QR secret, salt = empty, info = "idx.link.psk.v2", L = 32).
 * The spec says `psk = HKDF(secret)` and does not name salt, info, or the hash.
 * HKDF here is RFC 5869 via @noble/hashes, not Noise's HKDF (that one is only inside the handshake).
 */
export const PSK_INFO = 'idx.link.psk.v2';

export function derivePsk(secret: Uint8Array): Uint8Array {
  if (secret.length !== 32) fail('malformed');
  return hkdf(sha256, secret, undefined, utf8(PSK_INFO), 32);
}

/** HMAC-SHA256(key = secret, data = "relay"). The spec says HMAC(secret, "relay") and does not name the hash. */
export function pairingTicket(secret: Uint8Array): Uint8Array {
  if (secret.length !== 32) fail('malformed');
  return hmac(sha256, secret, utf8('relay'));
}

export function ticketsEqual(a: Uint8Array, b: Uint8Array): boolean {
  return equalBytes(a, b);
}

/** Ed25519(nonce || utf8(macId)). Nonce length is not in the spec; this requires 32 bytes. */
export function relayChallengeMessage(nonce: Uint8Array, id: string): Uint8Array {
  if (nonce.length !== 32 || id.length !== 32) fail('malformed');
  return concat([nonce, utf8(id)]);
}

export function signRelayChallenge(secretKey: Uint8Array, nonce: Uint8Array, id: string): Uint8Array {
  if (secretKey.length !== 32) fail('malformed');
  return ed25519.sign(relayChallengeMessage(nonce, id), secretKey);
}

export function verifyRelayChallenge(publicKey: Uint8Array, signature: Uint8Array, nonce: Uint8Array, id: string): boolean {
  try {
    if (publicKey.length !== 32 || signature.length !== 64) return false;
    return ed25519.verify(signature, relayChallengeMessage(nonce, id), publicKey);
  } catch {
    return false;
  }
}

export function dh(secretKey: Uint8Array, remotePublic: Uint8Array): Uint8Array {
  try {
    if (secretKey.length !== 32 || remotePublic.length !== 32) fail('dh_failed');
    const shared = x25519.getSharedSecret(secretKey, remotePublic);
    if (shared.length !== 32) fail('dh_failed');
    return shared;
  } catch (e) {
    if (e instanceof Error && e.name === 'LinkError') throw e;
    fail('dh_failed');
  }
}

