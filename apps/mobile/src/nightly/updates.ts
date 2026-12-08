import { useEffect, useRef } from 'react';
import * as SecureStore from 'expo-secure-store';
import * as Updates from 'expo-updates';
import { create } from 'zustand';
import type { PhoneUpdateExtra } from '@idx/protocol/config-phone-updates';
import { PHONE_UPDATES, phoneUpdateUrl } from '@idx/protocol/config-phone-updates';
import { wayOf, type Way } from '@idx/protocol/phone-ways';
import { originsOf, type PairedHost } from '../hosts';
import { useApp } from '../store';
import { sha256Hex } from './sha256';

/**
 * IDX-1113: IDX Nightly's over-the-air updates from the Nightly desktop host. The stable app never runs any of this
 * (expo-updates is off in its build and `isNightly()` is false), so it always runs the bundle inside it.
 *
 * Flow: on launch (once the Mac answered) and on "Check for updates": ask the Mac, compare the update's protocol version with
 * the Mac's, download, and apply on the next launch (or "Restart Nightly now"). A bundle that crashes before its first screen
 * is marked failed by expo-updates and the last good one starts again (or the one built into the app); the next launch says so.
 */
/** True only in a bundle built for IDX Nightly (the value is fixed when the bundle is built). */
export const isNightly = (): boolean => process.env.EXPO_PUBLIC_IDX_VARIANT === 'nightly';
/** This bundle's own stamp (set when it was built: the binary's own bundle or an update). */
export const build = (): { sha: string; builtAt: string } => ({ sha: process.env.EXPO_PUBLIC_IDX_SHA ?? '', builtAt: process.env.EXPO_PUBLIC_IDX_BUILT_AT ?? '' });

export type Phase = 'idle' | 'checking' | 'downloading' | 'ready' | 'upToDate' | 'unreachable' | 'needsBuild' | 'refused' | 'notPaired' | 'off';
export interface NightlyState {
  phase: Phase;
  /** The downloaded update waiting for the next launch. */
  pending: PhoneUpdateExtra | null;
  /** Set when the last downloaded update did not start (expo-updates rolled back). Its short sha. */
  rolledBackFrom: string | null;
  /** The newest update speaks a protocol the Mac does not: its version. */
  refusedProtocol: number | null;
  checkedAt: number | null;
}
export const useNightly = create<NightlyState>(() => ({ phase: 'idle', pending: null, rolledBackFrom: null, refusedProtocol: null, checkedAt: null }));

const PENDING_KEY = 'idx.nightly.pending';
type Pending = { id: string; short: string };

/** What the running bundle says about itself (an update carries `extra.idx`; the built-in bundle uses its stamp). */
export function runningInfo(): { short: string; builtAt: string; changes: PhoneUpdateExtra['changes']; builtIn: boolean } {
  const extra = (Updates.manifest as { extra?: { idx?: PhoneUpdateExtra } } | undefined)?.extra?.idx;
  if (extra && !Updates.isEmbeddedLaunch) return { short: extra.short, builtAt: extra.builtAt, changes: extra.changes ?? [], builtIn: false };
  const b = build();
  return { short: b.sha.slice(0, 9) || '—', builtAt: b.builtAt, changes: [], builtIn: true };
}

/** Pure: may this phone take an update that speaks `phone`, given the Mac's range? Unknown Mac range = no (ask again later). */
export function protocolOk(phone: number | undefined, mac: { current: number; min: number } | null | undefined): boolean {
  if (!mac || !Number.isInteger(phone)) return false;
  return (phone as number) >= mac.min && (phone as number) <= mac.current;
}

/** The update key for this Mac: the SHA-256 of the device token (what the Mac stores), never the token. */
export function updateKey(token: string): string {
  return sha256Hex(token);
}

/**
 * IDX-1682: where to ask for updates right now. At home (or with no https address) null: the address built into the app
 * (`http://<mac>.local:47625/...`). Over Tailscale or an away address, that address's own manifest, so updates arrive from any
 * network. Pure (tested).
 */
export function updateUrlFor(host: PairedHost, way: Way | null): string | null {
  if (way === null || way === 'home') return null;
  const https = originsOf(host).filter((o) => o.startsWith('https://'));
  const origin = https.find((o) => wayOf(o) === way) ?? https.find((o) => wayOf(o) === 'tailscale') ?? https.find((o) => wayOf(o) === 'away');
  return origin ? phoneUpdateUrl(origin) : null;
}

/** What was last handed to expo-updates (so the same route is not set twice), and whether the address was ever overridden. */
let routed: string | null = null;
let urlOverridden = false;

/**
 * Point expo-updates at the route for `way`, with this phone's update key. The signing certificate stays: a manifest from any
 * other signer is refused whichever address it came from. False = this build cannot change its update address (it was built
 * without `disableAntiBrickingMeasures`); a newer build is needed for updates away from home.
 */
export function routeUpdates(host: PairedHost, way: Way | null): boolean {
  const url = updateUrlFor(host, way);
  const headers = { [PHONE_UPDATES.keyHeader]: updateKey(host.token) };
  const sig = `${url ?? ''}|${headers[PHONE_UPDATES.keyHeader]}`;
  if (routed === sig) return true;
  try {
    if (url) {
      Updates.setUpdateURLAndRequestHeadersOverride({ updateUrl: url, requestHeaders: headers });
      urlOverridden = true;
    } else {
      // Only undo an override this run made (a build without the switch would refuse even the undo).
      if (urlOverridden) { Updates.setUpdateURLAndRequestHeadersOverride(null); urlOverridden = false; }
      Updates.setUpdateRequestHeadersOverride(headers);
    }
    routed = sig;
    return true;
  } catch {
    return false;
  }
}

/** Ask the Mac for a newer Nightly bundle and download it. Never throws; the state says what happened. */
export async function checkNow(host: PairedHost | null): Promise<void> {
  if (!isNightly() || !Updates.isEnabled) { useNightly.setState({ phase: 'off' }); return; }
  const busy = useNightly.getState().phase;
  if (busy === 'checking' || busy === 'downloading') return;
  if (!host) { useNightly.setState({ phase: 'notPaired' }); return; }
  useNightly.setState({ phase: 'checking', refusedProtocol: null });
  try {
    if (!routeUpdates(host, useApp.getState().way)) { useNightly.setState({ phase: 'needsBuild', checkedAt: Date.now() }); return; }
    const r = await Updates.checkForUpdateAsync();
    if (!r.isAvailable) { useNightly.setState({ phase: useNightly.getState().pending ? 'ready' : 'upToDate', checkedAt: Date.now() }); return; }
    const extra = (r.manifest as { extra?: { idx?: PhoneUpdateExtra } }).extra?.idx;
    const mac = useApp.getState().compat?.protocol;
    if (!extra || !protocolOk(extra.protocolVersion, mac)) {
      useNightly.setState({ phase: 'refused', refusedProtocol: extra?.protocolVersion ?? null, checkedAt: Date.now() });
      return;
    }
    useNightly.setState({ phase: 'downloading' });
    const f = await Updates.fetchUpdateAsync();
    if (!f.isNew) { useNightly.setState({ phase: 'upToDate', checkedAt: Date.now() }); return; }
    const id = (f.manifest as { id?: string } | undefined)?.id ?? (r.manifest as { id: string }).id;
    await SecureStore.setItemAsync(PENDING_KEY, JSON.stringify({ id, short: extra.short } satisfies Pending)).catch(() => undefined);
    useNightly.setState({ phase: 'ready', pending: extra, checkedAt: Date.now() });
  } catch {
    useNightly.setState({ phase: 'unreachable', checkedAt: Date.now() });
  }
}

/** Start the downloaded update now (the app restarts on it). */
export function restartNow(): void {
  void Updates.reloadAsync().catch(() => undefined);
}

/** Once per launch: did the update we downloaded last time start? If not, expo-updates rolled back; say so once. */
async function noteLaunch(): Promise<void> {
  let raw: string | null = null;
  try { raw = await SecureStore.getItemAsync(PENDING_KEY); } catch { raw = null; }
  if (!raw) return;
  await SecureStore.deleteItemAsync(PENDING_KEY).catch(() => undefined);
  try {
    const p = JSON.parse(raw) as Pending;
    if (p.id !== Updates.updateId) useNightly.setState({ rolledBackFrom: p.short });
  } catch { /* damaged note: ignore */ }
}

let launched = false;
/** Nightly only: note the launch, then check once the Mac has answered (so its protocol range is known). */
export function useNightlyUpdates(host: PairedHost | null): void {
  const online = useApp((x) => x.conn === 'online' && x.compat !== null);
  useEffect(() => {
    if (!isNightly() || launched) return;
    launched = true;
    void noteLaunch();
  }, []);
  const way = useApp((x) => x.way);
  useEffect(() => {
    if (!isNightly() || !online) return;
    if (useNightly.getState().checkedAt !== null) return;
    void checkNow(host);
  }, [online, host]);
  // IDX-1682: the phone left home (or came back): ask again by the route that works now, unless an update is already waiting.
  const lastWay = useRef<Way | null>(way);
  useEffect(() => {
    const was = lastWay.current;
    lastWay.current = way;
    if (!isNightly() || !online || was === way || useNightly.getState().checkedAt === null || useNightly.getState().phase === 'ready') return;
    void checkNow(host);
  }, [way, online, host]);
}
