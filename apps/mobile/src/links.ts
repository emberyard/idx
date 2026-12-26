import { Linking } from 'react-native';
import { pairTargetFromTyped, parsePairingUrl, type PairTarget } from '@idx/phone-core';
import { compareVersions } from '@idx/protocol/config-compat';
import { APP_VERSION } from './appInfo';
import { go, type Route } from './store';

/**
 * A link that should open the pairing screen.
 * The QR on the Mac is still `https://<mac>/pair#CODE` (the code stays in the fragment).
 * Android also accepts `idx://pair?origin=<url>&code=<code>` so a link can open this app
 * without putting the device token in the link. The code is the one-time pairing code, not a token.
 */
/** IDX-1113: the stable app's scheme, and IDX Nightly's (a link to one never opens the other). */
const OWN_SCHEMES = new Set(['idx:', 'idx-nightly:']);

export function targetFromLink(raw: string): PairTarget | null {
  const scanned = parsePairingUrl(raw);
  if (scanned) return scanned;
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (!OWN_SCHEMES.has(u.protocol)) return null;
  if (u.hostname !== 'pair') return null;
  return pairTargetFromTyped(u.searchParams.get('origin') ?? '', u.searchParams.get('code') ?? '');
}

/** `idx://chat/<id>` opens that chat. Anything else is not a chat link. */
export function chatIdFromLink(raw: string): string | null {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (!OWN_SCHEMES.has(u.protocol) || u.hostname !== 'chat') return null;
  const id = decodeURIComponent(u.pathname.replace(/^\//, '')).trim();
  return id || null;
}

/** The route a link should open, or null when it is not a chat link. */
export function routeFromUrl(raw: string): Route | null {
  const id = chatIdFromLink(raw);
  return id ? { name: 'chat', id } : null;
}

/** The launch URL and later `idx://` links. A rejected initial URL is swallowed (it is not an unhandled rejection). */
export function subscribeLinks(open: (url: string | null | undefined) => void): () => void {
  void Linking.getInitialURL().then(open, () => undefined);
  const sub = Linking.addEventListener('url', (e) => open(e.url));
  return () => sub.remove();
}

/** Open the chat a link names. Pairing links stay on the pairing screen. */
export function applyLink(raw: string): boolean {
  const route = routeFromUrl(raw);
  if (!route) return false;
  go(route);
  return true;
}

/** Which update screen: a Mac older than this app is the Mac's update, even if the protocol verdict says otherwise. */
export function updateKind(verdict: string, hostVersion: string | null): 'macOld' | 'appOld' {
  if (verdict === 'mac-too-old') return 'macOld';
  if (hostVersion && compareVersions(hostVersion, APP_VERSION) < 0) return 'macOld';
  return 'appOld';
}
