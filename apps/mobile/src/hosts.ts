import * as SecureStore from 'expo-secure-store';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { cleanAddress, orderedOrigins } from '@idx/protocol/phone-ways';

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
  link?: { psk: string; room: string; paused?: true };
  /** IDX-1347: this phone registered its device key with the Mac (`macId` = the Mac's id inside step-up challenges). */
  stepUp?: { macId: string };
}

/**
 * The addresses to try for one Mac, in order: home first, then Tailscale, then away. Plain http to the internet is dropped here.
 * IDX-1344: once the Mac has sent its current list, those come before the pairing address of the same kind (a home IP that changed
 * is tried last of the home ones, after the Mac's `.local` name and its new IP).
 */
export const originsOf = (h: PairedHost): string[] => {
  const told = h.addresses ?? [];
  if (h.addressesAt === undefined || told.length === 0) return orderedOrigins(h.origin, told);
  return orderedOrigins(told[0]!, [...told.slice(1), h.origin]);
};

/**
 * IDX-1344: the Mac's addresses as this app keeps them: well formed, allowed, at most `maxAddresses`. At pairing the pairing address
 * itself is left out; on a connect it is kept where the Mac listed it (so a still-current pairing address keeps its place).
 */
export const keptAddresses = (origin: string, told: readonly unknown[], keepOrigin = false): string[] =>
  [...new Set(told.filter((a): a is string => typeof a === 'string').map(cleanAddress).filter((a): a is string => a !== null && (keepOrigin || a !== origin)))]
    .slice(0, PHONE_REMOTE.native.maxAddresses);

const KEY = PHONE_REMOTE.native.secureKeys.hosts;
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
    && (x.stepUp === undefined || (typeof x.stepUp === 'object' && x.stepUp !== null && typeof (x.stepUp as { macId?: unknown }).macId === 'string'));
};

const linkOk = (v: unknown): boolean => {
  const l = v as { psk?: unknown; room?: unknown; paused?: unknown } | null;
  return typeof l === 'object' && l !== null && typeof l.psk === 'string' && /^[A-Za-z0-9_-]{43}$/.test(l.psk) && typeof l.room === 'string' && /^[0-9a-f]{32}$/.test(l.room)
    && (l.paused === undefined || l.paused === true);
};

/** The paired Macs (one today; a remote host later is a second entry). A damaged entry reads as none (pair again). */
export async function loadHosts(): Promise<PairedHost[]> {
  let raw: string | null = null;
  try {
    raw = await SecureStore.getItemAsync(KEY, KEYCHAIN_OPTIONS);
  } catch {
    return [];
  }
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? v.filter(valid).slice(0, PHONE_REMOTE.native.maxHosts) : [];
  } catch {
    return [];
  }
}

async function save(hosts: readonly PairedHost[]): Promise<void> {
  if (hosts.length === 0) await SecureStore.deleteItemAsync(KEY, KEYCHAIN_OPTIONS);
  else await SecureStore.setItemAsync(KEY, JSON.stringify(hosts), KEYCHAIN_OPTIONS);
}

/** Adds a Mac (or replaces the one with the same origin) and puts it first. */
export async function addHost(h: PairedHost): Promise<PairedHost[]> {
  const next = [h, ...(await loadHosts()).filter((x) => x.origin !== h.origin)].slice(0, PHONE_REMOTE.native.maxHosts);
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
 * IDX-1347: change this Mac's sealed-path secret or device-key record (`null` removes one). Token, origin and addresses are untouched.
 * Returns the updated host, or null when it is gone.
 */
export async function updateSecure(origin: string, patch: { link?: PairedHost['link'] | null; stepUp?: PairedHost['stepUp'] | null; token?: string }): Promise<PairedHost | null> {
  const hosts = await loadHosts();
  const at = hosts.findIndex((x) => x.origin === origin);
  if (at < 0) return null;
  const next: PairedHost = { ...hosts[at]! };
  if (patch.link === null) delete next.link; else if (patch.link) next.link = patch.link;
  if (patch.stepUp === null) delete next.stepUp; else if (patch.stepUp) next.stepUp = patch.stepUp;
  // IDX-1347: the secret and the new token arrive together and are saved in one Keychain write.
  if (patch.token !== undefined && /^[0-9a-f]{64}$/.test(patch.token)) next.token = patch.token;
  await save(hosts.map((x, i) => (i === at ? next : x)));
  return next;
}

export async function forgetHost(origin: string): Promise<PairedHost[]> {
  const next = (await loadHosts()).filter((x) => x.origin !== origin);
  await save(next);
  return next;
}
