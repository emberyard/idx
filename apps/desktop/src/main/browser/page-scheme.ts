import { randomBytes } from 'node:crypto';
import { basename, dirname, extname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HTTP_STATUS, LOCAL_PAGE } from '@idx/protocol/config-desktop';
import { fileUrlOfPath } from './url';

/**
 * IDX-1333 (security review 22 Nov, finding 3): a local HTML page in the Browser panel loads as `idx-page://<token>/<path>`, where the
 * token stands for the page's own folder. The scheme serves only files under that folder (symlinks resolved), GET and HEAD only,
 * no dot files, with nosniff and a CSP that keeps the page from sending anything to another origin. As file:// the same page could
 * fetch /etc/hosts, ~/.ssh or IDX's host.json and post them out (measured 22 Nov: all three reads and the post succeeded).
 * The person still sees the file:// address: the view maps the URL both ways.
 */
const PAGE_EXT: ReadonlySet<string> = new Set(LOCAL_PAGE.pageExtensions);
const TOKEN_RE = /^[a-f0-9]{32}$/;

export interface PageRoot {
  /** The folder as the person named it (used to show the file:// address back). */
  shown: string;
  /** The same folder with symlinks resolved; every served file must resolve inside it. */
  real: string;
  /** False when the folder is the home folder, the disk root or above home: then only its direct children are served. */
  deep: boolean;
}

export class PageRoots {
  private readonly byToken = new Map<string, PageRoot>();
  private readonly byShown = new Map<string, string>();
  constructor(private readonly newToken: () => string = () => randomBytes(16).toString('hex')) {}

  /** The token for `root` (one per folder, stable for this launch). */
  tokenFor(root: PageRoot): string {
    const had = this.byShown.get(root.shown);
    if (had) return had;
    const t = this.newToken();
    this.byToken.set(t, root);
    this.byShown.set(root.shown, t);
    return t;
  }
  get(token: string): PageRoot | undefined { return TOKEN_RE.test(token) ? this.byToken.get(token) : undefined; }
  tokenOfShown(shown: string): string | undefined { return this.byShown.get(shown); }
}

/** True for a folder too wide to serve as a tree: `/`, the home folder and anything above it. */
export function isWideFolder(real: string, home: string): boolean {
  if (real === sep || real === home) return true;
  const rel = relative(real, home);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

/** A `file://` address of a page that loads through the scheme (.html and the like); null for any other address. */
export function pageFilePath(fileUrl: string): string | null {
  let u: URL;
  try { u = new URL(fileUrl); } catch { return null; }
  if (u.protocol !== 'file:' || (u.host !== '' && u.host !== 'localhost')) return null;
  let p: string;
  try { p = fileURLToPath(u); } catch { return null; }
  return PAGE_EXT.has(extname(p).toLowerCase()) ? p : null;
}

const encodePath = (rel: string): string => rel.split(sep).map((s) => encodeURIComponent(s)).join('/');

/** `file:///a/b/report.html?x#y` → `idx-page://<token>/report.html?x#y`, registering `/a/b`. Null when the address is not a page. */
export function toPageUrl(fileUrl: string, roots: PageRoots, root: (folder: string) => PageRoot): string | null {
  const p = pageFilePath(fileUrl);
  if (p === null) return null;
  const u = new URL(fileUrl);
  const token = roots.tokenFor(root(dirname(p)));
  return `${LOCAL_PAGE.scheme}://${token}/${encodePath(basename(p))}${u.search}${u.hash}`;
}

/** `idx-page://<token>/x/y.html?q#h` → `file:///<folder>/x/y.html?q#h`; any other URL comes back unchanged. */
export function toShownUrl(url: string, roots: PageRoots): string {
  let u: URL;
  try { u = new URL(url); } catch { return url; }
  if (u.protocol !== `${LOCAL_PAGE.scheme}:`) return url;
  const root = roots.get(u.host);
  if (!root) return url;
  const segs = u.pathname.split('/').slice(1).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
  return `${fileUrlOfPath(join(root.shown, ...segs))}${u.search}${u.hash}`;
}

export interface PagePlan { status: number; headers: Record<string, string>; path?: string }

export interface PagePlanDeps {
  method: string;
  url: string;
  roots: PageRoots;
  realpath(p: string): Promise<string>;
  stat(p: string): Promise<{ isFile: boolean } | null>;
  /** IDX-1342: the first bytes of a file (to spot a private key under any name). Absent: names only. */
  head?(p: string): Promise<string>;
}

const BASE_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': LOCAL_PAGE.csp,
  'Cache-Control': 'no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
};
const deny = (status: number): PagePlan => ({ status, headers: { ...BASE_HEADERS } });

export function contentTypeOf(p: string): string {
  return LOCAL_PAGE.contentTypes[extname(p).toLowerCase()] ?? LOCAL_PAGE.fallbackContentType;
}

/** Strictly inside `root` (both realpath'd); when not `deep`, only a direct child. */
export function isServable(real: string, root: PageRoot): boolean {
  const rel = relative(root.real, real);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return false;
  const parts = rel.split(sep);
  if (parts.some((s) => s.startsWith('.'))) return false; // dot files and folders (.env, .git, .ssh) are never served
  return root.deep || parts.length === 1;
}

/**
 * IDX-1342: files a local page never gets, even inside its own folder: private keys, key stores, credential and cookie stores, and IDX's own
 * token, key and database. A page can still send what it reads out through a web image or script address (its CSP leaves those open so
 * reports keep their web fonts, images and chart scripts), so these are refused at the door.
 */
const SECRET_NAMES: ReadonlySet<string> = new Set([
  'credentials', 'known_hosts', 'authorized_keys', 'identity', 'host.json', 'secrets.key', 'idx.db', 'idx.db-wal', 'idx.db-shm',
  'cookies', 'cookies.sqlite', 'login data', 'logins.json', 'key3.db', 'key4.db', 'keychain.db',
]);
const SECRET_EXT: ReadonlySet<string> = new Set(['.pem', '.key', '.p12', '.pfx', '.jks', '.keystore', '.kdbx', '.keychain', '.keychain-db', '.ppk']);
const PRIVATE_KEY_NAME = /^id_(rsa|dsa|ecdsa|ed25519)(_sk)?$/i;
/** The start of a PEM or OpenSSH private key, whatever the file is called. */
const PRIVATE_KEY_HEAD = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/;

export function isSecretFileName(p: string): boolean {
  const name = basename(p).toLowerCase();
  return SECRET_NAMES.has(name) || SECRET_EXT.has(extname(name)) || PRIVATE_KEY_NAME.test(name);
}

/** What to answer for one request on the scheme. */
export async function planPageResponse(d: PagePlanDeps): Promise<PagePlan> {
  if (d.method !== 'GET' && d.method !== 'HEAD') return deny(HTTP_STATUS.methodNotAllowed);
  let u: URL;
  try { u = new URL(d.url); } catch { return deny(HTTP_STATUS.forbidden); }
  if (u.protocol !== `${LOCAL_PAGE.scheme}:`) return deny(HTTP_STATUS.forbidden);
  const root = d.roots.get(u.host);
  if (!root) return deny(HTTP_STATUS.notFound);
  const segs: string[] = [];
  for (const raw of u.pathname.split('/').slice(1)) {
    let s: string;
    try { s = decodeURIComponent(raw); } catch { return deny(HTTP_STATUS.forbidden); }
    if (s === '' || s.startsWith('.') || s.includes('/') || s.includes('\\') || s.includes('\0')) return deny(HTTP_STATUS.forbidden); // also . and ..
    segs.push(s);
  }
  if (segs.length === 0) return deny(HTTP_STATUS.notFound);
  let real: string;
  try { real = await d.realpath(join(root.real, ...segs)); } catch { return deny(HTTP_STATUS.notFound); }
  if (!isServable(real, root)) return deny(HTTP_STATUS.forbidden); // a symlink out of the folder, a dot file, or too deep
  const st = await d.stat(real);
  if (!st) return deny(HTTP_STATUS.notFound);
  if (!st.isFile) return deny(HTTP_STATUS.notFound); // no folder listing
  if (isSecretFileName(real) || isSecretFileName(join(root.real, ...segs))) return deny(HTTP_STATUS.notFound);
  if (d.head && !/^(image|font|video|audio)\/|^application\/(wasm|pdf)$/.test(contentTypeOf(real))) {
    let first = '';
    try { first = await d.head(real); } catch { /* unreadable: the stream below fails the same way */ }
    if (PRIVATE_KEY_HEAD.test(first)) return deny(HTTP_STATUS.notFound);
  }
  return { status: HTTP_STATUS.ok, headers: { ...BASE_HEADERS, 'Content-Type': contentTypeOf(real) }, path: real };
}
