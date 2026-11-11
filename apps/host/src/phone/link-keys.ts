import type { Db } from '../db/database.js';
import { LINK_HOST } from '@idx/protocol';
import { b64urlDecode, b64urlEncode } from './b64url.js';
import { identityFromSecrets, type IdentityStore, type MacIdentity } from './link.js';

/** The settings row holds only the secret store's ref (a random id), never key bytes. */
export const LINK_KEYS_REF = 'link:keysRef';
/** How long the link waits for the desktop to unlock the secret store (Keychain prompt). */
export const LINK_KEYS_UNLOCK_MS = LINK_HOST.keysUnlockMs;

/** The parts of `SecretStore` this needs. The real one seals with AES-256-GCM under a data key held in the Keychain. */
export interface SealedSecrets {
  whenUnlocked(timeoutMs: number): Promise<void>;
  put(plaintext: string, hint: string): string;
  read(ref: string): string;
  remove(ref: string): void;
}

/**
 * IDX-1185 §5.2: the Mac's Noise static key (X25519) and relay key (Ed25519) are sealed in `idx.db` through the existing
 * secret store (IDX-34): AES-256-GCM, the row id as associated data, and the data key unwrapped by the desktop with
 * Electron `safeStorage` (macOS Keychain) only when asked. Nothing here writes key bytes anywhere else, and nothing logs them.
 * Locked or unavailable store → `load` throws and Use anywhere stays off (fail closed: no key in the clear, no new key
 * that would silently replace the paired one).
 */
export function sealedIdentity(db: Db, secrets: SealedSecrets): IdentityStore {
  const refOf = (): string | null => {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(LINK_KEYS_REF) as { value: string } | undefined;
    if (!row) return null;
    try { const v = JSON.parse(row.value) as unknown; return typeof v === 'string' && v.length > 0 ? v : null; } catch { return null; }
  };
  return {
    async load(): Promise<MacIdentity | null> {
      const ref = refOf();
      if (!ref) return null;
      await secrets.whenUnlocked(LINK_KEYS_UNLOCK_MS);
      const parsed = JSON.parse(secrets.read(ref)) as { v?: unknown; x?: unknown; e?: unknown };
      if (parsed.v !== 1 || typeof parsed.x !== 'string' || typeof parsed.e !== 'string') throw new Error('sealed keys are unreadable');
      return identityFromSecrets(b64urlDecode(parsed.x, LINK_HOST.secretBytes), b64urlDecode(parsed.e, LINK_HOST.secretBytes));
    },
    async save(identity: MacIdentity): Promise<void> {
      await secrets.whenUnlocked(LINK_KEYS_UNLOCK_MS);
      const old = refOf();
      const ref = secrets.put(JSON.stringify({ v: 1, x: b64urlEncode(identity.staticKey.secretKey), e: b64urlEncode(identity.relayKey.secretKey) }), `Use anywhere keys · ${identity.macId.slice(0, 6)}`);
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(LINK_KEYS_REF, JSON.stringify(ref));
      if (old && old !== ref) secrets.remove(old);
    },
  };
}
