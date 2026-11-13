import type { Db } from '../db/database.js';
import type { SealedSecrets } from './link-keys.js';
import { useAnywhereEnabled } from './link.js';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { PHONE_REMOTE } from '@idx/protocol/config';

const A = PHONE_REMOTE.push.apns;

/** Settings row. The value is the secret-store ref, never the token or the key. */
export function apnsPushRefKey(deviceId: string): string {
  return `apns:pushRef:${deviceId}`;
}

/** Settings row for the Apple `.p8` material. The value is a secret-store ref. */
export const APNS_AUTH_REF_KEY = 'apns:authRef';

const TOKEN = /^[0-9a-f]{64,200}$/i;
const APPLE_ID = /^[A-Za-z0-9]{10}$/;

function setting(db: Db, key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  if (!row) return null;
  try {
    const v = JSON.parse(row.value) as unknown;
    return typeof v === 'string' && v.length > 0 ? v : null;
  } catch {
    return null;
  }
}

function writeSetting(db: Db, key: string, ref: string): void {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(ref));
}

function clearSetting(db: Db, key: string): void {
  db.prepare('DELETE FROM settings WHERE key = ?').run(key);
}

/**
 * The phone sent its APNs device token and a fresh push key on the encrypted session.
 * Both are sealed together. The log line names the device only.
 */
export async function saveApnsPushRef(
  db: Db,
  secrets: SealedSecrets,
  deviceId: string,
  token: string,
  key: string,
  log: (line: string) => void,
): Promise<void> {
  if (!useAnywhereEnabled(db)) throw new RpcError(RpcErrorCode.Conflict, 'Use anywhere is off');
  if (!TOKEN.test(token) || key.length === 0) throw new RpcError(RpcErrorCode.InvalidParams, 'That is not an iPhone push token from this app.');
  await secrets.whenUnlocked(A.unlockMs);
  const rowKey = apnsPushRefKey(deviceId);
  const old = setting(db, rowKey);
  const ref = secrets.put(JSON.stringify({ v: 1, token: token.toLowerCase(), k: key }), 'iPhone push');
  writeSetting(db, rowKey, ref);
  if (old && old !== ref) secrets.remove(old);
  log(`apns push key saved (${deviceId})`);
}

/** The device was removed. The sealed token and push key go with it. */
export function removeApnsPushRef(db: Db, secrets: Pick<SealedSecrets, 'remove'>, deviceId: string, log: (line: string) => void): void {
  const rowKey = apnsPushRefKey(deviceId);
  const old = setting(db, rowKey);
  if (old) secrets.remove(old);
  clearSetting(db, rowKey);
  if (old) log(`apns push key removed (${deviceId})`);
}

/**
 * Settings stores the Apple push key (`.p8`, key id, team id). There is no screen for it yet.
 * Refused while Use anywhere is off. The log line does not include the key.
 */
export async function saveApnsAuth(
  db: Db,
  secrets: SealedSecrets,
  input: { p8: string; keyId: string; teamId: string },
  log: (line: string) => void,
): Promise<void> {
  if (!useAnywhereEnabled(db)) throw new RpcError(RpcErrorCode.Conflict, 'Use anywhere is off');
  if (!input.p8.includes('PRIVATE KEY') || !APPLE_ID.test(input.keyId) || !APPLE_ID.test(input.teamId)) {
    throw new RpcError(RpcErrorCode.InvalidParams, 'That Apple push key could not be saved.');
  }
  await secrets.whenUnlocked(A.unlockMs);
  const old = setting(db, APNS_AUTH_REF_KEY);
  const ref = secrets.put(JSON.stringify({ v: 1, p8: input.p8, keyId: input.keyId, teamId: input.teamId }), 'Apple push key');
  writeSetting(db, APNS_AUTH_REF_KEY, ref);
  if (old && old !== ref) secrets.remove(old);
  log('apns auth key saved');
}
