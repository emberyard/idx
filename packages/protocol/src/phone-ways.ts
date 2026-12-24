/**
 * IDX-1113: the ways a phone can reach one Mac. A Mac has a home address (same Wi-Fi) and may have Tailscale, a relay, and an away address.
 * The phone keeps them, tries them in order and says which one it is using. Pure: no network here.
 */
import { PHONE_RELAY, isRelayLoopback } from './config-phone-relay.js';

export type Way = 'home' | 'tailscale' | 'relay' | 'away';

const octets = (host: string): number[] | null => {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const n = m.slice(1).map(Number);
  return n.every((x) => x <= 255) ? n : null;
};

/** Loopback, a private (RFC 1918) or link-local address, `localhost`, or a `.local` name: reachable only from the same network. */
export function isLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '::1' || h.endsWith('.local')) return true;
  const o = octets(h);
  if (!o) return /^f[cd][0-9a-f]{2}:/.test(h) || h.startsWith('fe80:');
  const [a, b] = o as [number, number, number, number];
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}

/** Tailscale's own range (100.64.0.0/10) or a MagicDNS name. Traffic there is end to end encrypted by Tailscale even without https. */
export function isTailscaleHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h.endsWith('.ts.net')) return true;
  const o = octets(h);
  return o !== null && o[0] === 100 && o[1]! >= 64 && o[1]! <= 127;
}

const parse = (origin: string): URL | null => {
  try {
    const u = new URL(origin);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u : null;
  } catch {
    return null;
  }
};

/** A stored relay address: `relay+wss://host/v1/rooms/<id>` (or `relay+ws://` on this computer). */
function relayUrl(origin: string): URL | null {
  if (!origin.startsWith(PHONE_RELAY.originPrefix)) return null;
  try {
    const u = new URL(origin.slice(PHONE_RELAY.originPrefix.length));
    if (u.protocol === 'wss:') return u;
    if (u.protocol === 'ws:' && isRelayLoopback(u.hostname)) return u;
    return null;
  } catch {
    return null;
  }
}

/** Which way an address is: home, Tailscale, the relay, or something else reached over the internet. */
export function wayOf(origin: string): Way {
  if (origin.startsWith(PHONE_RELAY.originPrefix)) return relayUrl(origin) ? 'relay' : 'away';
  const u = parse(origin);
  if (!u) return 'away';
  if (isLocalHost(u.hostname)) return 'home';
  return isTailscaleHost(u.hostname) ? 'tailscale' : 'away';
}

/**
 * Plain http (so no encryption) is only for the home network and Tailscale's own range. Any other address must be https.
 * `bad` = not an address at all, or carries a login or path; `plain` = http to somewhere that is not home or Tailscale.
 */
export function addressProblem(address: string): 'bad' | 'plain' | null {
  const trimmed = address.trim();
  if (trimmed.startsWith(PHONE_RELAY.originPrefix)) return relayUrl(trimmed) ? null : 'bad';
  const u = parse(trimmed);
  if (!u || u.username || u.password || !u.hostname) return 'bad';
  if (u.pathname !== '/' || u.search || u.hash) return 'bad';
  if (u.protocol === 'http:' && !isLocalHost(u.hostname) && !isTailscaleHost(u.hostname)) return 'plain';
  return null;
}

/** The origin of a good address (`https://mac.example.com`), or null when `addressProblem` would refuse it. */
export function cleanAddress(address: string): string | null {
  const trimmed = address.trim();
  if (trimmed.startsWith(PHONE_RELAY.originPrefix)) {
    const u = relayUrl(trimmed);
    if (!u || !PHONE_RELAY.roomPath.test(u.pathname)) return null;
    return `${PHONE_RELAY.originPrefix}${u.protocol}//${u.host}${u.pathname.replace(/\/$/, '')}`;
  }
  if (addressProblem(address) !== null) return null;
  const u = parse(trimmed)!;
  return `${u.protocol}//${u.host}`;
}

/**
 * The addresses to try, in order: home first, then Tailscale, then the relay, then the rest, each once. Anything that fails
 * `addressProblem` is dropped, so a damaged or downgraded entry can never make the phone speak plain http to the internet.
 */
export function orderedOrigins(primary: string, extra: readonly string[] = []): string[] {
  const rank: Record<Way, number> = { home: 0, tailscale: 1, relay: 2, away: 3 };
  const seen = new Set<string>();
  const all = [primary, ...extra].map(cleanAddress).filter((o): o is string => o !== null).filter((o) => !seen.has(o) && !!seen.add(o));
  return all.map((o, i) => ({ o, i })).sort((a, b) => rank[wayOf(a.o)] - rank[wayOf(b.o)] || a.i - b.i).map((x) => x.o);
}

/** Unencrypted http to a home address: the one kind of address that shows a phone's token to whoever answers or listens there. */
export const isPlainHome = (origin: string): boolean => origin.startsWith('http://') && wayOf(origin) === 'home';

export const WAY_COPY = {
  home: 'On home network',
  mac: 'Mac not reachable',
  tailscale: 'Tailscale',
  away: 'your away address',
  /** The plain state line. `way` is only read while connected. */
  line: (state: 'connecting' | 'online' | 'offline' | 'unpaired', way: Way | null): string => {
    if (state === 'offline') return WAY_COPY.mac;
    if (state !== 'online' || way === null) return 'Connecting';
    if (way === 'home') return WAY_COPY.home;
    if (way === 'relay') return 'Away, connected through relay';
    return `Away, connected through ${way === 'tailscale' ? WAY_COPY.tailscale : WAY_COPY.away}`;
  },
  plain: 'That address is not encrypted. Use an https address, or one on your home network.',
} as const;
