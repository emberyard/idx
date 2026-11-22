/**
 * IDX-1347 (security review finding 2): the sealed home Wi-Fi path. On home Wi-Fi the phone gateway is plain HTTP, so a request
 * captured on the same Wi-Fi gives away the phone's bearer. A phone app that has a secure random source and a device key talks to the
 * Mac over one WebSocket on the same listener that speaks only the seal from `@idx/phone-relay` (ephemeral X25519 + a per-phone 32-byte
 * secret, HKDF-SHA256, ChaCha20-Poly1305 with counters). The bearer and every call travel inside it.
 *
 * Nothing here is shown to the person except the one Settings ▸ Phone line (`copy.plainOff*`). Everything is additive: a phone or a
 * Mac without it keeps plain home Wi-Fi exactly as before. Browser-safe: no node built-ins, no cipher code.
 */
export const PHONE_LINK = {
  /** The one WebSocket path that speaks only the seal. Binary frames in the relay's frame shape, one leg per socket. */
  path: '/v1/link',
  /** The leg id inside the frame header (a direct socket has exactly one leg). */
  conn: 1,
  /**
   * The pairing QR carries the one-time pairing secret in the query (`/pair?s=<secret>#<code>`): every released phone app reads only the
   * origin, the path and the fragment, so it pairs as before. The native app never sends the query. A browser that opens the link sends
   * it in the request line, so the Mac drops that secret the moment it sees one there.
   */
  qrParam: 's',
  /** New connects per socket address per minute on the sealed path, before any handshake. */
  connectsPerMinute: 30,
  /** Sockets on the sealed path from one address that have not finished their handshake, at once. */
  pendingPerAddress: 4,
  connectWindowMs: 60_000,
  /** The handshake and the first auth or pair message must finish within this. */
  handshakeMs: 10_000,
  /** Wire feature id (PHONE_COMPAT) and the info field the probe reads. */
  feature: 'link.v1',
  /** Copy. Settings ▸ Phone shows one line, only when every paired phone uses the sealed path (or plain is already off). */
  copy: {
    plainOff: 'Plain home Wi-Fi',
    plainOffHelp: 'Every paired phone now talks to this Mac sealed on home Wi-Fi. Turn this off to refuse unsealed home Wi-Fi connections. Older phone apps and the web phone then need Tailscale or the away address.',
    plainOffOnHelp: 'Unsealed home Wi-Fi connections are refused. Older phone apps and the web phone need Tailscale or the away address.',
    enrollPlain: 'This needs an encrypted connection (Tailscale or the away address).',
    keyTaken: 'This phone already registered a different key.',
    keyBad: 'That is not a key this Mac can use.',
    linkTaken: 'This phone already has its sealed connection.',
    /** Pairing: the QR carried the sealed secret, but the Mac's answer on the Wi-Fi did not offer the sealed path. Nothing was sent. */
    noSeal: 'Your Mac did not offer its encrypted connection, so the code was not sent. Show a new QR code on the Mac and try again.',
    /** Pairing: the QR's one-time secret was refused (another app, such as the Camera, opened the link first, or it expired). */
    sealUsed: 'This QR code was already opened in another app, or it expired. Show a new one on the Mac and scan it in this app.',
    /** The phone has its sealed secret but home Wi-Fi does not take it and no encrypted address answers (e.g. the Mac went back a version). */
    reconnect: 'To reconnect, open this app once over Tailscale or the away address, or pair again.',
    /** Settings ▸ Phone, a phone's row: its key or secret changed after pairing. */
    keyChanged: (at: string) => `Device key added ${at}`,
    linkChanged: (at: string) => `Encrypted home Wi-Fi set up ${at}`,
  },
} as const;

/**
 * The pairing QR with the sealed-path secret added (`?s=`), or the plain one when there is none. The code stays in the fragment, which
 * no request ever carries.
 */
export function linkPairingUrl(pairUrl: string, code: string, secret: string | null): string {
  return secret ? `${pairUrl}?${PHONE_LINK.qrParam}=${secret}#${code}` : `${pairUrl}#${code}`;
}

/** The sealed-path secret in a scanned pairing link, or null (a link from an older Mac has none). */
export function linkSecretOf(scanned: string): string | null {
  const hash = scanned.indexOf('#');
  const head = hash < 0 ? scanned : scanned.slice(0, hash);
  let u: URL;
  try { u = new URL(head); } catch { return null; }
  const s = u.searchParams.get(PHONE_LINK.qrParam);
  return s && /^[A-Za-z0-9_-]{43}$/.test(s) ? s : null;
}

/**
 * Whether an address is an encrypted path for the sealed secret and the device key: https (Tailscale Serve, the away address) or the
 * relay. Plain http, even to a 100.x Tailscale address, is not proof: with Tailscale off on either side it is just the Wi-Fi.
 */
export function encryptedOrigin(origin: string): boolean {
  return origin.startsWith('https://') || origin.startsWith('relay+');
}

/** The sealed socket of a home origin: `http://192.168.1.5:47624` -> `ws://192.168.1.5:47624/v1/link`. Null for anything that is not plain http. */
export function linkSocketOf(origin: string): string | null {
  if (!origin.startsWith('http://')) return null;
  return `ws://${origin.slice('http://'.length)}${PHONE_LINK.path}`;
}
