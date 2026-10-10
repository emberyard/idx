const PROJECT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const LOCAL_RE = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/.*)?$/i;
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

export function normalizeAddress(input: string, searchUrl: string): string {
  const s = sanitizeAddressInput(input);
  if (s === '') return 'about:blank';
  if (SCHEME_RE.test(s)) return s;
  if (LOCAL_RE.test(s)) return `http://${s}`;
  if (!/\s/.test(s) && HOSTLIKE_RE.test(s)) return `https://${s}`;
  return `${searchUrl}${encodeURIComponent(s)}`;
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
