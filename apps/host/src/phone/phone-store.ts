import type { PhoneDeviceInfo } from '@idx/protocol/config-phone-native';
import type { PhoneAlertKind } from '@idx/protocol/schemas';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_RELAY } from '@idx/protocol/config-phone-relay';
import { PHONE_FIND } from '@idx/protocol/config-phone-find';
import { PHONE_LINK } from '@idx/protocol/config-phone-link';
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
/** IDX-1356: phones turned away on the find prompt (ids are hashes of their public device keys; names as they said). */
const FIND_KEY = 'phone:find';
const FindState = z.object({
  refusals: z.record(z.string(), z.number().int().min(0)),
  ignored: z.array(z.object({ id: z.string().min(1), name: z.string(), at: z.number() })),
});
export type FindState = z.infer<typeof FindState>;

const Config = z.object({ enabled: z.boolean(), lan: z.boolean(), port: z.number().int().min(PHONE_REMOTE.portRange.min).max(PHONE_REMOTE.portRange.max),
  /** IDX-1113: the address a phone uses away from home (https, set by the person); absent = none. */
  away: z.string().nullable().optional(),
  /** Relay server base. Null or absent means the relay is off. */
  relay: z.string().nullable().optional(),
  /** IDX-1335 (finding 5): Run without asking from the phone, Settings ▸ Phone on the Mac. Absent = on (what every phone could do before). */
  bypassFromPhone: z.boolean().optional(),
  /** IDX-1347, IDX-1675: true = unsealed (plain http) home Wi-Fi connections are allowed. Absent or false = refused. A store written before IDX-1675 with home Wi-Fi on and no value is read as true (that owner's choice is kept). */
  plainHome: z.boolean().optional(),
  /** IDX-1356 R4-6: "Let phones on this Wi-Fi find this Mac". Absent or null = decided by what the Mac already had (`findOnFor`). */
  find: z.boolean().nullable().optional(),
  /** IDX-1356 R4-6: a phone was paired by finding on this Mac (then finding stays on unless switched off). */
  findPaired: z.boolean().optional(),
  /** "Let a new phone pair by finding this Mac" (Settings ▸ Phone ▸ Advanced). Absent = off: a new phone pairs by QR; finding then only
   * lets paired phones find their Mac again. */
  findPair: z.boolean().optional(),
});
export type PhoneConfig = z.infer<typeof Config>;
/**
 * IDX-1362: what is stored. `enabled` is written only when the owner switches phone access on or off, so a Mac that never chose gets
 * the current default (on, in its safe form) and an explicit "off" stays off. Rows written before this always carry `enabled`: only
 * the owner's own switch (or "Pair a phone") wrote them, so they are kept as the owner's choice.
 */
const StoredConfig = Config.extend({ enabled: z.boolean().optional() });
type StoredConfig = z.infer<typeof StoredConfig>;
/**
 * IDX-1362: whether the encrypted listener and the advert run. On a Mac that never chose (phone access on by default) they follow phone
 * access; the one off-switch is "Let phones on this Wi-Fi find this Mac" (Settings ▸ Phone ▸ Advanced). Review D-2: where the owner
 * switched phone access himself (`chosen`), the rule he chose under is kept: finding only where home Wi-Fi is allowed or a phone was
 * found before (R4-6), so an owner who chose Tailscale only is not put on every network. An explicit stored `find` wins in both.
 */
export function findOnFor(c: PhoneConfig, chosen = false): boolean {
  if (!c.enabled) return false;
  return c.find ?? (chosen ? c.lan || c.findPaired === true : true);
}
const DEFAULT_CONFIG: StoredConfig = { lan: false, port: PHONE_REMOTE.defaultPort };

/** Built from the one list of kinds: a kind missing here would be stripped on read, and its "off" would be lost. */
const Kinds = z.object(Object.fromEntries(PHONE_REMOTE.push.kinds.map((k) => [k, z.boolean()])) as Record<PhoneAlertKind, z.ZodBoolean>).partial();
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
  app: z.object({
    version: z.string().optional(), protocol: z.object({ current: z.number().int(), min: z.number().int() }).optional(),
    /** IDX-1373: what the phone said it is (cleaned by `cleanDeviceInfo`); the latest report wins. */
    device: z.object({
      kind: z.string().optional(), model: z.string().optional(), name: z.string().optional(), os: z.string().optional(),
      channel: z.enum(['nightly', 'stable']).optional(), build: z.string().optional(), js: z.string().optional(),
    }).optional(),
  }).optional(),
  /** IDX-1335: the phone's step-up public key (P-256, base64), given once in its pairing request; never changed after. Absent = it cannot confirm Bypass. */
  stepUpKey: z.string().regex(PHONE_REMOTE.stepUp.keyPattern).optional(),
  /**
   * IDX-1347: paired from a QR inside the seal. Its token was born there and is only ever accepted inside its own seal, over https
   * (Tailscale Serve, the away address) or the relay: never on a plain connection.
   */
  tokenSealed: z.boolean().optional(),
  /** IDX-1347: when the phone last opened a sealed session with its secret and the token from that pairing. */
  linkProvenAt: z.number().optional(),
  /** IDX-1347: the iPhone app (paired with `client: 'native'`, inside the seal, or said so in its handshake); not the web phone. */
  native: z.boolean().optional(),
  /** IDX-1347: the earlier pairing this one replaces; it ends when this one first opens a sealed session (then cleared). */
  replaces: z.string().optional(),
  /** IDX-1347: when this pairing replaced an earlier one (Settings shows it, dated). */
  replacedAt: z.number().optional(),
});
export type StoredDevice = z.infer<typeof StoredDevice>;

const RelaySecrets = z.object({
  roomId: z.string().regex(PHONE_RELAY.roomRe),
  pending: z.object({ psk: z.string().regex(PHONE_RELAY.pskRe), expiresAt: z.number() }).optional(),
  devices: z.record(z.string(), z.string().regex(PHONE_RELAY.pskRe)),
});
type RelaySecrets = z.infer<typeof RelaySecrets>;

/** IDX-1347: a phone's sealed-path secret at rest: its key id (sent in the clear by every handshake anyway) and the secret sealed by the Mac's secrets key. */
const LinkBox = z.object({ kid: z.string().regex(new RegExp(`^[0-9a-f]{${PHONE_RELAY.keyIdBytes * 2}}$`)), box: z.string().min(1) });
const LinkSecrets = z.object({
  roomId: z.string().regex(PHONE_RELAY.roomRe),
  devices: z.record(z.string(), LinkBox),
  /**
   * Secrets of phones removed on the Mac, kept a while so such a phone can still open its seal and be told, inside it, that it was
   * removed (then it offers to pair again). They never authenticate a token and never pair.
   */
  removed: z.array(LinkBox.extend({ at: z.number() })).optional(),
});
type LinkSecrets = z.infer<typeof LinkSecrets>;

/**
 * IDX-1347: how a phone's sealed-path secret is kept at rest: sealed with the Mac's secrets key (the Keychain, or the headless host's
 * own key store), so a copy of the database alone holds no usable phone secret. `request` asks for the key when it is locked.
 */
export interface LinkSealer {
  seal(plaintext: string, aad: string): string | null;
  open(box: string, aad: string): string | null;
  ready(): boolean;
  request(): void;
}

const kidHex = (keyId: Uint8Array): string => Buffer.from(keyId).toString('hex');
const sameKid = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const linkAad = (kid: string): string => `phone-link:${kid}`;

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
  /** IDX-1347: the one-time QR secret. Memory only: it lives minutes, and a restart simply makes the QR stale. */
  private linkPending: { psk: string; expiresAt: number } | null = null;

  /**
   * IDX-1113: the Nightly host passes its own default port, so it can listen beside the stable app. A saved port wins.
   * IDX-1347: `sealer` seals phones' sealed-path secrets with the Mac's secrets key; without it none are kept (no sealed pairing).
   */
  constructor(private readonly db: Db, private readonly defaultPort: number = PHONE_REMOTE.defaultPort, private readonly sealer: LinkSealer | null = null,
    /** IDX-1362: phone access for a Mac that never switched it (the product passes true; unit tests that build a bare store keep false). */
    private readonly defaultOn = false) {}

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

  /** Review D-3: the stored row exists but cannot be read (cut off, out of range, wrong type). */
  private damagedRow = false;

  /**
   * Review D-3: a row that exists but does not read counts as phone access OFF (fail closed), with that off written into the row by the
   * next save: an unreadable "off" is never turned on, not by the default and not by an unrelated save. Only a Mac with no row at all
   * gets the default.
   */
  private stored(): StoredConfig {
    const fallback: StoredConfig = { ...DEFAULT_CONFIG, port: this.defaultPort };
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(CONFIG_KEY) as { value: string } | undefined;
    if (!row) return fallback;
    let parsed: ReturnType<typeof StoredConfig.safeParse> | null = null;
    try { parsed = StoredConfig.safeParse(JSON.parse(row.value)); } catch { parsed = null; }
    if (parsed?.success) {
      this.damagedRow = false;
      // IDX-1675: before this, home Wi-Fi on with no stored value meant plain http was allowed; that stays the choice of an owner who already had it.
      return parsed.data.lan && parsed.data.plainHome === undefined ? { ...parsed.data, plainHome: true } : parsed.data;
    }
    this.damagedRow = true;
    return { ...fallback, enabled: false };
  }

  /** Review D-3: the phone settings row could not be read (phone access is off until switched on). */
  damaged(): boolean {
    this.stored();
    return this.damagedRow;
  }

  config(): PhoneConfig {
    const raw = this.stored();
    return { ...raw, enabled: raw.enabled ?? this.defaultOn };
  }

  /** IDX-1362: whether the owner ever switched phone access (false = it follows the default). */
  enabledChosen(): boolean {
    return this.stored().enabled !== undefined;
  }

  setConfig(patch: { [K in keyof PhoneConfig]?: PhoneConfig[K] | undefined }): PhoneConfig {
    const before = this.stored();
    const merged = { ...before, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) };
    // IDX-1675: turning home Wi-Fi on newly never turns plain http on with it; plain http is its own switch. (A stored legacy "on" was read as true above.)
    if (patch.lan === true && before.plainHome === undefined && patch.plainHome === undefined) merged.plainHome = false;
    const raw = StoredConfig.parse(merged);
    this.write(CONFIG_KEY, raw);
    return { ...raw, enabled: raw.enabled ?? this.defaultOn };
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
  add(name: string, now: number, stepUpKey?: string | undefined, opts: { sealed?: boolean; native?: boolean } = {}): { device: StoredDevice; token: string } | null {
    const devices = this.devices();
    if (devices.length >= PHONE_REMOTE.maxDevices) return null;
    const token = randomBytes(PHONE_REMOTE.tokenBytes).toString('hex');
    const device: StoredDevice = {
      id: randomUUID(), name, tokenHash: hash(token), pairedAt: now, ...(stepUpKey ? { stepUpKey } : {}),
      ...(opts.sealed ? { tokenSealed: true, native: true } : opts.native ? { native: true } : {}),
    };
    this.write(DEVICES_KEY, [...devices, device]);
    return { device, token };
  }

  /** The device this token belongs to (compared in constant time against every stored hash). */
  find(token: string | null | undefined): StoredDevice | null {
    return this.credential(token)?.device ?? null;
  }

  /** IDX-1347: the device of a token, and whether that token may only be used inside its seal, over https or the relay. */
  credential(token: string | null | undefined): { device: StoredDevice; sealedOnly: boolean } | null {
    if (typeof token !== 'string' || !/^[0-9a-f]+$/.test(token) || token.length !== PHONE_REMOTE.tokenBytes * 2) return null;
    const probe = Buffer.from(hash(token), 'hex');
    let found: StoredDevice | null = null;
    for (const d of this.devices()) {
      if (timingSafeEqual(probe, Buffer.from(d.tokenHash, 'hex'))) found = d;
    }
    return found ? { device: found, sealedOnly: found.tokenSealed === true } : null;
  }

  /** IDX-1347: this device is the iPhone app (it said so in its handshake). */
  markNative(id: string): void {
    const devices = this.devices();
    const i = devices.findIndex((d) => d.id === id);
    if (i < 0 || devices[i]!.native) return;
    devices[i] = { ...devices[i]!, native: true };
    this.write(DEVICES_KEY, devices);
  }

  /** IDX-1347: this new sealed pairing names an earlier pairing of the same phone (ended at its first sealed session). */
  setReplaces(id: string, oldId: string): void {
    const devices = this.devices();
    const i = devices.findIndex((d) => d.id === id);
    if (i < 0) return;
    devices[i] = { ...devices[i]!, replaces: oldId };
    this.write(DEVICES_KEY, devices);
  }

  /** IDX-1347: at the first sealed session: the earlier pairing to end now (if any), recorded as replaced at `now`. */
  takeReplaces(id: string, now: number): string | null {
    const devices = this.devices();
    const i = devices.findIndex((d) => d.id === id);
    const old = i < 0 ? undefined : devices[i]!.replaces;
    if (!old) return null;
    const { replaces: _done, ...rest } = devices[i]!;
    devices[i] = { ...rest, replacedAt: now };
    this.write(DEVICES_KEY, devices);
    return devices.some((d) => d.id === old) ? old : null;
  }

  /**
   * IDX-1347: sealed pairings the phone never used (its last pairing message was lost, so it kept nothing) are removed after `ms`.
   * Returns the ids removed.
   */
  dropUnproven(now: number, ms: number): string[] {
    const gone = this.devices().filter((d) => d.tokenSealed && d.linkProvenAt === undefined && now - d.pairedAt > ms).map((d) => d.id);
    for (const id of gone) this.remove(id, now);
    return gone;
  }

  /** IDX-1347: the phone opened a sealed session with its secret and its pairing token. */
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
  setApp(id: string, app: { version?: string | undefined; protocol?: { current: number; min: number } | undefined; device?: PhoneDeviceInfo | null | undefined }): void {
    const devices = this.devices();
    const i = devices.findIndex((d) => d.id === id);
    if (i < 0) return;
    const prev = devices[i]!.app ?? {};
    const device = app.device ?? prev.device;
    devices[i] = { ...devices[i]!, app: { ...(app.version ?? prev.version ? { version: app.version ?? prev.version } : {}), ...(app.protocol ?? prev.protocol ? { protocol: app.protocol ?? prev.protocol } : {}), ...(device ? { device } : {}) } };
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
  remove(id: string, now = Date.now()): boolean {
    const devices = this.devices();
    const next = devices.filter((d) => d.id !== id);
    if (next.length === devices.length) return false;
    this.write(DEVICES_KEY, next);
    this.dropRelay(id);
    this.dropLink(id, now);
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

  /** Review E-8: the relay QR's secret, dropped when its code is cancelled (the QR left the screen). */
  clearRelayPending(): void {
    const cur = this.relaySecrets();
    if (!cur?.pending) return;
    this.write(RELAY_KEY, { roomId: cur.roomId, devices: cur.devices });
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

  /** Changes the link row, keeping whatever the change does not name. */
  private patchLink(change: (cur: LinkSecrets) => LinkSecrets): void {
    this.linkRoom();
    const next = change(this.linkSecrets()!);
    const { removed, ...rest } = next;
    this.write(LINK_KEY, { ...rest, ...(removed && removed.length ? { removed } : {}) });
  }

  /** IDX-1347: whether a sealed pairing can be kept now (the secrets key is there). Asks for it when it is not. */
  linkSealingReady(): boolean {
    if (!this.sealer) return false;
    if (this.sealer.ready()) return true;
    this.sealer.request();
    return false;
  }

  /** The one-time sealed-path secret in a pairing QR. A new QR replaces it. */
  setLinkPending(psk: string, expiresAt: number): void {
    this.linkPending = { psk, expiresAt };
  }

  /** Drops the QR secret: it was used, or it was seen in a plain request line. With `keyId`, only when it is that one. */
  clearLinkPending(keyId?: Uint8Array | null): void {
    if (!this.linkPending) return;
    if (keyId && !keyMatches(this.linkPending.psk, keyId)) return;
    this.linkPending = null;
  }

  /** True when this text is the current QR secret (compared in constant time). */
  isLinkPending(psk: string): boolean {
    const cur = this.linkPending;
    if (!cur || psk.length !== cur.psk.length) return false;
    return timingSafeEqual(Buffer.from(psk), Buffer.from(cur.psk));
  }

  /** IDX-1347: this key id is the current, unexpired QR secret's: the only secret that may pair. */
  isPendingKey(keyId: Uint8Array | null, now: number): boolean {
    const cur = this.linkPending;
    return keyId !== null && cur !== null && cur.expiresAt > now && keyMatches(cur.psk, keyId);
  }

  /**
   * A phone's sealed-path secret, set once, at QR pairing inside the seal (nothing else calls this), kept sealed. The QR secret is
   * dropped when it is the one this handshake used. False when it cannot be sealed now (nothing is kept).
   */
  bindLink(deviceId: string, psk: string, keyId: Uint8Array | null): boolean {
    const raw = pskFromB64(psk);
    if (!raw || !this.sealer) return false;
    const kid = kidHex(keyIdOf(raw));
    raw.fill(0);
    const box = this.sealer.seal(psk, linkAad(kid));
    if (!box) { this.sealer.request(); return false; }
    this.patchLink((cur) => ({ ...cur, devices: { ...cur.devices, [deviceId]: { kid, box } } }));
    if (keyId) this.clearLinkPending(keyId);
    return true;
  }

  hasLink(deviceId: string): boolean {
    return Object.hasOwn(this.linkSecrets()?.devices ?? {}, deviceId);
  }

  /** The paired device whose sealed-path secret has this key id (null for the QR secret, a removed phone's, or none). */
  linkDeviceForKey(keyId: Uint8Array): string | null {
    const cur = this.linkSecrets();
    if (!cur) return null;
    const kid = kidHex(keyId);
    let found: string | null = null;
    for (const [id, e] of Object.entries(cur.devices)) if (sameKid(e.kid, kid) && found === null) found = id;
    return found;
  }

  /** A removed phone's secret moves to the removed list (see `LinkSecrets.removed`); it never authenticates a token or pairs again. */
  dropLink(deviceId: string, now = Date.now()): void {
    const cur = this.linkSecrets();
    if (!cur || !(deviceId in cur.devices)) return;
    const entry = cur.devices[deviceId]!;
    this.patchLink((c) => {
      const devices = { ...c.devices };
      delete devices[deviceId];
      const kept = (c.removed ?? []).filter((r) => now - r.at < PHONE_LINK.removedKeepMs);
      return { ...c, devices, removed: [...kept, { ...entry, at: now }].slice(-PHONE_LINK.removedKeep) };
    });
  }

  wipeLink(): void {
    this.db.prepare('DELETE FROM settings WHERE key = ?').run(LINK_KEY);
    this.linkPending = null;
  }

  /**
   * IDX-1347: the sealed-path secret for this key id (a paired phone's, a recently removed phone's so it can be told, or the QR one
   * before it expires). Kept secrets are opened with the Mac's secrets key; while it is locked, it is asked for and nothing opens. The
   * caller wipes the copy.
   */
  linkPskForKey(keyId: Uint8Array, now: number): Uint8Array | null {
    if (keyId.length !== PHONE_RELAY.keyIdBytes) return null;
    if (this.isPendingKey(keyId, now)) return pskFromB64(this.linkPending!.psk);
    const cur = this.linkSecrets();
    if (!cur || !this.sealer) return null;
    const kid = kidHex(keyId);
    const entry = Object.values(cur.devices).find((e) => sameKid(e.kid, kid))
      ?? (cur.removed ?? []).find((r) => now - r.at < PHONE_LINK.removedKeepMs && sameKid(r.kid, kid));
    if (!entry) return null;
    const psk = this.sealer.open(entry.box, linkAad(kid));
    if (psk === null) { if (!this.sealer.ready()) this.sealer.request(); return null; }
    const raw = pskFromB64(psk);
    if (!raw) return null;
    const ok = keyIdOf(raw);
    if (ok.length !== keyId.length || !timingSafeEqual(ok, keyId)) { raw.fill(0); return null; }
    return raw;
  }

  /** R4-2: a paired phone's sealed secret by its device id (null when it has none or the secrets key is locked). The caller wipes it. */
  linkPskForDevice(deviceId: string, now: number): Uint8Array | null {
    const kid = this.linkSecrets()?.devices[deviceId]?.kid;
    if (!kid) return null;
    return this.linkPskForKey(Buffer.from(kid, 'hex'), now);
  }

  /** IDX-1356: the Mac's public id in its Bonjour advert: a hash of its link id (which itself stays out of the advert). Not a secret. */
  findId(): string {
    return createHash('sha256').update(`idx-find-id:${this.linkRoom()}`, 'utf8').digest('hex').slice(0, PHONE_FIND.idChars);
  }

  findState(): FindState {
    return this.read(FIND_KEY, FindState, { refusals: {}, ignored: [] });
  }

  isFindIgnored(phoneId: string): boolean {
    return this.findState().ignored.some((p) => p.id === phoneId);
  }

  /** "Not this phone": counts one refusal; the third ignores that phone until cleared. Returns whether it is now ignored. */
  refuseFind(phoneId: string, name: string, now: number): boolean {
    const cur = this.findState();
    const n = (cur.refusals[phoneId] ?? 0) + 1;
    if (n < PHONE_FIND.refusalsBeforeIgnore) {
      const refusals = Object.fromEntries(Object.entries({ ...cur.refusals, [phoneId]: n }).slice(-PHONE_FIND.ignoredKeep * 5));
      this.write(FIND_KEY, { ...cur, refusals });
      return false;
    }
    const { [phoneId]: _gone, ...refusals } = cur.refusals;
    const ignored = [...cur.ignored.filter((p) => p.id !== phoneId), { id: phoneId, name, at: now }].slice(-PHONE_FIND.ignoredKeep);
    this.write(FIND_KEY, { refusals, ignored });
    return true;
  }

  /** Allow, or the owner cleared it in Settings: the count starts again. */
  clearFind(phoneId: string): void {
    const cur = this.findState();
    const { [phoneId]: _gone, ...refusals } = cur.refusals;
    this.write(FIND_KEY, { refusals, ignored: cur.ignored.filter((p) => p.id !== phoneId) });
  }
}
