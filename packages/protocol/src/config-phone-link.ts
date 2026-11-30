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
  /**
   * IDX-1364: the sealed path's room id (`&r=`, 32 hex) in the same QR. With it the app pairs inside the seal with no request in the clear
   * first (no `/api/info` probe), which is what makes a QR on the encrypted listener work: that listener answers nothing in the clear.
   */
  qrRoomParam: 'r',
  /** New connects per socket address per minute on the sealed path, before any handshake. */
  connectsPerMinute: 30,
  /** Sockets on the sealed path from one address that have not finished their handshake, at once. */
  pendingPerAddress: 4,
  connectWindowMs: 60_000,
  /** A removed phone's secret is kept this long (at most `removedKeep` of them) so the phone can be told, inside its seal, that it was removed. */
  removedKeepMs: 30 * 24 * 60 * 60_000,
  removedKeep: 20,
  /** The handshake and the first auth or pair message must finish within this. */
  handshakeMs: 10_000,
  /** A home Wi-Fi QR waits this long for the Mac's secrets key (it seals the phone's secret); without it the QR is plain, as before. */
  sealerWaitMs: 3000,
  /**
   * A sealed pairing that has not opened a sealed session within this is removed: its last pairing message was lost, so the phone kept
   * nothing. The pairing it was to replace ends only at that first session, so the phone keeps working on its old one meanwhile.
   */
  firstAuthMs: 10 * 60_000,
  /** The phone shows `copy.notKnown` after this many refused seals at home in a row. */
  refusedBeforeLine: 3,
  /** Wire feature id (PHONE_COMPAT) and the info field the probe reads. */
  feature: 'link.v1',
  /**
   * Copy. The device key and the sealed secret are set only at QR pairing (the secret in the QR, the key in the sealed pairing request);
   * nothing after pairing can set or replace them. Settings ▸ Phone shows the plain switch only when every paired phone is sealed.
   */
  copy: {
    plainOff: 'Plain home Wi-Fi',
    plainOffHelp: 'Every paired phone now talks to this Mac sealed on home Wi-Fi. Turn this off to refuse unsealed home Wi-Fi connections. Older phone apps and the web phone then need Tailscale or the away address; older apps only say they cannot reach the Mac.',
    plainOffOnHelp: 'Unsealed home Wi-Fi connections are refused. Older phone apps and the web phone need Tailscale or the away address; older apps only say they cannot reach the Mac.',
    /** Settings ▸ Phone, beside the switch: the paired phones that do not (or would not) connect at home while it is off. */
    plainOffStops: (names: string): string => `Not at home while this is off: ${names}. Pair each again from a home Wi-Fi QR.`,
    /** Pairing: the QR carried the sealed secret, but the Mac's answer on the Wi-Fi did not offer the sealed path. Nothing was sent. */
    noSeal: 'Your Mac did not offer its encrypted connection, so the code was not sent. Show a new QR code on the Mac and try again.',
    /** Pairing: the QR's one-time secret was refused (another app, such as the Camera, opened the link first, or it expired). */
    sealUsed: 'This QR code was already opened in another app, or it expired. Show a new one on the Mac and scan it in this app.',
    /** A sealed phone: home Wi-Fi answers but no longer offers the seal (the Mac went back a version) and nothing encrypted answers. */
    reconnect: 'Your Mac no longer offers encrypted home Wi-Fi. Pair again to connect at home.',
    /** Home Wi-Fi refused this phone's plain connection (plain home Wi-Fi is off on the Mac). */
    plainOffPhone: 'Plain home Wi-Fi is off on your Mac. Pair again to connect at home.',
    /** Settings ▸ Phone, the row of an iPhone app not paired with the seal. */
    pairAgain: 'Pair again to encrypt home Wi-Fi',
    /** Settings ▸ Phone, the row of a pairing that replaced an earlier one (a re-pair, or someone else's with a photographed QR). */
    replaced: (when: string): string => `Replaced the earlier pairing, ${when}`,
    /** A sealed phone whose secret home refuses again and again (removed long ago, or the Mac lost its sealed-path settings). */
    notKnown: 'Your Mac no longer knows this phone at home. If it was removed or the Mac was reset, pair again.',
  },
} as const;

/**
 * The pairing QR with the sealed-path secret added (`?s=`), or the plain one when there is none. The code stays in the fragment, which
 * no request ever carries.
 */
export function linkPairingUrl(pairUrl: string, code: string, secret: string | null, room?: string | null): string {
  if (!secret) return `${pairUrl}#${code}`;
  return `${pairUrl}?${PHONE_LINK.qrParam}=${secret}${room ? `&${PHONE_LINK.qrRoomParam}=${room}` : ''}#${code}`;
}

/** IDX-1364: the sealed path's room id in a scanned pairing link, or null (a link from an older Mac has none). */
export function linkRoomOf(scanned: string): string | null {
  const hash = scanned.indexOf('#');
  const head = hash < 0 ? scanned : scanned.slice(0, hash);
  let u: URL;
  try { u = new URL(head); } catch { return null; }
  const r = u.searchParams.get(PHONE_LINK.qrRoomParam);
  return r && /^[0-9a-f]{32}$/.test(r) ? r : null;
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

/** The sealed socket of a home origin: `http://192.168.1.5:47624` -> `ws://192.168.1.5:47624/v1/link`. Null for anything that is not plain http. */
export function linkSocketOf(origin: string): string | null {
  if (!origin.startsWith('http://')) return null;
  return `ws://${origin.slice('http://'.length)}${PHONE_LINK.path}`;
}
