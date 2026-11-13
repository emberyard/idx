import { generateX25519, type KeyPair } from '@idx/link';
import { b64url } from './codec.ts';

const ALG: AlgorithmIdentifier = { name: 'X25519' };

/**
 * The key that stays in IndexedDB. Created with `extractable: false`, so `exportKey` on the private key rejects.
 * `@idx/link` still needs the 32-byte secret to run Noise, and WebCrypto will not return it. That secret is
 * `memory.noise`, held for this page only and never written to IndexedDB. A reload pairs again.
 */
export interface DeviceKey {
  /** Non-extractable X25519 private key. */
  privateKey: CryptoKey;
  publicRaw: Uint8Array;
  /** In-memory Noise identity. Not persisted. */
  noise: KeyPair;
}

export async function createDeviceKey(subtle: SubtleCrypto = crypto.subtle): Promise<DeviceKey> {
  const pair = await subtle.generateKey(ALG, false, ['deriveBits']) as CryptoKeyPair;
  if (pair.privateKey.extractable !== false) throw new Error('device key must be extractable: false');
  const publicRaw = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
  if (publicRaw.length !== 32) throw new Error('public key');
  const noise = generateX25519();
  return { privateKey: pair.privateKey, publicRaw, noise };
}

/** What IndexedDB is allowed to hold. No Noise secret. */
export interface StoredKey {
  privateKey: CryptoKey;
  publicRaw: Uint8Array;
}

export function toStored(key: DeviceKey): StoredKey {
  return { privateKey: key.privateKey, publicRaw: key.publicRaw };
}

export function noisePublicB64(key: DeviceKey): string {
  return b64url(key.noise.publicKey);
}
