import { OPEN_LINKS, type OpenLinkMode, type OpenLinkWay } from '#config';

/*
 * ticket 294: where a web link opens. Pure helpers (no React, no host): the route is decided here, carried out in openLink.ts.
 */

/** The URL when it is a web address (http or https), else null. Nothing else ever leaves through `openExternal` from here. */
export function webUrl(raw: string): URL | null {
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u : null;
  } catch {
    return null;
  }
}

/** The site a per-site choice is stored under: the lower-case host without `www.`. */
export function siteOf(raw: string): string | null {
  const u = webUrl(raw);
  return u ? u.hostname.toLowerCase().replace(/^www\./, '') : null;
}

/**
 * What may be shown in a toast, the chooser or a log: scheme, host and a shortened path. Never the query string, the
 * fragment or credentials (they carry OAuth state, codes and tokens).
 */
export function redactUrl(raw: string): string {
  const u = webUrl(raw);
  if (!u) return '';
  const path = u.pathname === '/' ? '' : u.pathname;
  const shown = path.length > OPEN_LINKS.redactedPathMax ? `${path.slice(0, OPEN_LINKS.redactedPathMax)}…` : path;
  return `${u.protocol}//${u.host}${shown}${u.search || u.hash ? '?…' : ''}`;
}

const LOCAL_ADDRESSES = OPEN_LINKS.localAddressPatterns.map((p) => new RegExp(p));

/** localhost, loopback, a private network address or a `.local` name: the user's own machine or network. */
export function isLocalHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '::1' || h === '::' || h === '0.0.0.0') return true;
  if (OPEN_LINKS.localHostSuffixes.some((s) => h.endsWith(`.${s}`))) return true;
  return LOCAL_ADDRESSES.some((re) => re.test(h));
}

const PATTERNS = OPEN_LINKS.signInPathPatterns.map((p) => new RegExp(p));
const hostIs = (host: string, base: string): boolean => host === base || host.endsWith(`.${base}`);

/** Sign-in URLs a sign-in terminal printed this session (the app's own account sign-in), by exact URL without the fragment. */
const printed = new Set<string>();
const keyOf = (raw: string): string => raw.trim().replace(/#.*$/, '');
export function rememberSignInUrl(raw: string): void { if (webUrl(raw)) printed.add(keyOf(raw)); }
export function forgetSignInUrls(): void { printed.clear(); }

/** True when the URL is a sign-in or OAuth page: a known login host or path, an authorization request, or a printed sign-in link. */
export function isSignInUrl(raw: string): boolean {
  const u = webUrl(raw);
  if (!u) return false;
  if (printed.has(keyOf(raw))) return true;
  const host = u.hostname.toLowerCase();
  if (isLocalHost(host)) return false;
  const path = u.pathname.toLowerCase();
  if (OPEN_LINKS.signInHostSuffixes.some((s) => hostIs(host, s))) return true;
  if (OPEN_LINKS.signInHostPaths.some((r) => hostIs(host, r.host) && r.paths.some((p) => path === p || path.startsWith(`${p}/`)))) return true;
  if (PATTERNS.some((re) => re.test(path))) return true;
  const q = u.searchParams;
  return OPEN_LINKS.signInQueryAll.every((k) => q.has(k)) || OPEN_LINKS.signInQueryAny.some((k) => q.has(k));
}

export type LinkRouteReason = 'explicit' | 'site' | 'sign-in' | 'setting';
export type LinkRoute = { to: OpenLinkWay | 'ask'; reason: LinkRouteReason };

export interface RouteInput {
  url: string;
  /** The setting: Settings > General > Open links in. */
  mode: OpenLinkMode;
  /** The user's per-site choices, by `siteOf`. */
  sites: Readonly<Record<string, OpenLinkWay>>;
  /** An explicit choice made on this very action (menu item, button, chooser). Beats everything. */
  explicit?: OpenLinkWay | undefined;
}

/** Explicit choice > per-site memory > sign-in rule > the setting. */
export function resolveRoute({ url, mode, sites, explicit }: RouteInput): LinkRoute {
  if (explicit) return { to: explicit, reason: 'explicit' };
  const site = siteOf(url);
  const remembered = site ? sites[site] : undefined;
  if (remembered) return { to: remembered, reason: 'site' };
  if (isSignInUrl(url)) return { to: 'browser', reason: 'sign-in' };
  return { to: mode, reason: 'setting' };
}

/**
 * "The other way": the opposite of where the link would normally go. Under "Ask each time" the normal way is the
 * chooser, so the other way is the user's own browser (the old ⌘-click).
 */
export function otherWay(route: LinkRoute): OpenLinkWay {
  return route.to === 'panel' ? 'browser' : route.to === 'browser' ? 'panel' : 'browser';
}

/** A page that looks like a sign-in page, for the Browser panel's one-time warning (never for local pages). */
export const looksLikeSignIn = (raw: string): boolean => isSignInUrl(raw);
