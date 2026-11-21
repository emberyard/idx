/**
 * IDX-1113: the ways a phone can reach one Mac. A Mac has a home address (same Wi-Fi) and may have an away address (Tailscale, a tunnel,
 * a relay: whatever the person set up). The phone keeps both, tries them in order and says which one it is using. Pure: no network here.
 */

export type Way = 'home' | 'tailscale' | 'away';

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

/** Which way an address is: the home network, Tailscale, or something else reached over the internet. */
export function wayOf(origin: string): Way {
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
  const u = parse(address.trim());
  if (!u || u.username || u.password || !u.hostname) return 'bad';
  if (u.pathname !== '/' || u.search || u.hash) return 'bad';
  if (u.protocol === 'http:' && !isLocalHost(u.hostname) && !isTailscaleHost(u.hostname)) return 'plain';
  return null;
}

/** The origin of a good address (`https://mac.example.com`), or null when `addressProblem` would refuse it. */
export function cleanAddress(address: string): string | null {
  if (addressProblem(address) !== null) return null;
  const u = parse(address.trim())!;
  return `${u.protocol}//${u.host}`;
}

/**
 * The addresses to try, in order: home first, then Tailscale, then the rest, each once. Anything that fails `addressProblem` is
 * dropped, so a damaged or downgraded entry can never make the phone speak plain http to the internet.
 */
export function orderedOrigins(primary: string, extra: readonly string[] = []): string[] {
  const rank: Record<Way, number> = { home: 0, tailscale: 1, away: 2 };
  const seen = new Set<string>();
  const all = [primary, ...extra].map(cleanAddress).filter((o): o is string => o !== null).filter((o) => !seen.has(o) && !!seen.add(o));
  return all.map((o, i) => ({ o, i })).sort((a, b) => rank[wayOf(a.o)] - rank[wayOf(b.o)] || a.i - b.i).map((x) => x.o);
}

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
    return `Away, connected through ${way === 'tailscale' ? WAY_COPY.tailscale : WAY_COPY.away}`;
  },
  plain: 'That address is not encrypted. Use an https address, or one on your home network.',
} as const;
