import type { KeyPair } from '@idx/link';
import * as SecureStore from 'expo-secure-store';
import { KEYCHAIN_OPTIONS, type PairedHost } from '../hosts';
import { b64urlDecode, b64urlEncode } from './b64';

/** Device static secret. Its own Keychain item: this device only, not synchronisable. */
export const DEVICE_STATIC_KEY = 'idx.link.deviceStatic';

const SECRET_LEN = 32;

export async function saveDeviceStatic(key: KeyPair): Promise<void> {
  if (key.secretKey.length !== SECRET_LEN || key.publicKey.length !== SECRET_LEN) throw new Error('key');
  const payload = JSON.stringify({ s: b64urlEncode(key.secretKey), p: b64urlEncode(key.publicKey) });
  await SecureStore.setItemAsync(DEVICE_STATIC_KEY, payload, KEYCHAIN_OPTIONS);
}

export async function loadDeviceStatic(): Promise<KeyPair | null> {
  let raw: string | null = null;
  try {
    raw = await SecureStore.getItemAsync(DEVICE_STATIC_KEY, KEYCHAIN_OPTIONS);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { s?: unknown; p?: unknown };
    if (typeof parsed.s !== 'string' || typeof parsed.p !== 'string') return null;
    const secretKey = b64urlDecode(parsed.s);
    const publicKey = b64urlDecode(parsed.p);
    if (secretKey.length !== SECRET_LEN || publicKey.length !== SECRET_LEN) return null;
    return { secretKey, publicKey };
  } catch {
    return null;
  }
}

export async function wipeDeviceStatic(): Promise<void> {
  try { await SecureStore.deleteItemAsync(DEVICE_STATIC_KEY, KEYCHAIN_OPTIONS); } catch { /* already gone */ }
}

/** A relay host is ignored while Use anywhere is off, even when the Keychain still has its address. */
export function hostForSession(host: PairedHost | null, anywhere: boolean): PairedHost | null {
  if (!host) return null;
  if (host.relay && !anywhere) return null;
  return host;
}
