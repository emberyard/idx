import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_RELAY, parseRelayPairing } from '@idx/protocol/config-phone-relay';
import { linkRoomOf, linkSecretOf } from '@idx/protocol/config-phone-link';

export interface PairTarget {
  /** The Mac's gateway origin, e.g. `https://studio.tail1234.ts.net` (the socket is `<origin>/ws`). A relay origin starts with `relay+`. */
  origin: string;
  code: string;
  /** Set when the QR is a relay pairing. The secret stays in this object and is not sent in the clear. */
  relay?: { socketUrl: string; psk: string; roomId: string };
  /** IDX-1347: the one-time secret for pairing sealed on home Wi-Fi (`?s=` in a newer Mac's QR). Never sent; absent from an older Mac's QR. */
  link?: string;
  /** IDX-1364: the sealed path's room id from the QR (`&r=`). With it, pairing sends nothing in the clear (no probe first). */
  room?: string;
}

const CODE = new RegExp(`^[${PHONE_REMOTE.pairing.alphabet}]{${PHONE_REMOTE.pairing.codeLength}}$`);

/** A typed code: upper case, spaces and dashes dropped (the same rule as the host's `normalizeCode`). */
export function normalizeTypedCode(raw: string): string {
  return raw.toUpperCase().replace(/[\s-]/g, '');
}

/** Only http(s), no user info, no path beyond `/pair`. Returns the origin, or null. */
export function originOf(address: string): string | null {
  let u: URL;
  try {
    u = new URL(address.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password || !u.hostname) return null;
  return `${u.protocol}//${u.host}`;
}

/**
 * IDX-674: the QR in Settings ▸ Phone is `<origin>/pair#<code>` (the code rides in the fragment, never in a request). The
 * native app reads the origin and the code from it; anything else is not a pairing code from this Mac.
 */
export function parsePairingUrl(scanned: string): PairTarget | null {
  if (scanned.startsWith(PHONE_RELAY.scheme)) {
    const relay = parseRelayPairing(scanned);
    if (!relay) return null;
    return { origin: relay.origin, code: relay.code, relay: { socketUrl: relay.socketUrl, psk: relay.psk, roomId: relay.roomId } };
  }
  const hash = scanned.indexOf('#');
  if (hash < 0) return null;
  const origin = originOf(scanned.slice(0, hash));
  if (!origin) return null;
  let path: string;
  try { path = new URL(scanned.slice(0, hash)).pathname; } catch { return null; }
  if (path !== '/pair') return null;
  let code: string;
  try { code = normalizeTypedCode(decodeURIComponent(scanned.slice(hash + 1))); } catch { return null; }
  if (!CODE.test(code)) return null;
  const link = linkSecretOf(scanned);
  const room = link ? linkRoomOf(scanned) : null;
  return link ? { origin, code, link, ...(room ? { room } : {}) } : { origin, code };
}

/**
 * Typed by hand: an address and a code. A whole pairing link pasted into the address
 * (`https://mac/pair#CODE`) wins over whatever is in the code field.
 */
export function pairTargetFromTyped(address: string, rawCode: string): PairTarget | null {
  const fromLink = parsePairingUrl(address.trim());
  if (fromLink) return fromLink;
  const origin = originOf(/^https?:\/\//i.test(address.trim()) ? address : `https://${address.trim()}`);
  const code = normalizeTypedCode(rawCode);
  return origin && CODE.test(code) ? { origin, code } : null;
}

export const socketUrlOf = (origin: string): string =>
  origin.startsWith(PHONE_RELAY.originPrefix)
    ? `${origin.slice(PHONE_RELAY.originPrefix.length)}/phone`
    : `${origin.replace(/^http/, 'ws')}/ws`;

/** IDX-1344: the address a socket URL from `socketUrlOf` was made from. */
export const originOfSocketUrl = (url: string): string =>
  url.startsWith('ws') && url.endsWith('/ws')
    ? `${url.replace(/^ws/, 'http').slice(0, -'/ws'.length)}`
    : url.endsWith('/phone') ? `${PHONE_RELAY.originPrefix}${url.slice(0, -'/phone'.length)}` : url;

/**
 * `outdated`: the Mac is too old (it refused the request itself with a 403 the Mac did not explain: an IDX from before the native app checks a
 * browser Origin first; or its protocol is below ours). `appOutdated` (IDX-746): the Mac is newer than this app can talk to.
 */
export type PairError = 'wrong' | 'expired' | 'limited' | 'full' | 'failed' | 'outdated' | 'appOutdated';
const HOST_ERRORS = new Set<string>(['wrong', 'expired', 'limited', 'full']);

/** The pairing reply, by status and body (the same statuses the web pairing page reads). */
export function pairOutcome(status: number, body: unknown): { ok: true; token: string; deviceId: string } | { ok: false; error: PairError } {
  const H = PHONE_REMOTE.http;
  if (status === H.ok && typeof body === 'object' && body !== null) {
    const b = body as { token?: unknown; deviceId?: unknown };
    if (typeof b.token === 'string' && /^[0-9a-f]{64}$/.test(b.token) && typeof b.deviceId === 'string') return { ok: true, token: b.token, deviceId: b.deviceId };
  }
  // The Mac's own reason wins: "wrong" is shown only when the Mac says `wrong` (IDX-746 F3).
  const said = typeof body === 'object' && body !== null ? (body as { error?: unknown }).error : undefined;
  if (typeof said === 'string' && HOST_ERRORS.has(said)) return { ok: false, error: said as PairError };
  // A 403 the Mac did not explain (an IDX from before the native app refuses the request itself, before it reads the body; a proxy may
  // rewrite or drop the body): the Mac is too old, not the code wrong.
  if (status === H.forbidden) return { ok: false, error: 'outdated' };
  const error: PairError = status === H.tooMany ? 'limited' : status === H.gone ? 'expired' : status === H.conflict ? 'full' : 'failed';
  return { ok: false, error };
}
