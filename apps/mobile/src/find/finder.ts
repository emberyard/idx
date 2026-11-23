import { requireOptionalNativeModule } from 'expo';
import { findServiceType, readFindAdvert, type FindChannel } from '@idx/protocol/config-phone-find';
import { isNightly } from '../nightly/updates';

/**
 * IDX-1356: the phone finds its Mac on this Wi-Fi (Bonjour, local module `modules/idx-find`). A binary built before this change has no
 * such module: `macFinder()` is null and the pairing screen shows no "On this Wi-Fi" part at all (nothing else changes).
 * Each channel browses only its own service type (Nightly `_idx-nightly._tcp`, stable `_idx-phone._tcp`), the one its Info.plist lists,
 * so the Nightly app never sees the stable Mac app and the other way round.
 */

/** A Mac's advert: its Bonjour instance name (the key), the name shown, and its public id (picks out a paired Mac later). */
/** `pair`: the advert says this Mac lets a NEW phone pair by finding (unauthenticated: it only picks Connect or Scan the QR code). */
export interface FoundMac { key: string; name: string; id: string; pair?: boolean }
export type FinderState = 'ready' | 'denied' | 'failed';
export interface FinderEvents {
  found: (mac: FoundMac) => void;
  lost: (key: string) => void;
  state?: (state: FinderState) => void;
}
export interface MacFinder {
  /** The service type browsed (the channel's). */
  readonly type: string;
  /** Browses until the returned stop is called. Several callers may browse at once (one native browser underneath). */
  browse(on: FinderEvents): () => void;
  /** `http://<ipv4>:<port>` of a found advert, or null (gone, or not reachable over IPv4 within a few seconds). */
  originOf(key: string): Promise<string | null>;
}

interface Sub { remove(): void }
interface FindNative {
  start(type: string): void;
  stop(): void;
  resolve(name: string, type: string): Promise<{ host?: unknown; port?: unknown } | null>;
  addListener(event: 'onFound', fn: (e: { name?: unknown; txt?: unknown }) => void): Sub;
  addListener(event: 'onLost', fn: (e: { name?: unknown }) => void): Sub;
  addListener(event: 'onState', fn: (e: { state?: unknown }) => void): Sub;
}

/** The channel this bundle belongs to: how the app already tells Nightly apart (the variant is fixed when the bundle is built). */
export const findChannel = (): FindChannel => (isNightly() ? 'nightly' : 'stable');

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
/** What the native resolve gave, as an origin, or null when it is not a plain IPv4 address and port. */
export function originOfResolved(r: { host?: unknown; port?: unknown } | null | undefined): string | null {
  if (!r || typeof r.host !== 'string' || !IPV4.test(r.host)) return null;
  const port = typeof r.port === 'number' ? r.port : NaN;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return `http://${r.host}:${port}`;
}

/** Wraps the native module: one browser for every caller, and the adverts seen so far so a late caller gets them at once. */
export function finderOf(native: FindNative, type: string): MacFinder {
  const callers = new Set<FinderEvents>();
  const seen = new Map<string, FoundMac>();
  let state: FinderState | null = null;
  let subs: Sub[] = [];
  const open = (): void => {
    subs = [
      native.addListener('onFound', (e) => {
        const key = typeof e.name === 'string' ? e.name : '';
        const ad = key ? readFindAdvert({ name: key, txt: e.txt }) : null;
        if (!ad) {
          // A changed advert that no longer reads (another version): it is gone for this app.
          if (key && seen.delete(key)) for (const c of [...callers]) c.lost(key);
          return;
        }
        const mac: FoundMac = { key, name: ad.name, id: ad.id, ...(ad.pair ? { pair: true } : {}) };
        seen.set(key, mac);
        for (const c of [...callers]) c.found(mac);
      }),
      native.addListener('onLost', (e) => {
        if (typeof e.name !== 'string' || !seen.delete(e.name)) return;
        for (const c of [...callers]) c.lost(e.name as string);
      }),
      native.addListener('onState', (e) => {
        if (e.state !== 'ready' && e.state !== 'denied' && e.state !== 'failed') return;
        state = e.state;
        for (const c of [...callers]) c.state?.(e.state);
      }),
    ];
    native.start(type);
  };
  const close = (): void => {
    for (const s of subs) s.remove();
    subs = [];
    seen.clear();
    state = null;
    try { native.stop(); } catch { /* already stopped */ }
  };
  return {
    type,
    browse(on) {
      const first = callers.size === 0;
      callers.add(on);
      if (first) {
        try { open(); } catch { callers.delete(on); close(); on.state?.('failed'); return () => undefined; }
      } else {
        if (state) on.state?.(state);
        for (const m of seen.values()) on.found(m);
      }
      let stopped = false;
      return () => {
        if (stopped) return;
        stopped = true;
        callers.delete(on);
        if (callers.size === 0) close();
      };
    },
    async originOf(key) {
      try { return originOfResolved(await native.resolve(key, type)); } catch { return null; }
    },
  };
}

let cached: MacFinder | null | undefined;
/** Tests and the pictures build set this; `undefined` = detect the real native module. */
export const finderOverride: { current: MacFinder | null | undefined } = { current: undefined };

/** The finder, or null when this binary has no find module (then the app behaves as before). */
export function macFinder(): MacFinder | null {
  if (finderOverride.current !== undefined) return finderOverride.current;
  if (cached === undefined) {
    let native: FindNative | null = null;
    try { native = requireOptionalNativeModule<FindNative>('IdxFind'); } catch { native = null; }
    cached = native ? finderOf(native, findServiceType(findChannel())) : null;
  }
  return cached;
}
