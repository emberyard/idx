import { createPrivateKey, type KeyObject } from 'node:crypto';
import { SECRETS } from '@idx/protocol/config';
import { PHONE_APNS } from '@idx/protocol/config-phone-alerts';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { PhoneApnsConfig } from '@idx/protocol/schemas';
import type { HostDeps } from '../context.js';
import type { SecretStore } from '../secrets/secret-store.js';

const C = PHONE_APNS.copy;
const ID = new RegExp(`^[A-Z0-9]{${PHONE_APNS.idChars}}$`);
const invalid = (m: string): RpcError => new RpcError(RpcErrorCode.InvalidParams, m);

const fileName = (keyId: string): string => `AuthKey_${keyId}.p8`;

interface Stored { ref: string | null; keyId: string | null; teamId: string | null }
export interface ApnsSigner { key: KeyObject; keyId: string; teamId: string }

/** Apple's push key: a P-256 private key in PEM. Null for anything else; the reason is not kept (it could quote the file). */
export function parseApnsKey(pem: string): KeyObject | null {
  try {
    const k = createPrivateKey({ key: pem, format: 'pem' });
    return k.asymmetricKeyType === 'ec' && k.asymmetricKeyDetails?.namedCurve === 'prime256v1' ? k : null;
  } catch {
    return null;
  }
}

/**
 * Ticket 1899: the person's Apple push key. The key is sealed in the host's secret store and read only to sign a token for Apple; it is
 * never logged and never answered (Settings gets the Key ID, the Team ID and a masked hint). `phone.apns.*` is not on the phone's list.
 */
export class ApnsKeyStore {
  constructor(private readonly deps: Pick<HostDeps, 'db'> & { secrets: Pick<SecretStore, 'status' | 'whenUnlocked' | 'put' | 'read' | 'hint' | 'remove'> }) {}

  config(): PhoneApnsConfig {
    const s = this.stored();
    const locked = this.deps.secrets.status().state === 'unavailable';
    // Apple names the file after the Key ID, so the hint shows no part of the key itself.
    const hint = s.ref && s.keyId && this.deps.secrets.hint(s.ref) !== undefined ? fileName(s.keyId) : null;
    return { ready: hint !== null && s.teamId !== null && !locked, keyHint: hint, keyId: s.keyId, teamId: s.teamId, locked };
  }

  ready(): boolean {
    return this.config().ready;
  }

  async save(p: { key?: string | undefined; keyId: string; teamId: string }): Promise<PhoneApnsConfig> {
    const was = this.stored();
    const keyId = p.keyId.trim().toUpperCase();
    const teamId = p.teamId.trim().toUpperCase();
    if (!ID.test(keyId)) throw invalid(C.badId(C.keyId));
    if (!ID.test(teamId)) throw invalid(C.badId(C.teamId));
    const pem = p.key?.trim() ?? '';
    let ref = was.ref && this.deps.secrets.hint(was.ref) !== undefined ? was.ref : null;
    if (pem !== '') {
      if (!parseApnsKey(pem)) throw invalid(C.badKey);
      try { await this.deps.secrets.whenUnlocked(SECRETS.saveWaitMs); } catch { throw new RpcError(RpcErrorCode.Conflict, C.lockedSave); }
      const fresh = this.deps.secrets.put(pem, fileName(keyId));
      if (was.ref) this.deps.secrets.remove(was.ref);
      ref = fresh;
    }
    if (!ref) throw invalid(C.keyMissing);
    this.write({ ref, keyId, teamId });
    return this.config();
  }

  clear(): PhoneApnsConfig {
    const s = this.stored();
    if (s.ref) this.deps.secrets.remove(s.ref);
    this.write({ ref: null, keyId: null, teamId: null });
    return this.config();
  }

  /** The key for one signature; null when there is none or the secret store does not open. */
  async signer(): Promise<ApnsSigner | null> {
    const s = this.stored();
    if (!s.ref || !s.keyId || !s.teamId) return null;
    try {
      await this.deps.secrets.whenUnlocked(SECRETS.unlockWaitMs);
      const key = parseApnsKey(this.deps.secrets.read(s.ref));
      return key ? { key, keyId: s.keyId, teamId: s.teamId } : null;
    } catch {
      return null;
    }
  }

  private stored(): Stored {
    const row = this.deps.db.prepare('SELECT value FROM settings WHERE key = ?').get(PHONE_APNS.settingsKey) as { value: string } | undefined;
    const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
    try {
      const v = JSON.parse(row?.value ?? '{}') as Partial<Record<keyof Stored, unknown>>;
      return { ref: text(v.ref), keyId: text(v.keyId), teamId: text(v.teamId) };
    } catch {
      return { ref: null, keyId: null, teamId: null };
    }
  }

  private write(s: Stored): void {
    this.deps.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(PHONE_APNS.settingsKey, JSON.stringify(s));
  }
}
