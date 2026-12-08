import { requireOptionalNativeModule } from 'expo';
import type { DeviceSecurity } from '@idx/phone-relay/link';

/**
 * IDX-1347: what this iPhone app binary can do for the sealed home Wi-Fi path and the silent step-up. Both native parts must be in
 * the binary: a secure random source (first-party `expo-crypto`, `getRandomValues`) and the device key (local module
 * `modules/idx-device-key`: a P-256 key in the Secure Enclave with no user-presence flag, so signing shows no prompt). A binary built
 * before this change has neither: `deviceSecurity()` is null and the app behaves exactly as before (plain home Wi-Fi, no key).
 * Nothing here prompts, shows anything, or changes a screen.
 */
export type { DeviceSecurity } from '@idx/phone-relay/link';

interface DeviceKeyNative {
  readonly secureEnclave: boolean;
  publicKey(tag: string): Promise<string>;
  /** Whether the key with this tag really lives in the Secure Enclave (false for the Keychain fallback). */
  inEnclave?(tag: string): Promise<boolean>;
  sign(tag: string, message: Uint8Array): Promise<Uint8Array>;
}

/** One key for the app (the Nightly app has its own bundle id, so its own Keychain and key). */
export const DEVICE_KEY_TAG = 'idx.device-key.v1';

function nativeSecurity(): DeviceSecurity | null {
  let key: DeviceKeyNative | null = null;
  let cryptoNative: unknown = null;
  try {
    key = requireOptionalNativeModule<DeviceKeyNative>('IdxDeviceKey');
    cryptoNative = requireOptionalNativeModule('ExpoCrypto');
  } catch {
    return null;
  }
  if (!key || !cryptoNative) return null;
  // Loaded only once the native part is known to be there: in an older binary the package would throw on import.
  let getRandomValues: ((a: Uint8Array) => Uint8Array) | null = null;
  try {
    getRandomValues = (require('expo-crypto') as { getRandomValues: (a: Uint8Array) => Uint8Array }).getRandomValues;
  } catch {
    return null;
  }
  const k = key;
  const fill = getRandomValues;
  // Known once the key exists: read from the key itself, never assumed from the device.
  let enclave = false;
  return {
    get secureEnclave() { return enclave; },
    random(n) {
      const out = new Uint8Array(n);
      fill(out);
      // A source that leaves the buffer all zero is broken: never use it.
      if (n >= 16 && out.every((b) => b === 0)) throw new Error('random');
      return out;
    },
    async publicKey() {
      const pub = await k.publicKey(DEVICE_KEY_TAG);
      enclave = (await k.inEnclave?.(DEVICE_KEY_TAG).catch(() => false)) === true;
      return pub;
    },
    async sign(message) { return new Uint8Array(await k.sign(DEVICE_KEY_TAG, message)); },
  };
}

let cached: DeviceSecurity | null | undefined;

/** Tests and the fixture build set this; `undefined` = detect the real native parts. */
export const deviceSecurityOverride: { current: DeviceSecurity | null | undefined } = { current: undefined };

/** The device's security parts, or null when this binary lacks them (then nothing new is used). */
export function deviceSecurity(): DeviceSecurity | null {
  if (deviceSecurityOverride.current !== undefined) return deviceSecurityOverride.current;
  if (cached === undefined) cached = nativeSecurity();
  return cached;
}

/**
 * IDX-1685: the encrypted relay needs only a secure random source, not the device key. `expo-crypto`'s `getRandomValues` is already in
 * every binary that has the sealed home path; a binary from before it has no `ExpoCrypto` module, so this is null there (nothing new
 * is used, and a relay QR says the app must be updated). No native module is added for this.
 */
let cachedRandom: ((n: number) => Uint8Array) | null | undefined;
export const relayRandomOverride: { current: ((n: number) => Uint8Array) | null | undefined } = { current: undefined };

export function relayRandom(): ((n: number) => Uint8Array) | null {
  if (relayRandomOverride.current !== undefined) return relayRandomOverride.current;
  const sec = deviceSecurity();
  if (sec) return (n) => sec.random(n);
  if (cachedRandom === undefined) {
    cachedRandom = null;
    try {
      if (requireOptionalNativeModule('ExpoCrypto')) {
        const fill = (require('expo-crypto') as { getRandomValues: (a: Uint8Array) => Uint8Array }).getRandomValues;
        cachedRandom = (n) => {
          const out = new Uint8Array(n);
          fill(out);
          if (n >= 16 && out.every((b) => b === 0)) throw new Error('random');
          return out;
        };
      }
    } catch { cachedRandom = null; }
  }
  return cachedRandom;
}
