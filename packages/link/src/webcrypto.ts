import type { webcrypto } from 'node:crypto';
import { fail } from './errors.ts';
import type { StaticDh } from './noise.ts';

/**
 * X25519 DH for a non-extractable CryptoKey.
 * `deriveBits` matches noble `x25519.getSharedSecret` for the same scalar.
 * The scalar never enters JavaScript.
 *
 * The argument is `object` because a browser `CryptoKey` and Node's
 * `webcrypto.CryptoKey` are the same operation and different TypeScript types.
 */
export function webCryptoStaticDh(privateKey: object, subtle: object = crypto.subtle): StaticDh {
  const key = privateKey as webcrypto.CryptoKey;
  const api = subtle as webcrypto.SubtleCrypto;
  return {
    async sharedSecret(remotePublic: Uint8Array): Promise<Uint8Array> {
      if (remotePublic.length !== 32) fail('dh_failed');
      // Copy the view. importKey reads the underlying buffer, not the view window.
      const raw = new Uint8Array(remotePublic);
      try {
        const pub = await api.importKey('raw', raw, { name: 'X25519' }, false, []);
        const bits = await api.deriveBits({ name: 'X25519', public: pub }, key, 256);
        const out = new Uint8Array(bits);
        if (out.length !== 32) fail('dh_failed');
        return out;
      } catch (e) {
        if (e instanceof Error && e.name === 'LinkError') throw e;
        fail('dh_failed');
      }
    },
  };
}
