import * as SecureStore from 'expo-secure-store';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { cleanAddress, isPlainHome, orderedOrigins, wayOf } from '@idx/protocol/phone-ways';
import { deviceSecurity, relayRandom } from './secure/device';

/** IDX-1685: sealed pairings (home seal or relay) live in their own Keychain list, read only by a binary that can use them. */
const sealable = (): boolean => deviceSecurity() !== null || relayRandom() !== null;
const isSealed = (h: PairedHost): boolean => h.link !== undefined || h.relay !== undefined;

/** A Mac this phone is paired with. The token is the device token the Mac made at pairing (it keeps only its SHA-256). */
export interface PairedHost {
  origin: string;
  deviceId: string;
  token: string;
  /** The address as shown (the Mac's Tailscale name or LAN address). */
  label: string;
  pairedAt: number;
  /** IDX-1113: the Mac's other addresses (home Wi-Fi, away), learned at pairing. `origin` is where it was paired. */
  addresses?: string[];
  /** IDX-1344: when the Mac last sent its addresses on a connect. Set: `addresses` is the Mac's own current list. */
  addressesAt?: number;
  /**
   * IDX-1347: the sealed home Wi-Fi secret this phone shares with the Mac (base64url, 32 bytes) and the Mac's link id. Set: home
   * addresses are reached only through the seal, and the token is never sent unsealed on home Wi-Fi. Kept in the Keychain like the token.
   */
  link?: { psk: string; room: string };
  /**
   * IDX-1685: paired through the encrypted relay. `psk` is the secret the Mac rotated to at pairing (base64url, 32 bytes); the room is in
   * the relay address (`origin` or one of `addresses`). Kept in the Keychain like the token. Home and Tailscale are tried before it.
   */
  relay?: { psk: string };
  /** IDX-1347: this phone registered its device key with the Mac (`macId` = the Mac's id inside step-up challenges). */
  stepUp?: { macId: string };
  /** IDX-1356: paired by finding the Mac on this Wi-Fi. `id` = the Mac's public id in its Bonjour advert, so the phone can find it again. */
  find?: { id: string };
}

/**
 * The addresses to try for one Mac, in order: home first, then Tailscale, then away. Plain http to the internet is dropped here.
 * IDX-1344: once the Mac has sent its current list, those come before the pairing address of the same kind (a home IP that changed
 * is tried last of the home ones, after the Mac's `.local` name and its new IP).
 * Plain http home addresses are used only by a phone paired over one (or with the seal, which then carries them): a phone paired over
 * https or the relay never sends its token in the clear, whatever the Mac lists or whoever answers at that private address.
 */
export const originsOf = (h: PairedHost): string[] => {
  const told = h.addresses ?? [];
  const all = h.addressesAt === undefined || told.length === 0 ? orderedOrigins(h.origin, told) : orderedOrigins(told[0]!, [...told.slice(1), h.origin]);
  return h.link !== undefined || isPlainHome(h.origin) ? all : all.filter((o) => !isPlainHome(o));
};

/** IDX-1682: this phone has an address for the Mac that works away from home (Tailscale or an away address). */
export const hasAwayAddress = (h: PairedHost): boolean => originsOf(h).some((o) => { const w = wayOf(o); return w === 'tailscale' || w === 'away'; });

/**
 * IDX-1344: the Mac's addresses as this app keeps them: well formed, allowed, at most `maxAddresses`. At pairing the pairing address
 * itself is left out; on a connect it is kept where the Mac listed it (so a still-current pairing address keeps its place).
 */
export const keptAddresses = (origin: string, told: readonly unknown[], keepOrigin = false): string[] =>
  [...new Set(told.filter((a): a is string => typeof a === 'string').map(cleanAddress).filter((a): a is string => a !== null && (keepOrigin || a !== origin)))]
    .slice(0, PHONE_REMOTE.native.maxAddresses);

const KEY = PHONE_REMOTE.native.secureKeys.hosts;
const SEALED_KEY = PHONE_REMOTE.native.secureKeys.hostsSealed;
/** Keychain, this device only, readable only while unlocked: never in iCloud Keychain, never in a backup to another phone. */
export const KEYCHAIN_OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

const valid = (h: unknown): h is PairedHost => {
  if (typeof h !== 'object' || h === null) return false;
  const x = h as Record<string, unknown>;
  return typeof x.origin === 'string' && typeof x.deviceId === 'string' && typeof x.token === 'string' && /^[0-9a-f]{64}$/.test(x.token)
    && typeof x.label === 'string' && typeof x.pairedAt === 'number'
    && (x.addresses === undefined || (Array.isArray(x.addresses) && x.addresses.every((a) => typeof a === 'string')))
    && (x.addressesAt === undefined || typeof x.addressesAt === 'number')
    && (x.link === undefined || linkOk(x.link))
    && (x.relay === undefined || (typeof x.relay === 'object' && x.relay !== null && /^[A-Za-z0-9_-]{43}$/.test(String((x.relay as { psk?: unknown }).psk))))
    && (x.stepUp === undefined || (typeof x.stepUp === 'object' && x.stepUp !== null && typeof (x.stepUp as { macId?: unknown }).macId === 'string'))
    && (x.find === undefined || findOk(x.find));
};

/** IDX-1356: the Mac's public id from its advert (16 hex characters). */
export const FIND_ID_RE = /^[0-9a-f]{16}$/;
const findOk = (v: unknown): boolean => typeof v === 'object' && v !== null && typeof (v as { id?: unknown }).id === 'string' && FIND_ID_RE.test((v as { id: string }).id);

const linkOk = (v: unknown): boolean => {
  const l = v as { psk?: unknown; room?: unknown } | null;
  return typeof l === 'object' && l !== null && typeof l.psk === 'string' && /^[A-Za-z0-9_-]{43}$/.test(l.psk) && typeof l.room === 'string' && /^[0-9a-f]{32}$/.test(l.room);
};

async function readList(key: string): Promise<PairedHost[]> {
  try {
    return parsed(await SecureStore.getItemAsync(key, KEYCHAIN_OPTIONS));
  } catch {
    return [];
  }
}

function parsed(raw: string | null): PairedHost[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? v.filter(valid) : [];
  } catch {
    return [];
  }
}

async function writeList(key: string, hosts: readonly PairedHost[]): Promise<void> {
  if (hosts.length === 0) await SecureStore.deleteItemAsync(key, KEYCHAIN_OPTIONS);
  else await SecureStore.setItemAsync(key, JSON.stringify(hosts), KEYCHAIN_OPTIONS);
}

/**
 * The paired Macs (one today; a remote host later is a second entry). A damaged entry reads as none (pair again). IDX-1347: sealed
 * pairings are kept under their own Keychain key, read only by a binary with the native parts (an older build never sees them).
 */
export async function loadHosts(): Promise<PairedHost[]> {
  return joined(sealable() ? await readList(SEALED_KEY) : [], await readList(KEY));
}

/**
 * ticket 1904: the same list, read at once, so the first frame is the person's own list and not an empty screen. Null = the Keychain cannot
 * be read now (the phone is locked): the caller then reads it the other way (`loadHosts`), and nothing is taken for "not paired".
 */
export function hostsNow(): PairedHost[] | null {
  try {
    return joined(sealable() ? parsed(SecureStore.getItem(SEALED_KEY, KEYCHAIN_OPTIONS)) : [], parsed(SecureStore.getItem(KEY, KEYCHAIN_OPTIONS)));
  } catch {
    return null;
  }
}

function joined(sealedList: readonly PairedHost[], plainList: readonly PairedHost[]): PairedHost[] {
  const sealed = sealedList.filter(isSealed);
  const plain = plainList.filter((h) => !isSealed(h) && !sealed.some((s) => s.origin === h.origin));
  // IDX-1356: one entry per Mac identity. Two lists written by different builds can both hold the same Mac: the latest pairing is shown.
  const all = [...sealed, ...plain];
  return all.filter((h, i) => !all.some((o, j) => j !== i && sameMac(o, h) && (o.pairedAt > h.pairedAt || (o.pairedAt === h.pairedAt && j < i))))
    .slice(0, PHONE_REMOTE.native.maxHosts);
}

/**
 * IDX-1356: the same pairing held twice (two lists written by different builds): same Mac id AND same device. R4-2: a public find id
 * alone never merges two pairings (anyone can copy it into an advert); one pairing replaces another only through a proven replace
 * (`addHost(h, replaced)`).
 */
const sameMac = (a: PairedHost, b: PairedHost): boolean => a.find !== undefined && b.find !== undefined && a.find.id === b.find.id && a.deviceId === b.deviceId;

async function save(hosts: readonly PairedHost[]): Promise<void> {
  // Without the native parts this build cannot read the sealed list, so it leaves it as it is.
  if (sealable()) await writeList(SEALED_KEY, hosts.filter(isSealed));
  await writeList(KEY, hosts.filter((h) => !isSealed(h)));
}

/**
 * Adds a Mac and puts it first. IDX-1347: `replaced` is the pairing a re-pair named and proved (the Mac ends it at the new one's first
 * sealed session); it is dropped here too, whatever address it was paired on. A pairing at the same origin is replaced too
 * (`sameOrigin`, default on: a QR or typed pairing, whose answer is authenticated by its code). R5-1: a find pairing passes
 * `sameOrigin: false`: what a found Mac says never drops another pairing; nothing here merges by Mac id or device id (that happens
 * only when two stored lists are read together, `loadHosts`).
 */
export async function addHost(h: PairedHost, replaced?: string, opts: { sameOrigin?: boolean } = {}): Promise<PairedHost[]> {
  const sameOrigin = opts.sameOrigin ?? true;
  const keep = (x: PairedHost): boolean => !(sameOrigin && x.origin === h.origin) && (replaced === undefined || x.deviceId !== replaced);
  const next = [h, ...(await loadHosts()).filter(keep)].slice(0, PHONE_REMOTE.native.maxHosts);
  await save(next);
  return next;
}

/** R5-4: drops one pairing by its device id (a proven replace, after the new pairing is kept and has opened once). */
export async function dropPairing(deviceId: string): Promise<PairedHost[]> {
  const next = (await loadHosts()).filter((x) => x.deviceId !== deviceId);
  await save(next);
  return next;
}

/**
 * IDX-1344: the Mac sent its current addresses on a connect. They replace the stored ones (token, origin and pairing are untouched).
 * Returns the updated host, or null when nothing changed or the host is gone. Nothing is written when the list is the same.
 */
export async function updateAddresses(origin: string, told: readonly unknown[], now = Date.now()): Promise<PairedHost | null> {
  const hosts = await loadHosts();
  const at = hosts.findIndex((x) => x.origin === origin);
  if (at < 0) return null;
  const h = hosts[at]!;
  const addresses = keptAddresses(origin, told, true);
  const same = h.addressesAt !== undefined && addresses.length === (h.addresses ?? []).length && addresses.every((a, i) => a === h.addresses![i]);
  if (same) return null;
  const next: PairedHost = { ...h, addresses, addressesAt: now };
  if (addresses.length === 0) delete next.addresses;
  await save(hosts.map((x, i) => (i === at ? next : x)));
  return next;
}

/**
 * IDX-1356: this phone found its own Mac again on this Wi-Fi, at `found` (`http://<ip>:<port>`, e.g. after the Mac's IP or port
 * changed). Returns the host with that address first and every other address kept, or null when nothing changes (not a find pairing,
 * not a home address, or already first). Pure: the token, the seal and the pairing are untouched.
 */
export function refound(h: PairedHost, found: string, now = Date.now()): PairedHost | null {
  // R4-8: only a sealed pairing is ever pointed at a found address (and only after its link opened there: see find/refind.ts).
  if (!h.find || !h.link) return null;
  const origin = cleanAddress(found);
  if (!origin || !origin.startsWith('http://') || wayOf(origin) !== 'home') return null;
  if (originsOf(h)[0] === origin) return null;
  // The list is read the way `originsOf` reads it, so nothing that was tried before is lost (the pairing address stays as the last resort).
  const before = h.addressesAt === undefined ? [h.origin, ...(h.addresses ?? [])] : (h.addresses ?? []);
  return { ...h, addresses: keptAddresses(origin, [origin, ...before], true), addressesAt: h.addressesAt ?? now };
}

/** IDX-1356: `refound`, kept in the Keychain. Returns the updated host, or null when nothing changed or the host is gone. */
export async function refoundHost(origin: string, found: string, now = Date.now()): Promise<PairedHost | null> {
  const hosts = await loadHosts();
  const at = hosts.findIndex((x) => x.origin === origin);
  if (at < 0) return null;
  const next = refound(hosts[at]!, found, now);
  if (!next) return null;
  await save(hosts.map((x, i) => (i === at ? next : x)));
  return next;
}

export async function forgetHost(origin: string): Promise<PairedHost[]> {
  const next = (await loadHosts()).filter((x) => x.origin !== origin);
  await save(next);
  return next;
}
