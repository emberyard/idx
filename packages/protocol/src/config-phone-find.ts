/**
 * IDX-1356: the phone finds the Mac on the same Wi-Fi and pairs with one tap on the phone and one click on the Mac.
 *
 * - The Mac advertises itself with Bonjour while phone access is on: one service type per channel, so the Nightly iPhone app sees only
 *   the Nightly Mac app and the stable app only the stable one. The advert holds the Mac's name, the sealed listener's port and a public
 *   id (a hash of the Mac's link id). Nothing secret.
 * - The sealed listener (every network) answers only two WebSockets: `/v1/link` (#1305's seal) and `/v1/find` (this pairing). Never
 *   plain HTTP. It and the advert are on only while phone access is on AND (home Wi-Fi was already allowed, OR a phone was paired by
 *   finding before, OR the owner turned on "Let phones on this Wi-Fi find this Mac"): nobody's exposure grows silently (R4-6).
 * - Pairing without a QR: phone and Mac run an ephemeral X25519 exchange with a commitment (the phone commits to its nonce before it
 *   sees the Mac's), and both derive a 6-digit number from the whole exchange. The phone shows it; the Mac shows it among two decoys.
 *   Only picking the phone's number on the Mac pairs. A man in the middle gets different numbers on the two sides; each Mac-side number
 *   he makes costs one try from a budget charged when the Mac sends its half (`exchanges`), so per owner attempt his chance is at most
 *   7 in a million: `exchanges.perMinute` x 2 fresh numbers (a 90 s wait spans two minute windows) plus one charged earlier and still
 *   held as a live prompt (R5-6). Below 1 in 100,000, from any number of addresses. The phone's device key signs the exchange, and its name and key are bound into the number.
 *
 * Browser-safe: no node built-ins, no cipher code. Everything is additive: a Mac or a phone without it pairs by QR as before.
 */
/**
 * IDX-1356 round 6 (lead's decision): pairing a NEW phone by finding is built but does NOT ship. What ships: QR for the first pairing,
 * and a sealed pairing finding its Mac again by itself. With this false, no screen, advert or answer can start a find exchange on the
 * phone, and the Mac answers every find pairing request "pair by QR" before any key work. Tests of the find pairing itself set
 * `findPairingOverride.current = true`; nothing else may.
 */
export const FIND_PAIRING_SHIPPED = false as boolean;
/** Tests only (see `FIND_PAIRING_SHIPPED`). */
export const findPairingOverride: { current: boolean | undefined } = { current: undefined };
/** Whether pairing a new phone by finding is reachable in this build. */
export function findPairingOn(): boolean {
  return findPairingOverride.current ?? FIND_PAIRING_SHIPPED;
}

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
  /** `pair`: '1' while this Mac lets a NEW phone pair by finding (absent = pair by QR). Unauthenticated: it only picks the phone's screen. */
  txt: { version: 'v', id: 'id', pair: 'pair' },
  txtVersion: '2',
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
  /**
   * R4-1: the budget, charged when the Mac sends its half of the exchange (the moment a number exists), so a dropped socket is a spent
   * try. Global across every address; one exchange in flight at a time. Never touches QR pairing. R5-3: only a well-formed first
   * message (the phone's commitment) is charged; junk is dropped free. R5-10: nothing is charged while the Mac app is not open.
   */
  exchanges: {
    /** Across all addresses, any 60 s. */
    perMinute: 3,
    /** Across all addresses, any 10 minutes. */
    per10Min: 8,
    /** From one socket address, any 10 minutes. */
    perAddress: 3,
    windowMs: 10 * 60_000,
    minuteMs: 60_000,
    /** Most addresses remembered (the oldest is evicted first; never all at once). */
    keep: 256,
  },
  /** Unfinished find sockets at once from one address (before any budget is charged). */
  pendingPerAddress: 2,
  /** Throttle after the device key's proof: requests from one phone (its device key) in the window. */
  limits: { windowMs: 10 * 60_000, perPhone: 4, keep: 256 },
  /** R4-9: the Mac's buttons enable only after the prompt has been on screen this long. */
  armMs: 600,
  /** R4-10: system notifications for find requests, overall. */
  notify: { perMinute: 1, per10Min: 3 },
  /** R4-10: longest phone name shown on the Mac (control characters stripped). */
  nameShownMax: 40,
  /** R5-8: what a name that cleans to nothing shows. */
  unnamed: 'Unnamed phone',
  /** R5-7: `/v1/find` upgrades per socket address per minute (its own counter, apart from `/v1/link`'s). */
  upgradesPerMinute: 20,
  /**
   * R5-5: re-finding a paired Mac (iPhone app): one sealed probe at a time per pairing, at most `per10Min` in 10 minutes, and after a
   * failed one a pause that doubles from `backoffMs` up to `backoffMaxMs`.
   */
  refind: { per10Min: 4, windowMs: 10 * 60_000, backoffMs: 30_000, backoffMaxMs: 5 * 60_000, queue: 4 },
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
    /**
     * IDX-1362: the help under `searching` once nothing was found for a few seconds: the real causes, most likely first. The Mac can say
     * nothing when it does not listen, so "turned off or could not start" covers both (Settings ▸ Phone on the Mac says which).
     */
    searchingCauses: [
      'IDX is not open on the Mac.',
      'The Mac is on another Wi-Fi.',
      'Phone access is turned off on the Mac, or could not start (IDX on the Mac: Settings ▸ Phone).',
    ],
    searchingCausesTitle: 'No Mac yet. Check:',
    /** Phone: the quiet row that opens the QR and typed ways. */
    otherWays: 'Other ways to pair',
    /** Phone: nothing found (no Mac on this Wi-Fi, or a Mac without this). */
    noneFound: 'No Mac found on this Wi-Fi. Open IDX on the Mac, or scan its QR code.',
    /** Phone: local network access was turned off for this app in iOS Settings. */
    denied: 'To find your Mac, turn on Local Network for this app in Settings ▸ Privacy & Security ▸ Local Network. Or scan the QR code.',
    openSettings: 'Open Settings',
    /** Phone: the code screen. */
    codeTitle: 'Your number',
    codeBody: (mac: string): string => `On ${mac}, click this number.`,
    codeWaiting: 'Waiting for your Mac…',
    cancel: 'Cancel',
    /** Phone: answers that end a request. */
    macClosed: 'Open IDX on the Mac, then tap Connect again.',
    denied2: 'Not confirmed on your Mac. Tap Connect to try again.',
    ignored: 'Your Mac turned this phone away. Clear it in Settings ▸ Phone on the Mac, then try again.',
    busy: 'Your Mac is answering another phone. Try again in a minute.',
    limited: 'Too many tries. Use the QR code, or wait a few minutes.',
    /** Phone: the owner chose Not now on the Mac (not a refusal). */
    later: 'Not now on your Mac. Tap Connect to try again.',
    expired: 'Nobody answered on the Mac. Tap Connect to try again.',
    failed: 'Could not connect. Tap Connect to try again, or scan the QR code.',
    full: 'Your Mac has the most phones it can pair. Remove one in Settings ▸ Phone.',
    /** Mac: the prompt. */
    /** Fixed wording; the phone's name is shown only as quoted plain text under it (R4-10). */
    promptTitle: 'A phone on this Wi-Fi wants to connect',
    promptName: 'Phone name',
    promptBody: 'Click the number your phone shows.',
    noneOfThese: 'None of these',
    notNow: 'Not now',
    /** Mac: the system notification while the IDX window is not in front. Never carries the phone's name. */
    notifyTitle: 'A phone wants to connect to IDX',
    notifyBody: 'Click to choose the number your phone shows.',
    /** Mac: Settings ▸ Phone, top: lets phones on this Wi-Fi find the Mac (R4-6). */
    /** Mac, Settings ▸ Phone ▸ Advanced: a NEW phone may pair by finding (default off; QR is the first pairing). */
    pairSwitch: 'Let a new phone pair by finding this Mac',
    pairSwitchHelp: 'Off: a new phone pairs by scanning the QR code. On: a phone on the same Wi-Fi can ask to connect and you click its number here.',
    /** Phone: a found Mac that pairs by QR. */
    qrLine: 'On that Mac: Settings › Phone › Show QR code',
    /** Phone: a found Mac this iPhone is already paired with (it connects by itself). */
    pairedLine: 'Paired with this iPhone. Connecting…',
    scanQr: 'Scan the QR code',
    qr: 'This Mac pairs by QR code. On that Mac: Settings › Phone › Show QR code.',
    findSwitch: 'Let phones on this Wi-Fi find this Mac',
    findSwitchHelp: 'On by default. Phones on the same Wi-Fi can see this Mac and pair by its QR code over an encrypted link; a paired iPhone finds it again by itself. Off: only Tailscale, the away address or the relay.',
    /** Mac: Settings ▸ Phone ▸ Advanced section titles. */
    homeTitle: 'Home Wi-Fi',
    awayTitle: 'Away from home',
    /** Mac: Settings ▸ Phone. */
    ignoredTitle: 'Turned away',
    ignoredHelp: 'These phones asked to connect and were turned away three times. They are not shown again until you clear them.',
    /** Mac: Settings ▸ Phone ▸ Advanced, the one switch for the plain path (`unencryptedHome`). */
    unencrypted: 'Allow unencrypted home Wi-Fi',
    unencryptedHelp: 'Off by default. Needed only for older phone apps and the web phone. The current iPhone app is always encrypted. Warning: while this is on, anyone on your Wi-Fi network can read what these phones send, including their sign-in token.',
    clear: 'Clear',
  },
} as const;

export type FindChannel = keyof typeof PHONE_FIND.serviceTypes;

/** The Bonjour service type for a channel. */
export function findServiceType(channel: FindChannel): string {
  return PHONE_FIND.serviceTypes[channel];
}

const DOUBLE_QUOTES = /["\u201C\u201D\u201E\u201F\u00AB\u00BB\u2033\uFF02\u301D\u301E]/gu;
/** Letters that draw nothing (Hangul fillers, blank braille, Khmer inherent vowels, Mongolian vowel separator). */
const INVISIBLE = /[\u115F\u1160\u3164\uFFA0\u2800\u17B4\u17B5\u180E]/gu;

/**
 * R4-10/R5-8: a phone's name as the Mac shows it anywhere (prompt, Settings lists): one line; control, format, zero-width and
 * direction-control characters out (a zero-width joiner stays only inside an emoji sequence); blank letters and double quote marks out
 * (the name is shown inside fixed quotes); runs of combining marks cut to two; spaces collapsed; at most `nameShownMax` characters.
 * Empty after that: `PHONE_FIND.unnamed`. Apostrophes stay ("Ana's iPhone").
 */
export function plainPhoneName(name: string): string {
  let s = String(name ?? '').normalize('NFC').replace(/[\t\n\r\v\f\p{Zl}\p{Zp}\p{Zs}]/gu, ' ');
  s = s.replace(/\u200D(?!\p{Extended_Pictographic})/gu, '').replace(/(?<!\p{Extended_Pictographic}[\p{M}\p{Sk}]*)\u200D/gu, '');
  s = s.replace(/\p{Cc}/gu, '').replace(/(?!\u200D)\p{Cf}/gu, '').replace(INVISIBLE, '').replace(DOUBLE_QUOTES, '');
  s = s.replace(/(^|\s)\p{M}+/gu, '$1').replace(/(\p{M}{2})\p{M}+/gu, '$1').replace(/\s+/g, ' ').trim();
  const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: 'grapheme' }) => { segment(t: string): Iterable<{ segment: string }> } }).Segmenter;
  const parts = Seg ? [...new Seg(undefined, { granularity: 'grapheme' }).segment(s)].map((x) => x.segment) : [...s];
  if (parts.length === 0) return PHONE_FIND.unnamed;
  return parts.length > PHONE_FIND.nameShownMax ? `${parts.slice(0, PHONE_FIND.nameShownMax).join('').trimEnd()}…` : s;
}

/** The code as shown: two groups of three digits ("123 456"). */
export function formatFindCode(code: string): string {
  return /^\d{6}$/.test(code) ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

/** A TXT record as key=value strings, and back. Only the keys this pairing knows are read. */
export function findTxt(id: string, pairOn = false): string[] {
  return [`${PHONE_FIND.txt.version}=${PHONE_FIND.txtVersion}`, `${PHONE_FIND.txt.id}=${id}`, ...(pairOn ? [`${PHONE_FIND.txt.pair}=1`] : [])];
}

/** What a found advert says (its instance name and TXT), or null when it is not one this app can pair with. The port comes from resolving it. */
export function readFindAdvert(ad: { name?: unknown; txt?: unknown }): { name: string; id: string; pair: boolean } | null {
  const txt = (ad.txt ?? {}) as Record<string, unknown>;
  const name = typeof ad.name === 'string' ? ad.name.trim().slice(0, 80) : '';
  const id = typeof txt[PHONE_FIND.txt.id] === 'string' ? (txt[PHONE_FIND.txt.id] as string) : '';
  if (!name || txt[PHONE_FIND.txt.version] !== PHONE_FIND.txtVersion || !new RegExp(`^[0-9a-f]{${PHONE_FIND.idChars}}$`).test(id)) return null;
  return { name, id, pair: txt[PHONE_FIND.txt.pair] === '1' };
}
