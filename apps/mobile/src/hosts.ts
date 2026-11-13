import * as SecureStore from 'expo-secure-store';
import { PHONE_REMOTE } from '@idx/protocol/config';

/** A Mac this phone is paired with. The token is the device token the Mac made at pairing (it keeps only its SHA-256). */
export interface PairedHost {
  origin: string;
  deviceId: string;
  token: string;
  /** The address as shown (the Mac's Tailscale name or LAN address). */
  label: string;
  pairedAt: number;
  /**
   * Use anywhere only. Absent for a Wi-Fi or Tailscale pairing.
   * `token` is then the relay token (base64url), which opens a socket and nothing else.
   */
  relay?: { macId: string; relayHost: string; macStaticPub: string };
}

const KEY = PHONE_REMOTE.native.secureKeys.hosts;
/** Keychain, this device only, readable only while unlocked: never in iCloud Keychain, never in a backup to another phone. */
export const KEYCHAIN_OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

const valid = (h: unknown): h is PairedHost => {
  if (typeof h !== 'object' || h === null) return false;
  const x = h as Record<string, unknown>;
  if (typeof x.origin !== 'string' || typeof x.deviceId !== 'string' || typeof x.token !== 'string' || typeof x.label !== 'string' || typeof x.pairedAt !== 'number') return false;
  if (x.relay === undefined) return /^[0-9a-f]{64}$/.test(x.token);
  if (typeof x.relay !== 'object' || x.relay === null) return false;
  const relay = x.relay as Record<string, unknown>;
  return /^[A-Za-z0-9_-]{43}$/.test(x.token) && typeof relay.macId === 'string' && /^[a-z2-7]{32}$/.test(relay.macId) && typeof relay.relayHost === 'string' && relay.relayHost.length > 0 && typeof relay.macStaticPub === 'string' && relay.macStaticPub.length === 43;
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

export async function forgetHost(origin: string): Promise<PairedHost[]> {
  const next = (await loadHosts()).filter((x) => x.origin !== origin);
  await save(next);
  return next;
}
