/**
 * IDX-1356: the phone finds the Mac on the same Wi-Fi and pairs with one tap on the phone and one click on the Mac.
 *
 * - The Mac advertises itself with Bonjour while phone access is on: one service type per channel, so the Nightly iPhone app sees only
 *   the Nightly Mac app and the stable app only the stable one. The advert holds the Mac's name, the sealed listener's port and a public
 *   id (a hash of the Mac's link id). Nothing secret.
 * - The sealed listener (every network, on whenever phone access is on) answers only two WebSockets: `/v1/link` (#1305's seal) and
 *   `/v1/find` (this pairing). Never plain HTTP. "Also allow home Wi-Fi" still governs only the plain path.
 * - Pairing without a QR: phone and Mac run an ephemeral X25519 exchange with a commitment (the phone commits to its nonce before it
 *   sees the Mac's), and both derive a 6-digit code from the whole exchange. The phone shows it; the Mac shows it in a prompt with
 *   Allow / Not this phone. Only Allow on the Mac pairs; the phone then gets its sealed secret and registers its device key inside that
 *   exchange, as QR pairing does. A man in the middle gets different codes on the two sides (he can make them match with chance one in
 *   a million per try, and tries are throttled). The person must compare the two codes: the click is the only channel he does not own.
 *
 * Browser-safe: no node built-ins, no cipher code. Everything is additive: a Mac or a phone without it pairs by QR as before.
 */
export const PHONE_FIND = {
  /** The one WebSocket path of the find pairing. Binary messages, see `@idx/phone-relay` `find-session`. */
  path: '/v1/find',
  /** Wire feature id. */
  feature: 'find.v1',
  /** Bonjour service types, one per channel (each at most 15 characters before `._tcp`). Tests use their own. */
  serviceTypes: { stable: '_idx-phone._tcp', nightly: '_idx-nightly._tcp' },
  /** The sealed listener's preferred port is the phone port plus this (47626 stable, 47627 Nightly); a busy port falls back to any free one. */
  sealedPortOffset: 2,
  /** TXT keys: protocol version of this pairing, the Mac's public id. */
  txt: { version: 'v', id: 'id' },
  txtVersion: '1',
  /** The public id in the advert: hex chars of SHA-256("idx-find-id" + link id). Lets a paired phone pick out its own Mac. */
  idChars: 16,
  /** Longest Mac name in the advert (Bonjour instance names are at most 63 bytes). */
  nameMaxBytes: 63,
  /** A pairing request lives this long, from the phone's hello to the click. */
  requestMs: 60_000,
  /** The key exchange and the phone's hello must finish within this. */
  handshakeMs: 10_000,
  /** After Allow, the phone has this long to take its pairing. */
  finishMs: 15_000,
  /** Throttles, before any prompt is shown. */
  limits: {
    windowMs: 10 * 60_000,
    /** Requests from one socket address in the window. */
    perAddress: 6,
    /** Requests from one phone (its device key) in the window. */
    perPhone: 4,
    /** Requests from anyone in the window. */
    total: 20,
    /** Unfinished find sockets at once from one address. */
    pendingPerAddress: 2,
  },
  /** After this many "Not this phone" answers, that phone is ignored until the owner clears it in Settings ▸ Phone. */
  refusalsBeforeIgnore: 3,
  /** At most this many ignored phones are remembered (oldest dropped). */
  ignoredKeep: 20,
  codeDigits: 6,
  /** The Mac app counts as open when its presence report is this fresh (desktop main reports every 15 s). */
  macOpenMs: 45_000,
  copy: {
    /** Phone: the row on the pairing screen. */
    sectionTitle: 'On this Wi-Fi',
    connect: 'Connect',
    searching: 'Looking for your Mac on this Wi-Fi…',
    /** Phone: one line under `searching` once nothing was found for a few seconds. */
    searchingHelp: 'Open IDX on the Mac, on the same Wi-Fi as this iPhone.',
    /** Phone: the quiet row that opens the QR and typed ways. */
    otherWays: 'Other ways to pair',
    /** Phone: nothing found (no Mac on this Wi-Fi, or a Mac without this). */
    noneFound: 'No Mac found on this Wi-Fi. Open IDX on the Mac, or scan its QR code.',
    /** Phone: local network access was turned off for this app in iOS Settings. */
    denied: 'To find your Mac, turn on Local Network for this app in Settings ▸ Privacy & Security ▸ Local Network. Or scan the QR code.',
    openSettings: 'Open Settings',
    /** Phone: the code screen. */
    codeTitle: 'Check the number',
    codeBody: (mac: string): string => `On ${mac}, click this number.`,
    codeWaiting: 'Waiting for your Mac…',
    cancel: 'Cancel',
    /** Phone: answers that end a request. */
    macClosed: 'Open IDX on the Mac, then tap Connect again.',
    denied2: 'Not confirmed on your Mac. Tap Connect to try again.',
    ignored: 'Your Mac turned this phone away. Clear it in Settings ▸ Phone on the Mac, then try again.',
    busy: 'Your Mac is answering another phone. Try again in a minute.',
    limited: 'Too many tries. Wait a few minutes, or scan the QR code.',
    expired: 'Nobody answered on the Mac. Tap Connect to try again.',
    failed: 'Could not connect. Tap Connect to try again, or scan the QR code.',
    full: 'Your Mac has the most phones it can pair. Remove one in Settings ▸ Phone.',
    /** Mac: the prompt. */
    promptTitle: (phone: string): string => `${phone} wants to connect`,
    promptBody: 'Click the number your phone shows.',
    noneOfThese: 'None of these',
    /** Mac: the system notification while the IDX window is not in front (once per request). */
    notifyTitle: (phone: string): string => `${phone} wants to connect`,
    notifyBody: 'Click to choose the number your phone shows.',
    /** Mac: Settings ▸ Phone. */
    ignoredTitle: 'Turned away',
    ignoredHelp: 'These phones asked to connect and were turned away three times. They are not shown again until you clear them.',
    /** Mac: Settings ▸ Phone ▸ Advanced, the one switch for the plain path (`unencryptedHome`). */
    unencrypted: 'Allow unencrypted home Wi-Fi',
    unencryptedHelp: 'Needed only for older phone apps and the web phone. The current iPhone app is always encrypted.',
    clear: 'Clear',
  },
} as const;

export type FindChannel = keyof typeof PHONE_FIND.serviceTypes;

/** The Bonjour service type for a channel. */
export function findServiceType(channel: FindChannel): string {
  return PHONE_FIND.serviceTypes[channel];
}

/** The code as shown: two groups of three digits ("123 456"). */
export function formatFindCode(code: string): string {
  return /^\d{6}$/.test(code) ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

/** A TXT record as key=value strings, and back. Only the keys this pairing knows are read. */
export function findTxt(id: string): string[] {
  return [`${PHONE_FIND.txt.version}=${PHONE_FIND.txtVersion}`, `${PHONE_FIND.txt.id}=${id}`];
}

/** What a found advert says (its instance name and TXT), or null when it is not one this app can pair with. The port comes from resolving it. */
export function readFindAdvert(ad: { name?: unknown; txt?: unknown }): { name: string; id: string } | null {
  const txt = (ad.txt ?? {}) as Record<string, unknown>;
  const name = typeof ad.name === 'string' ? ad.name.trim().slice(0, 80) : '';
  const id = typeof txt[PHONE_FIND.txt.id] === 'string' ? (txt[PHONE_FIND.txt.id] as string) : '';
  if (!name || txt[PHONE_FIND.txt.version] !== PHONE_FIND.txtVersion || !new RegExp(`^[0-9a-f]{${PHONE_FIND.idChars}}$`).test(id)) return null;
  return { name, id };
}
