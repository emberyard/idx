import { pairTargetFromTyped, parsePairingUrl, type PairTarget } from '@idx/phone-core';

/**
 * A link that should open the pairing screen.
 * The QR on the Mac is still `https://<mac>/pair#CODE` (the code stays in the fragment).
 * Android also accepts `idx://pair?origin=<url>&code=<code>` so a link can open this app
 * without putting the device token in the link. The code is the one-time pairing code, not a token.
 */
export function targetFromLink(raw: string): PairTarget | null {
  const scanned = parsePairingUrl(raw);
  if (scanned) return scanned;
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol !== 'idx:') return null;
  if (u.hostname !== 'pair') return null;
  return pairTargetFromTyped(u.searchParams.get('origin') ?? '', u.searchParams.get('code') ?? '');
}
