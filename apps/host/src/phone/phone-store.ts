import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { PHONE_REMOTE } from '@idx/protocol/config';
import type { Db } from '../db/database.js';

const CONFIG_KEY = 'phone:config';
const DEVICES_KEY = 'phone:devices';
const VAPID_KEY = 'phone:vapid';

const Config = z.object({ enabled: z.boolean(), lan: z.boolean(), port: z.number().int().min(PHONE_REMOTE.portRange.min).max(PHONE_REMOTE.portRange.max) });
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
  /** Bearer token hash. Relay devices may have none; a missing hash never matches `find`. */
  tokenHash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  pairedAt: z.number(),
  lastSeenAt: z.number().optional(),
  lastVia: z.enum(['tailscale', 'lan', 'relay']).optional(),
  alerts: StoredAlerts.optional(),
  /** IDX-746: what the phone last told us about itself (handshake or pairing); versions only. */
  app: z.object({ version: z.string().optional(), protocol: z.object({ current: z.number().int(), min: z.number().int() }).optional() }).optional(),
  /**
   * IDX-1185 schema v2. Absent on a row paired before the relay: those rows keep working as Wi-Fi / Tailscale devices.
   * `schema` is stamped by migration v57. Public keys are base64url. A guest's `expiresAt` is absolute (ms).
   */
  schema: z.literal(2).optional(),
  kind: z.enum(['native', 'browser', 'guest']).optional(),
  staticPub: z.string().min(1).optional(),
  approvalPub: z.string().min(1).optional(),
  scopes: z.array(z.string()).optional(),
  expiresAt: z.number().optional(),
  relayTokenHash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  /** Failed Face ID checks in the current window. Remote answers stop at 5 until `unlockAnswers`. */
  stepUpFails: z.array(z.number()).optional(),
  answersLocked: z.boolean().optional(),
});
export type StoredDevice = z.infer<typeof StoredDevice>;
export type DeviceKind = 'native' | 'browser' | 'guest';

const hash = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex');

/**
 * IDX-624: the phone remote's own rows in the `settings` table (no migration): its switch, and the paired phones. A device
 * token is shown once (in the pairing reply's cookie) and only its SHA-256 is kept here.
 */
export class PhoneStore {
  constructor(private readonly db: Db) {}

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
    return this.read(CONFIG_KEY, Config, DEFAULT_CONFIG);
  }

  setConfig(patch: { [K in keyof PhoneConfig]?: PhoneConfig[K] | undefined }): PhoneConfig {
    const next = Config.parse({ ...this.config(), ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) });
    this.write(CONFIG_KEY, next);
    return next;
  }

  devices(): StoredDevice[] {
    return this.read(DEVICES_KEY, z.array(StoredDevice), []);
  }

  /** A new device and its token (returned once, never stored). Null when `PHONE_REMOTE.maxDevices` are paired. */
  add(name: string, now: number): { device: StoredDevice; token: string } | null {
    const devices = this.devices();
    if (devices.length >= PHONE_REMOTE.maxDevices) return null;
    const token = randomBytes(PHONE_REMOTE.tokenBytes).toString('hex');
    const device: StoredDevice = { id: randomUUID(), name, tokenHash: hash(token), pairedAt: now };
    this.write(DEVICES_KEY, [...devices, device]);
    return { device, token };
  }

  /** The device this token belongs to (compared in constant time against every stored hash). */
  find(token: string | null | undefined): StoredDevice | null {
    if (typeof token !== 'string' || !/^[0-9a-f]+$/.test(token) || token.length !== PHONE_REMOTE.tokenBytes * 2) return null;
    const probe = Buffer.from(hash(token), 'hex');
    let found: StoredDevice | null = null;
    for (const d of this.devices()) {
      if (!d.tokenHash) continue;
      if (timingSafeEqual(probe, Buffer.from(d.tokenHash, 'hex'))) found = d;
    }
    return found;
  }

  touch(id: string, now: number, via: 'tailscale' | 'lan' | 'relay'): void {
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

  /** Removing a phone removes everything kept for it, its push subscription included (one row). */
  remove(id: string): boolean {
    const devices = this.devices();
    const next = devices.filter((d) => d.id !== id);
    if (next.length === devices.length) return false;
    this.write(DEVICES_KEY, next);
    return true;
  }

  /**
   * Last seen through the relay. `lastVia` is left as it was: an older build parses `lastVia` as Wi-Fi or Tailscale only,
   * and one unreadable row would make it see no phones at all (IDX-1185 review).
   */
  touchLink(id: string, now: number): void {
    const devices = this.devices();
    const i = devices.findIndex((d) => d.id === id);
    if (i < 0) return;
    devices[i] = { ...devices[i]!, lastSeenAt: now };
    this.write(DEVICES_KEY, devices);
  }

  /** A paired relay device, found by its Noise static public key (base64url). Unknown keys are not devices. */
  findByStaticPub(pub: string): StoredDevice | null {
    return this.devices().find((d) => d.staticPub === pub) ?? null;
  }

  /**
   * Store a relay device only after the owner confirms the pairing sheet. `tokenHash` is the relay token's SHA-256.
   * Returns null when the device cap is reached.
   */
  addLinked(device: StoredDevice): StoredDevice | null {
    const devices = this.devices();
    if (devices.length >= PHONE_REMOTE.maxDevices) return null;
    const next = StoredDevice.parse(device);
    this.write(DEVICES_KEY, [...devices.filter((d) => d.id !== next.id && d.staticPub !== next.staticPub), next]);
    return next;
  }

  /** Every paired phone is removed. The caller rotates the Mac's keys. */
  removeAll(): StoredDevice[] {
    const devices = this.devices();
    this.write(DEVICES_KEY, []);
    return devices;
  }

  noteStepUpFailure(id: string, now: number, windowMs: number, limit: number): { locked: boolean } {
    const devices = this.devices();
    const i = devices.findIndex((d) => d.id === id);
    if (i < 0) return { locked: false };
    const recent = [...(devices[i]!.stepUpFails ?? []), now].filter((t) => now - t <= windowMs);
    const locked = recent.length >= limit;
    devices[i] = { ...devices[i]!, stepUpFails: recent, ...(locked ? { answersLocked: true } : {}) };
    this.write(DEVICES_KEY, devices);
    return { locked };
  }

  unlockAnswers(id: string): void {
    const devices = this.devices();
    const i = devices.findIndex((d) => d.id === id);
    if (i < 0) return;
    devices[i] = { ...devices[i]!, answersLocked: false, stepUpFails: [] };
    this.write(DEVICES_KEY, devices);
  }
}
