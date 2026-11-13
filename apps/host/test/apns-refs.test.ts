import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { RpcError } from '@idx/protocol/rpc';
import { openDatabase } from '../src/db/database.js';
import { b64urlEncode } from '../src/phone/b64url.js';
import { apnsPushRefKey } from '../src/phone/apns-refs.js';
import { APNS_LOCK_SCREEN_COMMAND_KEY, lockScreenShowsCommand } from '../src/phone/lock-screen-deny.js';
import { PhoneService } from '../src/phone/phone-service.js';
import type { SealedSecrets } from '../src/phone/link-keys.js';

const TOKEN = 'ab'.repeat(32);
const TOKEN2 = 'cd'.repeat(32);
const PEM = '-----BEGIN PRIVATE KEY-----\nnot-a-real-key\n-----END PRIVATE KEY-----';

function world() {
  const db = openDatabase(':memory:');
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('useAnywhere', JSON.stringify(true));
  const rows = new Map<string, string>();
  let n = 0;
  const logs: string[] = [];
  const secrets: SealedSecrets = {
    async whenUnlocked() {},
    put(plaintext) { const id = `ref-${++n}`; rows.set(id, plaintext); return id; },
    read(ref) { const v = rows.get(ref); if (v === undefined) throw new Error('missing'); return v; },
    remove(ref) { rows.delete(ref); },
  };
  const phone = new PhoneService({
    db, now: () => 1, log: (m) => { logs.push(m); }, broadcast: () => {}, home: '/tmp',
    projects: () => [], upstreamUrl: () => 'ws://127.0.0.1', staticDir: null, secrets,
    push: { describe: () => null, badge: () => 0, initialAttention: [] },
  });
  const added = phone.store.add('iPhone', 1);
  if (!added) throw new Error('device');
  return { db, rows, logs, phone, deviceId: added.device.id };
}

describe('APNs push ref', () => {
  it('saves, rotates and removes the token and push key, and neither value is logged', async () => {
    const { db, rows, logs, phone, deviceId } = world();
    const key = b64urlEncode(randomBytes(32));
    const key2 = b64urlEncode(randomBytes(32));
    await phone.registerApns(deviceId, TOKEN, key);
    const ref = JSON.parse((db.prepare('SELECT value FROM settings WHERE key = ?').get(apnsPushRefKey(deviceId)) as { value: string }).value) as string;
    expect(JSON.parse(rows.get(ref)!)).toEqual({ v: 1, token: TOKEN, k: key });
    const stored = phone.store.devices().find((d) => d.id === deviceId);
    expect(stored?.alerts?.subscriptions?.apns).toEqual({ token: TOKEN, deviceId });

    await phone.registerApns(deviceId, TOKEN2, key2);
    expect(rows.size).toBe(1);
    const ref2 = JSON.parse((db.prepare('SELECT value FROM settings WHERE key = ?').get(apnsPushRefKey(deviceId)) as { value: string }).value) as string;
    expect(JSON.parse(rows.get(ref2)!)).toEqual({ v: 1, token: TOKEN2, k: key2 });
    expect(ref2).not.toBe(ref);

    await phone.revoke(deviceId);
    expect(rows.size).toBe(0);
    expect(db.prepare('SELECT value FROM settings WHERE key = ?').get(apnsPushRefKey(deviceId))).toBeUndefined();

    const joined = logs.join('\n');
    expect(joined).toContain(`apns push key saved (${deviceId})`);
    expect(joined).toContain(`apns push key removed (${deviceId})`);
    expect(joined.includes(TOKEN)).toBe(false);
    expect(joined.includes(TOKEN2)).toBe(false);
    expect(joined.includes(key)).toBe(false);
    expect(joined.includes(key2)).toBe(false);
  });

  it('seals the Apple push key only while Use anywhere is on, and does not log it', async () => {
    const { db, rows, logs, phone } = world();
    await phone.setApnsAuth({ p8: PEM, keyId: 'KEYID12345', teamId: 'TEAMID1234' });
    const ref = JSON.parse((db.prepare('SELECT value FROM settings WHERE key = ?').get('apns:authRef') as { value: string }).value) as string;
    const saved = JSON.parse(rows.get(ref)!) as { p8: string };
    expect(saved.p8).toBe(PEM);
    expect(logs.join('\n').includes(PEM)).toBe(false);
    expect(logs.join('\n').includes('KEYID12345')).toBe(false);

    expect(phone.setLockScreenCommand(false)).toEqual({ ok: true });
    expect(db.prepare('SELECT value FROM settings WHERE key = ?').get(APNS_LOCK_SCREEN_COMMAND_KEY)).toBeUndefined();
    expect(lockScreenShowsCommand(null)).toBe(false);
    expect(phone.setLockScreenCommand(true)).toEqual({ ok: true });
    const shown = JSON.parse((db.prepare('SELECT value FROM settings WHERE key = ?').get(APNS_LOCK_SCREEN_COMMAND_KEY) as { value: string }).value);
    expect(shown).toBe('show');
    expect(lockScreenShowsCommand(shown)).toBe(true);

    db.prepare('UPDATE settings SET value = ? WHERE key = ?').run(JSON.stringify(false), 'useAnywhere');
    await expect(phone.setApnsAuth({ p8: PEM, keyId: 'KEYID12345', teamId: 'TEAMID1234' })).rejects.toBeInstanceOf(RpcError);
    await expect(phone.registerApns('missing', TOKEN, b64urlEncode(randomBytes(32)))).rejects.toBeInstanceOf(RpcError);
  });
});
