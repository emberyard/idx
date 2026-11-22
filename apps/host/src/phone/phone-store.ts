import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_RELAY } from '@idx/protocol/config-phone-relay';
import { keyIdOf, pskFromB64 } from '@idx/phone-relay';
import { macId as linkMacId } from '@idx/link';
import type { Db } from '../db/database.js';

const CONFIG_KEY = 'phone:config';
const DEVICES_KEY = 'phone:devices';
const VAPID_KEY = 'phone:vapid';
/** Room id and per-phone secrets. Kept off the config row so a status log cannot print them. */
const RELAY_KEY = 'phone:relay';
/** IDX-1335: the seed of this Mac's step-up id. */
const STEPUP_KEY = 'phone:stepup';
/** IDX-1347: the sealed home Wi-Fi path: this Mac's link id, the one-time QR secret and each phone's secret. Kept off the config row. */
const LINK_KEY = 'phone:link';

const Config = z.object({ enabled: z.boolean(), lan: z.boolean(), port: z.number().int().min(PHONE_REMOTE.portRange.min).max(PHONE_REMOTE.portRange.max),
  /** IDX-1113: the address a phone uses away from home (https, set by the person); absent = none. */
  away: z.string().nullable().optional(),
  /** Relay server base. Null or absent means the relay is off. */
  relay: z.string().nullable().optional(),
  /** IDX-1335 (finding 5): Run without asking from the phone, Settings ▸ Phone on the Mac. Absent = on (what every phone could do before). */
  bypassFromPhone: z.boolean().optional(),
  /** IDX-1347: false = unsealed home Wi-Fi connections are refused. Absent = allowed (as before). */
  plainHome: z.boolean().optional(),
});
export type PhoneConfig = z.infer<typeof Config>;
const DEFAULT_CONFIG: PhoneConfig = { enabled: false, lan: false, port: PHONE_REMOTE.defaultPort };

const Kinds = z.object({ approval: z.boolean(), finished: z.boolean(), failed: z.boolean(), stopped: z.boolean(), supervisor: z.boolean(), limit: z.boolean() }).partial();
/** IDX-624 S2: a phone's alerts. Absent values are the defaults (`PHONE_REMOTE.push.defaults`); Reset removes them. */
const StoredAlerts = z.object({
  enabled: z.boolean().optional(),
  kinds: Kinds.optional(),
  /** One subscription per channel (webpush now; apns / fcm later), each in its channel's own shape (checked by that channel). */
  subscriptions: z.record(z.string(), z.unknown()).optional(),
  problem: z.union([z.literal('gone'), z.number().int()]).optional(),
  lastSentAt: z.number().optional(),
});
export type StoredAlerts = z.infer<typeof StoredAlerts>;
const Vapid = z.object({ publicKey: z.string().min(1), privateKey: z.string().min(1) });

const StoredDevice = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  tokenHash: z.string().regex(/^[0-9a-f]{64}$/),
  pairedAt: z.number(),
  lastSeenAt: z.number().optional(),
  lastVia: z.enum(['tailscale', 'lan', 'away', 'relay']).optional(),
  alerts: StoredAlerts.optional(),
  /** IDX-746: what the phone last told us about itself (handshake or pairing); versions only. */
  app: z.object({ version: z.string().optional(), protocol: z.object({ current: z.number().int(), min: z.number().int() }).optional() }).optional(),
  /** IDX-1335: the phone's step-up public key (P-256, base64), given once in its pairing request; never changed after. Absent = it cannot confirm Bypass. */
  stepUpKey: z.string().regex(PHONE_REMOTE.stepUp.keyPattern).optional(),
  /** IDX-1347: when the key was registered after pairing (trust on first use, over the phone's own connection). Absent = it came with the pairing. */
  stepUpKeyLaterAt: z.number().optional(),
  /**
   * IDX-1347: this phone's token was only ever handed out encrypted (inside the seal, or in an encrypted `phone.link.enroll` reply that
   * the phone has since used). Such a token is refused on plain home Wi-Fi: it is never meant to travel there.
   */
  tokenSealed: z.boolean().optional(),
  /** IDX-1347: the token `phone.link.enroll` handed out, until the phone first uses it (then it replaces `tokenHash`). */
  nextTokenHash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  /** IDX-1347: when the phone last opened a sealed session with its own sealed secret (it proved it holds it). */
  linkProvenAt: z.number().optional(),
  /** IDX-1347: when the sealed secret was set after pairing (enrolled over an encrypted path). */
  linkLaterAt: z.number().optional(),
});
export type StoredDevice = z.infer<typeof StoredDevice>;

const RelaySecrets = z.object({
  roomId: z.string().regex(PHONE_RELAY.roomRe),
  pending: z.object({ psk: z.string().regex(PHONE_RELAY.pskRe), expiresAt: z.number() }).optional(),
  devices: z.record(z.string(), z.string().regex(PHONE_RELAY.pskRe)),
});
type RelaySecrets = z.infer<typeof RelaySecrets>;

const LinkSecrets = z.object({
  roomId: z.string().regex(PHONE_RELAY.roomRe),
  pending: z.object({ psk: z.string().regex(PHONE_RELAY.pskRe), expiresAt: z.number() }).optional(),
  devices: z.record(z.string(), z.string().regex(PHONE_RELAY.pskRe)),
});
type LinkSecrets = z.infer<typeof LinkSecrets>;

const hash = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex');

const keyMatches = (pskB64: string, keyId: Uint8Array): boolean => {
  const psk = pskFromB64(pskB64);
  if (!psk) return false;
  const id = keyIdOf(psk);
  psk.fill(0);
  return id.length === keyId.length && timingSafeEqual(id, keyId);
};

/**
 * IDX-624: the phone remote's own rows in the `settings` table (no migration): its switch, and the paired phones. A device
 * token is shown once (in the pairing reply's cookie) and only its SHA-256 is kept here.
 */
export class PhoneStore {
  /** IDX-1113: the Nightly host passes its own default port, so it can listen beside the stable app. A saved port wins. */
  constructor(private readonly db: Db, private readonly defaultPort: number = PHONE_REMOTE.defaultPort) {}

  private read<T>(key: string, schema: z.ZodType<T>, fallback: T): T {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    if (!row) return fallback;
    try {
      const parsed = schema.safeParse(JSON.parse(row.value));
      return parsed.success ? parsed.data : fallback;
    } catch {
      return fallback;
    }
  }

  private write(key: string, value: unknown): void {
    this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
  }

  config(): PhoneConfig {
    return this.read(CONFIG_KEY, Config, { ...DEFAULT_CONFIG, port: this.defaultPort });
  }

  setConfig(patch: { [K in keyof PhoneConfig]?: PhoneConfig[K] | undefined }): PhoneConfig {
    const next = Config.parse({ ...this.config(), ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) });
    this.write(CONFIG_KEY, next);
    return next;
  }

  /**
   * IDX-1335: this Mac's id inside step-up challenges (`@idx/link` macId of 32 random bytes made once and kept here). It only names the Mac
   * in the signed bytes; it is not a secret and not a key.
   */
  stepUpMacId(): string {
    let seed = this.read(STEPUP_KEY, z.string().regex(/^[0-9a-f]{64}$/).nullable(), null);
    if (!seed) { seed = randomBytes(32).toString('hex'); this.write(STEPUP_KEY, seed); }
    return linkMacId(new Uint8Array(Buffer.from(seed, 'hex')));
  }

  devices(): StoredDevice[] {
    return this.read(DEVICES_KEY, z.array(StoredDevice), []);
  }

  /** A new device and its token (returned once, never stored). Null when `PHONE_REMOTE.maxDevices` are paired. */
  add(name: string, now: number, stepUpKey?: string | undefined, sealed = false): { device: StoredDevice; token: string } | null {
    const devices = this.devices();
    if (devices.length >= PHONE_REMOTE.maxDevices) return null;
    const token = randomBytes(PHONE_REMOTE.tokenBytes).toString('hex');
    const device: StoredDevice = { id: randomUUID(), name, tokenHash: hash(token), pairedAt: now, ...(stepUpKey ? { stepUpKey } : {}), ...(sealed ? { tokenSealed: true } : {}) };
    this.write(DEVICES_KEY, [...devices, device]);
    return { device, token };
  }

  /** The device this token belongs to (compared in constant time against every stored hash, the pending enrolled token included). */
  find(token: string | null | undefined): StoredDevice | null {
    return this.credential(token)?.device ?? null;
  }

  /**
   * IDX-1347: the device of a token and how it may be used. `sealedOnly` = never accepted on plain home Wi-Fi (an encrypted-only token,
   * or the one `phone.link.enroll` just handed out); `next` = it is that pending token (the caller promotes it once it is accepted).
   */
  credential(token: string | null | undefined): { device: StoredDevice; sealedOnly: boolean; next: boolean } | null {
    if (typeof token !== 'string' || !/^[0-9a-f]+$/.test(token) || token.length !== PHONE_REMOTE.tokenBytes * 2) return null;
    const probe = Buffer.from(hash(token), 'hex');
    let found: { device: StoredDevice; sealedOnly: boolean; next: boolean } | null = null;
    for (const d of this.devices()) {
      const cur = timingSafeEqual(probe, Buffer.from(d.tokenHash, 'hex'));
      const nxt = timingSafeEqual(probe, Buffer.from(d.nextTokenHash ?? d.tokenHash, 'hex')) && d.nextTokenHash !== undefined;
      if (cur) found = { device: d, sealedOnly: d.tokenSealed === true, next: false };
      else if (nxt) found = { device: d, sealedOnly: true, next: true };
    }
    return found;
  }

  /** IDX-1347: a new token for this phone, handed out encrypted with its sealed secret. The old one works until the phone uses this one. */
  issueNextToken(id: string): string | null {
    const devices = this.devices();
    const i = devices.findIndex((d) => d.id === id);
    if (i < 0) return null;
    const token = randomBytes(PHONE_REMOTE.tokenBytes).toString('hex');
    devices[i] = { ...devices[i]!, nextTokenHash: hash(token) };
    this.write(DEVICES_KEY, devices);
    return token;
  }

  /** IDX-1347: the phone used its new token: the old one is gone, and the new one is never accepted on plain home Wi-Fi. */
  promoteToken(id: string): void {
    const devices = this.devices();
    const i = devices.findIndex((d) => d.id === id);
    const d = devices[i];
    if (!d?.nextTokenHash) return;
    const { nextTokenHash, ...rest } = d;
    devices[i] = { ...rest, tokenHash: nextTokenHash, tokenSealed: true };
    this.write(DEVICES_KEY, devices);
  }

  /** IDX-1347: the phone opened a sealed session with its own secret. */
  markLinkProven(id: string, now: number): void {
    const devices = this.devices();
    const i = devices.findIndex((d) => d.id === id);
    if (i < 0) return;
    devices[i] = { ...devices[i]!, linkProvenAt: now };
    this.write(DEVICES_KEY, devices);
  }

  /**
   * IDX-1113: the device whose stored token hash this is (the Nightly update key: SHA-256 hex of the token). Constant time
   * against every stored hash. Accepted only on the Nightly phone-update routes, never for the socket or RPC.
   */
  findByHash(tokenHash: string | null | undefined): StoredDevice | null {
    if (typeof tokenHash !== 'string' || !/^[0-9a-f]{64}$/.test(tokenHash)) return null;
    const probe = Buffer.from(tokenHash, 'hex');
    let found: StoredDevice | null = null;
    for (const d of this.devices()) {
      if (timingSafeEqual(probe, Buffer.from(d.tokenHash, 'hex'))) found = d;
    }
    return found;
  }

  touch(id: string, now: number, via: 'tailscale' | 'lan' | 'away' | 'relay'): void {
    const devices = this.devices();
    const i = devices.findIndex((d) => d.id === id);
    if (i < 0) return;
    devices[i] = { ...devices[i]!, lastSeenAt: now, lastVia: via };
    this.write(DEVICES_KEY, devices);
  }

  /** IDX-746: remember the phone's app version and protocol (already validated by the caller). */
  setApp(id: string, app: { version?: string | undefined; protocol?: { current: number; min: number } | undefined }): void {
    const devices = this.devices();
    const i = devices.findIndex((d) => d.id === id);
    if (i < 0) return;
    const prev = devices[i]!.app ?? {};
    devices[i] = { ...devices[i]!, app: { ...(app.version ?? prev.version ? { version: app.version ?? prev.version } : {}), ...(app.protocol ?? prev.protocol ? { protocol: app.protocol ?? prev.protocol } : {}) } };
    this.write(DEVICES_KEY, devices);
  }

  /** IDX-624 S2: change one device's alerts (null = no such device, e.g. removed meanwhile). */
  updateAlerts(id: string, change: (a: StoredAlerts) => StoredAlerts): StoredDevice | null {
    const devices = this.devices();
    const i = devices.findIndex((d) => d.id === id);
    if (i < 0) return null;
    const next = { ...devices[i]!, alerts: StoredAlerts.parse(change(devices[i]!.alerts ?? {})) };
    devices[i] = next;
    this.write(DEVICES_KEY, devices);
    return next;
  }

  /** IDX-624 S2: the VAPID key pair, made once on first use and kept in this database (owner-only data folder). */
  vapid(make: () => { publicKey: string; privateKey: string }, valid: (k: { publicKey: string; privateKey: string }) => boolean): { publicKey: string; privateKey: string } {
    const have = this.read(VAPID_KEY, Vapid.nullable(), null);
    if (have && valid(have)) return have;
    const fresh = make();
    this.write(VAPID_KEY, fresh);
    return fresh;
  }

  /** Removing a phone removes everything kept for it, its push subscription and its relay secret included. */
  remove(id: string): boolean {
    const devices = this.devices();
    const next = devices.filter((d) => d.id !== id);
    if (next.length === devices.length) return false;
    this.write(DEVICES_KEY, next);
    this.dropRelay(id);
    this.dropLink(id);
    return true;
  }

  private relaySecrets(): RelaySecrets | null {
    return this.read(RELAY_KEY, RelaySecrets.nullable(), null);
  }

  /** The room id, made once. A later change of the relay address replaces it. */
  ensureRelayRoom(): string {
    const cur = this.relaySecrets();
    if (cur) return cur.roomId;
    const roomId = randomBytes(PHONE_RELAY.roomBytes).toString('hex');
    this.write(RELAY_KEY, { roomId, devices: {} });
    return roomId;
  }

  /** A new room. Every phone secret is dropped, so phones pair again. */
  rotateRelayRoom(): string {
    const roomId = randomBytes(PHONE_RELAY.roomBytes).toString('hex');
    this.write(RELAY_KEY, { roomId, devices: {} });
    return roomId;
  }

  wipeRelay(): void {
    this.db.prepare('DELETE FROM settings WHERE key = ?').run(RELAY_KEY);
  }

  /** The secret in the QR. A new code replaces the previous one. */
  setRelayPending(psk: string, expiresAt: number): void {
    const cur = this.relaySecrets() ?? { roomId: this.ensureRelayRoom(), devices: {} };
    this.write(RELAY_KEY, { roomId: cur.roomId, devices: cur.devices, pending: { psk, expiresAt } });
  }

  /** Drops the QR secret only when it is the one this handshake used. A newer QR is left alone. */
  clearRelayPendingIf(keyId: Uint8Array): void {
    const cur = this.relaySecrets();
    if (!cur?.pending || !keyMatches(cur.pending.psk, keyId)) return;
    this.write(RELAY_KEY, { roomId: cur.roomId, devices: cur.devices });
  }

  /** The secret agreed after pairing. The QR secret is dropped when it is the one this handshake used. */
  bindRelay(deviceId: string, psk: string, keyId: Uint8Array | null): void {
    const cur = this.relaySecrets() ?? { roomId: this.ensureRelayRoom(), devices: {} };
    const pending = cur.pending && keyId && keyMatches(cur.pending.psk, keyId) ? undefined : cur.pending;
    this.write(RELAY_KEY, { roomId: cur.roomId, devices: { ...cur.devices, [deviceId]: psk }, ...(pending ? { pending } : {}) });
  }

  dropRelay(deviceId: string): void {
    const cur = this.relaySecrets();
    if (!cur || !(deviceId in cur.devices)) return;
    const devices = { ...cur.devices };
    delete devices[deviceId];
    this.write(RELAY_KEY, { roomId: cur.roomId, devices, ...(cur.pending ? { pending: cur.pending } : {}) });
  }

  /**
   * The secret for this key id, or null. Every saved secret is checked. The caller wipes the returned copy.
   * An expired QR secret is checked and then ignored.
   */
  pskForKey(keyId: Uint8Array, now: number): Uint8Array | null {
    if (keyId.length !== PHONE_RELAY.keyIdBytes) return null;
    const cur = this.relaySecrets();
    if (!cur) return null;
    let found: Uint8Array | null = null;
    const consider = (pskB64: string, ok: boolean): void => {
      const psk = pskFromB64(pskB64);
      if (!psk) return;
      const id = keyIdOf(psk);
      const match = id.length === keyId.length && timingSafeEqual(id, keyId);
      if (match && ok && !found) found = psk;
      else psk.fill(0);
    };
    for (const pskB64 of Object.values(cur.devices)) consider(pskB64, true);
    if (cur.pending) consider(cur.pending.psk, cur.pending.expiresAt > now);
    return found;
  }

  /**
   * IDX-1347: a phone that paired before it had a device key registers it once (trust on first use). The same key again is a no-op; a
   * phone that already has a different key keeps it. Returns what happened.
   */
  registerStepUpKey(id: string, key: string, now: number): 'added' | 'same' | 'taken' | 'gone' {
    const devices = this.devices();
    const i = devices.findIndex((d) => d.id === id);
    if (i < 0) return 'gone';
    const d = devices[i]!;
    if (d.stepUpKey) return d.stepUpKey === key ? 'same' : 'taken';
    devices[i] = { ...d, stepUpKey: key, stepUpKeyLaterAt: now };
    this.write(DEVICES_KEY, devices);
    return 'added';
  }

  private linkSecrets(): LinkSecrets | null {
    return this.read(LINK_KEY, LinkSecrets.nullable(), null);
  }

  /** IDX-1347: this Mac's link id (bound into the seal's transcript), made once. Not a secret. */
  linkRoom(): string {
    const cur = this.linkSecrets();
    if (cur) return cur.roomId;
    const roomId = randomBytes(PHONE_RELAY.roomBytes).toString('hex');
    this.write(LINK_KEY, { roomId, devices: {} });
    return roomId;
  }

  /** The one-time sealed-path secret in a pairing QR. A new QR replaces it. */
  setLinkPending(psk: string, expiresAt: number): void {
    const roomId = this.linkRoom();
    const cur = this.linkSecrets()!;
    this.write(LINK_KEY, { roomId, devices: cur.devices, pending: { psk, expiresAt } });
  }

  /** Drops the QR secret: it was used, or it was seen in a plain request line. With `keyId`, only when it is that one. */
  clearLinkPending(keyId?: Uint8Array | null): void {
    const cur = this.linkSecrets();
    if (!cur?.pending) return;
    if (keyId && !keyMatches(cur.pending.psk, keyId)) return;
    this.write(LINK_KEY, { roomId: cur.roomId, devices: cur.devices });
  }

  /** True when this text is the current QR secret (compared in constant time). */
  isLinkPending(psk: string): boolean {
    const cur = this.linkSecrets();
    if (!cur?.pending || psk.length !== cur.pending.psk.length) return false;
    return timingSafeEqual(Buffer.from(psk), Buffer.from(cur.pending.psk));
  }

  /**
   * A phone's sealed-path secret (replaces any earlier one). The QR secret is dropped when it is the one this handshake used. `laterAt` =
   * set after pairing (enrolled): recorded for Settings. Either way the phone has not proved it holds the new secret yet.
   */
  bindLink(deviceId: string, psk: string, keyId: Uint8Array | null, laterAt?: number): void {
    const roomId = this.linkRoom();
    const cur = this.linkSecrets()!;
    const pending = cur.pending && keyId && keyMatches(cur.pending.psk, keyId) ? undefined : cur.pending;
    this.write(LINK_KEY, { roomId, devices: { ...cur.devices, [deviceId]: psk }, ...(pending ? { pending } : {}) });
    const devices = this.devices();
    const i = devices.findIndex((d) => d.id === deviceId);
    if (i < 0) return;
    const { linkProvenAt: _was, ...rest } = devices[i]!;
    devices[i] = { ...rest, ...(laterAt !== undefined ? { linkLaterAt: laterAt } : {}) };
    this.write(DEVICES_KEY, devices);
  }

  hasLink(deviceId: string): boolean {
    return Object.hasOwn(this.linkSecrets()?.devices ?? {}, deviceId);
  }

  /** The device whose sealed-path secret has this key id (null for the QR secret or none). */
  linkDeviceForKey(keyId: Uint8Array): string | null {
    const cur = this.linkSecrets();
    if (!cur) return null;
    let found: string | null = null;
    for (const [id, psk] of Object.entries(cur.devices)) if (keyMatches(psk, keyId) && found === null) found = id;
    return found;
  }

  dropLink(deviceId: string): void {
    const cur = this.linkSecrets();
    if (!cur || !(deviceId in cur.devices)) return;
    const devices = { ...cur.devices };
    delete devices[deviceId];
    this.write(LINK_KEY, { roomId: cur.roomId, devices, ...(cur.pending ? { pending: cur.pending } : {}) });
  }

  wipeLink(): void {
    this.db.prepare('DELETE FROM settings WHERE key = ?').run(LINK_KEY);
  }

  /** IDX-1347: the sealed-path secret for this key id (a phone's, or the QR one before it expires). The caller wipes the copy. */
  linkPskForKey(keyId: Uint8Array, now: number): Uint8Array | null {
    if (keyId.length !== PHONE_RELAY.keyIdBytes) return null;
    const cur = this.linkSecrets();
    if (!cur) return null;
    let found: Uint8Array | null = null;
    const consider = (pskB64: string, ok: boolean): void => {
      const psk = pskFromB64(pskB64);
      if (!psk) return;
      const id = keyIdOf(psk);
      const match = id.length === keyId.length && timingSafeEqual(id, keyId);
      if (match && ok && !found) found = psk;
      else psk.fill(0);
    };
    for (const pskB64 of Object.values(cur.devices)) consider(pskB64, true);
    if (cur.pending) consider(cur.pending.psk, cur.pending.expiresAt > now);
    return found;
  }
}
