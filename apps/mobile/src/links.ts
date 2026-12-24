import { Linking } from 'react-native';
import { pairTargetFromTyped, parsePairingUrl, type PairTarget } from '@idx/phone-core';
import { compareVersions } from '@idx/protocol/config-compat';
import type { Attention } from '@idx/protocol/schemas';
import { APP_VERSION } from './appInfo';
import { go, useApp, type Route } from './store';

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

/** The one chat that is waiting, when there is exactly one. */
export function singleWaitingId(attention: readonly Pick<Attention, 'kind' | 'sessionId'>[]): string | null {
  const ids = [...new Set(attention.filter((a) => a.kind === 'permission').map((a) => a.sessionId))];
  return ids.length === 1 ? ids[0]! : null;
}

/** Set when the reader pops back to the Inbox, so the same chat is not pushed again until the next foreground. */
let skipAutoId: string | null = null;

export function noteLeftChat(id: string): void {
  skipAutoId = id;
}

export function clearAutoSkip(): void {
  skipAutoId = null;
}

/**
 * IDX-1185 PH-06: on launch or foreground, one waiting request opens that chat (`listsAreFresh` says when).
 * Back from that chat stays on the Inbox until the app is foregrounded again.
 */
export function openSingleWait(answering?: (id: string) => boolean): boolean {
  const id = singleWaitingId(useApp.getState().attention);
  if (!id || skipAutoId === id || answering?.(id)) return false;
  if (useApp.getState().route.name !== 'inbox') return false;
  go({ name: 'chat', id });
  return true;
}

/** How long after a launch or a return the fresh lists may still open a chat. Later than this the person is already reading the Inbox. */
const JUMP_WITHIN_MS = 3000;
/** When the app last came to the front, until the lists have been looked at once. */
let cameAt: number | null = null;
export function cameToFront(now: number = Date.now()): void { cameAt = now; }
/** Ticket 1899: an alert was pressed. It says where to go, so the launch or return it caused opens nothing by itself (the press may be told just before or just after it). */
let alertAt: number | null = null;
export function cameFromAlert(now: number = Date.now()): void { alertAt = now; }
/**
 * Ticket 1899: the lists on screen are true as of `at`. The first ones newer than the launch or return may open the one waiting chat; a
 * saved list never does (it may be a request already answered on the Mac), nor one this phone is `answering` just now. Once per launch or return.
 */
export function listsAreFresh(at: number, answering?: (id: string) => boolean, now: number = Date.now()): boolean {
  if (cameAt === null || at < cameAt) return false;
  const inTime = now - cameAt <= JUMP_WITHIN_MS && (alertAt === null || Math.abs(cameAt - alertAt) > JUMP_WITHIN_MS);
  cameAt = null;
  return inTime && useApp.getState().inboxQuery === '' && openSingleWait(answering);
}

/** Keep a row whose title matches the Inbox search. An empty query keeps every row. */
export function narrowInbox<T extends { session: { title?: string | null } }>(rows: readonly T[], q: string): T[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return [...rows];
  return rows.filter((r) => (r.session.title ?? '').toLowerCase().includes(needle));
}

/** Which update screen: a Mac older than this app is the Mac's update, even if the protocol verdict says otherwise. */
export function updateKind(verdict: string, hostVersion: string | null): 'macOld' | 'appOld' {
  if (verdict === 'mac-too-old') return 'macOld';
  if (hostVersion && compareVersions(hostVersion, APP_VERSION) < 0) return 'macOld';
  return 'appOld';
}
