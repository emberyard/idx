const PROJECT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const LOCAL_RE = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/.*)?$/i;
const HOSTLIKE_RE = /^[^\s/]+\.[^\s/.]{2,}(:\d+)?(\/.*)?$/;
const SCHEME_RE = /^(https?|file|about):/i;

const BLOCKED_SCHEME_RE = /^\s*(javascript|data|vbscript|blob|chrome|devtools|view-source):/i;

/** True when the user typed an explicit scheme we never load in a panel (would otherwise become a search). */
export function hasBlockedScheme(input: string): boolean {
  return BLOCKED_SCHEME_RE.test(input);
}

export function partitionFor(projectId: string): string {
  if (!PROJECT_ID_RE.test(projectId)) throw new Error(`invalid project id for browser partition: ${JSON.stringify(projectId)}`);
  return `persist:project-${projectId}`;
}

export function normalizeAddress(input: string, searchUrl: string): string {
  const s = input.trim();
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
