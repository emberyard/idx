import { homedir } from 'node:os';
import { BROWSER_PREFS } from '@idx/protocol/config';

const PROJECT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const LOCAL_RE = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/.*)?$/i;
const IPV4_RE = /^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/.*)?$/;
const HOSTLIKE_RE = /^[^\s/]+\.[^\s/.]{2,}(:\d+)?(\/.*)?$/;
const SCHEME_RE = /^(https?|file|about):/i;

const BLOCKED_SCHEME_RE = /^(javascript|data|vbscript|blob|chrome|devtools|view-source):/;
// C0 controls, DEL and C1 controls.
const CONTROL_RE = /[\u0000-\u001F\u007F-\u009F]/g;

/**
 * What the URL parser would see: trimmed, with every control character (tab, CR, LF, NUL…) removed,
 * scheme lower-cased. So `java\tscript:` and ` JavaScript:` are recognised like `javascript:`.
 */
export function sanitizeAddressInput(input: string): string {
  const s = input.replace(CONTROL_RE, '').trim();
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(s);
  return m ? `${m[1]!.toLowerCase()}${s.slice(m[1]!.length)}` : s;
}

/** True when the input names a scheme we never load in a panel (refused, never turned into a search). */
export function hasBlockedScheme(input: string): boolean {
  return BLOCKED_SCHEME_RE.test(sanitizeAddressInput(input));
}

/** Page-initiated popups (window.open / target=_blank) may only open web pages. */
export function isPageOpenableUrl(raw: string): boolean {
  const p = protocolOf(sanitizeAddressInput(raw));
  return p === 'https:' || p === 'http:';
}

/** Page-initiated navigation: web pages anywhere; file: only from a file: page (never remote → local). */
export function isPageNavigationAllowed(fromUrl: string, toUrl: string): boolean {
  const to = protocolOf(toUrl);
  if (to === 'https:' || to === 'http:') return true;
  if (to === 'about:') return toUrl === 'about:blank';
  return to === 'file:' && protocolOf(fromUrl) === 'file:';
}

export function partitionFor(projectId: string): string {
  if (!PROJECT_ID_RE.test(projectId)) throw new Error(`invalid project id for browser partition: ${JSON.stringify(projectId)}`);
  return `persist:project-${projectId}`;
}

/** Ticket 524: `/abs/x`, `~`, `~/x` (but not `//host`) name a file on this Mac. */
const PATH_RE = /^(~(\/|$)|\/(?!\/))/;
const ANY_SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;
const OPAQUE_SCHEME_RE = /^(mailto|tel|sms|facetime):/i;

const safeDecode = (seg: string): string => { try { return decodeURIComponent(seg); } catch { return seg; } };
/** One path segment, encoded once (an already-encoded `%20` stays `%20`, a space or `#` or `?` becomes `%20`, `%23`, `%3F`). */
const encodeSegment = (seg: string): string => encodeURIComponent(safeDecode(seg));

/** An absolute path as a `file:///` URL (spaces, `#`, `?` and non-ASCII encoded). */
export function fileUrlOfPath(abs: string): string {
  return `file://${abs.split('/').map(encodeSegment).join('/')}`;
}

/** `file:/x`, `file://x` (a mangled path), `file:///x`, `file://localhost/x` all become `file:///x`; a query and fragment are kept. */
function normalizeFileUrl(s: string): string {
  const rest = s.slice('file:'.length);
  const cut = rest.search(/[?#]/);
  const pathPart = cut === -1 ? rest : rest.slice(0, cut);
  const tail = cut === -1 ? '' : rest.slice(cut);
  const noLeading = pathPart.replace(/^\/+/, '');
  const noHost = noLeading.replace(/^localhost(?=\/|$)/i, '');
  const abs = `/${noHost.replace(/^\/+/, '')}`;
  return `${fileUrlOfPath(abs)}${tail}`;
}

/** `{query}` in the template is replaced by the encoded text; a template without it is a prefix (the text is appended). */
export function searchUrlFor(template: string, query: string): string {
  const q = encodeURIComponent(query);
  return template.includes('{query}') ? template.replaceAll('{query}', q) : `${template}${q}`;
}

export function normalizeAddress(input: string, searchUrl: string, home: string = homedir()): string {
  const s = sanitizeAddressInput(input);
  if (s === '') return 'about:blank';
  if (/^file:/i.test(s)) return normalizeFileUrl(s);
  if (PATH_RE.test(s)) return fileUrlOfPath(s.startsWith('~') ? `${home}${s.slice(1)}` : s);
  if (SCHEME_RE.test(s)) return s;
  if (ANY_SCHEME_RE.test(s) || OPAQUE_SCHEME_RE.test(s)) return s; // never a host, never a search: the panel says it cannot open it
  if (LOCAL_RE.test(s) || IPV4_RE.test(s)) return `http://${s}`; // a machine on this network: no certificate, like Chrome
  if (!/\s/.test(s) && HOSTLIKE_RE.test(s)) return `https://${s}`;
  return searchUrlFor(searchUrl, s.slice(0, BROWSER_PREFS.maxChars));
}

function protocolOf(raw: string): string | null {
  try {
    return new URL(raw).protocol;
  } catch {
    return null;
  }
}

export function isSafeExternalUrl(raw: string): boolean {
  const p = protocolOf(raw);
  return p === 'https:' || p === 'http:' || p === 'mailto:';
}

export function isNavigableInPanel(raw: string): boolean {
  const p = protocolOf(raw);
  return p === 'https:' || p === 'http:' || p === 'file:' || p === 'about:';
}
