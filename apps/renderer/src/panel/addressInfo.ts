import { BROWSER_LOAD, type BrowserLoadErrorKind } from '#config';

/** Ticket 524: what the small tag beside the address says. `null` = nothing to say (start page, about:). */
export type AddressTag = 'file' | 'secure' | 'insecure' | 'local';

const LOCAL_HOST_RE = /^(localhost|127(\.\d{1,3}){3}|\[::1\]|[^.]+\.localhost)$/i;

function parse(url: string): URL | null {
  try { return new URL(url); } catch { return null; }
}

/** file: = file, localhost / 127.x / ::1 (any scheme) = local, https = secure, other http = not secure. A certificate failure is never "secure". */
export function addressTag(url: string, failure: BrowserLoadErrorKind | null = null): AddressTag | null {
  const u = parse(url);
  if (!u) return null;
  if (u.protocol === 'file:') return 'file';
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (LOCAL_HOST_RE.test(u.hostname)) return 'local';
  if (u.protocol === 'https:' && failure !== 'cert') return 'secure';
  return 'insecure';
}

/** The absolute path a `file:` URL names (decoded), or null for anything else. */
export function pathOfFileUrl(url: string): string | null {
  const u = parse(url);
  if (!u || u.protocol !== 'file:') return null;
  try { return decodeURIComponent(u.pathname); } catch { return u.pathname; }
}

/** Only web pages go to the default browser. */
export const isWebUrl = (url: string): boolean => /^https?:\/\//i.test(url);

/** What a failure sentence names: the file's name, else host (and port), else the address as typed. */
export function subjectOf(url: string, kind: BrowserLoadErrorKind): string {
  if (kind === 'notFound') {
    const p = pathOfFileUrl(url);
    const name = p?.split('/').filter(Boolean).at(-1);
    return `“${name ?? url}”`;
  }
  const u = parse(url);
  if (kind === 'unsupported' && u) return `“${u.protocol}”`; // the kind of address, not its host
  if (u && u.host) return u.host;
  return url.length > BROWSER_LOAD.subjectMaxChars ? `${url.slice(0, BROWSER_LOAD.subjectMaxChars - 1)}…` : url;
}
