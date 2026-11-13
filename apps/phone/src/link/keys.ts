import { webCryptoStaticDh, type StaticDh } from '@idx/link';
import { b64url } from './codec.ts';

const ALG: AlgorithmIdentifier = { name: 'X25519' };

/**
 * The key that stays in IndexedDB. `extractable: false`, so `exportKey` on the private key rejects.
 * Noise DH calls `crypto.subtle.deriveBits` on this key. The 32-byte scalar is never a JavaScript value.
 * The relay token is not stored. A reload pairs again.
 */
export interface DeviceKey {
  /** Non-extractable X25519 private key. */
  privateKey: CryptoKey;
  /** Noise static public key. This is the same key WebCrypto holds. */
  publicRaw: Uint8Array;
  /** DH for `privateKey`. Does not expose the scalar. */
  staticDh: StaticDh;
}

export async function createDeviceKey(subtle: SubtleCrypto = crypto.subtle): Promise<DeviceKey> {
  const pair = await subtle.generateKey(ALG, false, ['deriveBits']) as CryptoKeyPair;
  if (pair.privateKey.extractable !== false) throw new Error('device key must be extractable: false');
  const publicRaw = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
  if (publicRaw.length !== 32) throw new Error('public key');
  return { privateKey: pair.privateKey, publicRaw, staticDh: webCryptoStaticDh(pair.privateKey, subtle) };
}

/** What IndexedDB is allowed to hold. No Noise secret and no relay token. */
export interface StoredKey {
  privateKey: CryptoKey;
  publicRaw: Uint8Array;
}

export function toStored(key: DeviceKey): StoredKey {
  return { privateKey: key.privateKey, publicRaw: key.publicRaw };
}

export function noisePublicB64(key: DeviceKey): string {
  return b64url(key.publicRaw);
}
