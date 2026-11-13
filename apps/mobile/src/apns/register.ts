const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function b64urlEncode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = i + 1 < bytes.length ? bytes[i + 1] ?? 0 : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] ?? 0 : 0;
    const n = (b0 << 16) | (b1 << 8) | b2;
    out += ALPHA[(n >> 18) & 63];
    out += ALPHA[(n >> 12) & 63];
    if (i + 1 < bytes.length) out += ALPHA[(n >> 6) & 63];
    if (i + 2 < bytes.length) out += ALPHA[n & 63];
  }
  return out;
}

/** What `expo-secure-store` must be given so the notification service extension can read the same item. */
export const PUSH_KEY_STORE = {
  key: 'idx.apns.pushKey',
  keychainService: 'idx.apns',
  accessGroup: 'dev.emberyard.idx.phone.push',
  keychainAccessible: 'AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY',
} as const;

/**
 * After pairing, and again when the APNs device token changes, the phone sends this on the encrypted session
 * (`phone.apns.register`). The Mac seals the token and the key. The same key bytes are written to the shared
 * Keychain group (`rememberPushKey`) for the notification service extension.
 */
export function apnsRegisterParams(token: string, key: Uint8Array): { token: string; key: string } {
  return { token: token.toLowerCase(), key: b64urlEncode(key) };
}

export async function rememberPushKey(
  key: Uint8Array,
  write: (name: string, value: string, options: { keychainService: string; accessGroup: string; keychainAccessible: 'AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY' }) => Promise<void>,
): Promise<void> {
  await write(PUSH_KEY_STORE.key, b64urlEncode(key), {
    keychainService: PUSH_KEY_STORE.keychainService,
    accessGroup: PUSH_KEY_STORE.accessGroup,
    keychainAccessible: PUSH_KEY_STORE.keychainAccessible,
  });
}

/** A fresh per-device push key. 32 bytes, from the caller’s CSPRNG. */
export function shouldSendApnsRegister(input: { paired: boolean; token: string; previousToken: string | null }): boolean {
  if (!input.paired || input.token.length === 0) return false;
  return input.previousToken === null || input.previousToken.toLowerCase() !== input.token.toLowerCase();
}
