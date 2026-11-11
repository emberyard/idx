import { webBytes } from './bytes.js';

/** Ed25519 verify via the Workers WebCrypto. Public keys are raw 32-byte points. */

export async function ed25519Verify(pub: Uint8Array, sig: Uint8Array, message: Uint8Array): Promise<boolean> {
  if (pub.length !== 32 || sig.length !== 64) return false;
  try {
    const key = await crypto.subtle.importKey('raw', webBytes(pub), { name: 'Ed25519' }, false, ['verify']);
    return crypto.subtle.verify({ name: 'Ed25519' }, key, webBytes(sig), webBytes(message));
  } catch {
    return false;
  }
}
