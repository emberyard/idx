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
 *
 * IDX-1357: the URL path is the file's ABSOLUTE path (`idx-page://<token>/Users/sam/reports/report.html`), as under file://, so a relative
 * address that climbs out of the folder (`../other/x.html`) and a root-relative one keep naming the right file. The token alone decides what
 * is served in place: only files inside its folder. A frame, image, video or stylesheet the page names in ANOTHER folder is redirected to
 * that folder's own token (gateRequest, then a redirect from planPageResponse), so each folder stays its own origin and the page cannot read what it embeds.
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

/** `/a/b c/x.html` → `/a/b%20c/x.html` (each segment encoded; the path stays absolute). */
const encodeAbs = (abs: string): string => abs.split(sep).map((s) => encodeURIComponent(s)).join('/');

/** `file:///a/b/report.html?x#y` → `idx-page://<token>/a/b/report.html?x#y`, registering `/a/b`. Null when the address is not a page. */
export function toPageUrl(fileUrl: string, roots: PageRoots, root: (folder: string) => PageRoot): string | null {
  const p = pageFilePath(fileUrl);
  if (p === null) return null;
  const u = new URL(fileUrl);
  const token = roots.tokenFor(root(dirname(p)));
  return `${LOCAL_PAGE.scheme}://${token}${encodeAbs(p)}${u.search}${u.hash}`;
}

/**
 * The absolute file path an idx-page:// URL names, or null: a segment that is empty, a dot name (also . and ..), or holds a slash, a
 * backslash or a NUL is never a path (Chromium has already folded ../ away, so one left over is an attack).
 */
export function pagePathOf(u: URL): string | null {
  const segs: string[] = [];
  for (const raw of u.pathname.split('/').slice(1)) {
    let s: string;
    try { s = decodeURIComponent(raw); } catch { return null; }
    if (s === '' || s.startsWith('.') || s.includes('/') || s.includes('\\') || s.includes('\0')) return null;
    segs.push(s);
  }
  return segs.length === 0 ? null : join(sep, ...segs);
}

const isRouter = (host: string): boolean => host === LOCAL_PAGE.routerHost;

/** `idx-page://<token or file>/a/b/x.html?q#h` → `file:///a/b/x.html?q#h`; any other URL comes back unchanged. */
export function toShownUrl(url: string, roots: PageRoots): string {
  let u: URL;
  try { u = new URL(url); } catch { return url; }
  if (u.protocol !== `${LOCAL_PAGE.scheme}:`) return url;
  if (!isRouter(u.host) && !roots.get(u.host)) return url;
  const p = pagePathOf(u);
  return p === null ? url : `${fileUrlOfPath(p)}${u.search}${u.hash}`;
}

/**
 * IDX-1357: Chromium refuses any file:// address from a page that is not itself file:// ("Not allowed to load local resource"), in the
 * renderer, before the request exists: no webRequest, will-frame-navigate or protocol handler ever sees it. So the text a page is served
 * gets its `file:///x` (and `file://localhost/x`) addresses rewritten to `idx-page://file/x`, which gateRequest and planPageResponse then route or refuse.
 * The rewrite grants nothing by itself: a page could write those addresses on its own, and every rule below still applies to them.
 */
const FILE_URL_RE = /file:\/\/(?:localhost)?(?=\/)/gi;
export function rewriteFileUrls(text: string): string {
  return text.replace(FILE_URL_RE, `${LOCAL_PAGE.scheme}://${LOCAL_PAGE.routerHost}`);
}
export const isRewritable = (contentType: string): boolean => (LOCAL_PAGE.rewriteTypes as readonly string[]).includes(contentType.split(';')[0]!.trim());

export interface PagePlan { status: number; headers: Record<string, string>; path?: string; /** IDX-1357: the body's file:// addresses get rewritten. */ rewrite?: boolean }

export interface PagePlanDeps {
  method: string;
  url: string;
  roots: PageRoots;
  realpath(p: string): Promise<string>;
  stat(p: string): Promise<{ isFile: boolean } | null>;
  /** IDX-1357: the request's Origin header (sent by CORS requests: fetch, module scripts, crossorigin images and fonts). */
  origin?: string | null | undefined;
  /** IDX-1357: the folder record for a folder another page names (redirects to that folder's own token). Absent: no redirects. */
  rootOf?(folder: string): PageRoot;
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

/** IDX-1357: what a file may be embedded as from another folder (an .svg is a page and an image); empty for every other type (scripts, data, text, fonts, …). */
export function embedKindsOf(p: string): ReadonlyArray<'page' | 'image' | 'media' | 'css'> {
  const t = contentTypeOf(p);
  const kinds: Array<'page' | 'image' | 'media' | 'css'> = [];
  if (PAGE_EXT.has(extname(p).toLowerCase())) kinds.push('page');
  if (t.startsWith('image/')) kinds.push('image');
  if (t.startsWith('video/') || t.startsWith('audio/')) kinds.push('media');
  if (t.startsWith('text/css')) kinds.push('css');
  return kinds;
}
/** Images, video, audio and stylesheets may be shown by a page of another folder (a frame is a navigation: CORP never applies to it). */
const corpOf = (type: string): string => (/^(image|video|audio)\/|^text\/css/.test(type) ? 'cross-origin' : 'same-origin');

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
  const router = isRouter(u.host);
  const root = router ? undefined : d.roots.get(u.host);
  if (!router && !root) return deny(HTTP_STATUS.notFound);
  // IDX-1357: Chromium does not hold a custom scheme's responses to CORS (measured 23 Nov: a crossorigin image from another folder's
  // origin loaded and its pixels read back, Access-Control-Allow-Origin or not). So a CORS request (fetch, module script, crossorigin
  // image or font) from any other origin is refused here: it carries Origin, 'null' after a cross-origin redirect. Frames, plain images,
  // video and stylesheets carry none and still load.
  if (d.origin != null && d.origin !== `${LOCAL_PAGE.scheme}://${u.host}`) return deny(HTTP_STATUS.forbidden);
  if (u.pathname === '/' || u.pathname === '') return deny(HTTP_STATUS.notFound);
  const asked = pagePathOf(u);
  if (asked === null) return deny(HTTP_STATUS.forbidden);
  if (root) {
    let real: string;
    try { real = await d.realpath(asked); } catch { return deny(HTTP_STATUS.notFound); }
    if (isServable(real, root)) return serveInPlace(d, real, asked);
  }
  return redirectToOwnFolder(d, u, asked); // another folder, a symlink out of the folder, a dot file, or too deep
}

async function serveInPlace(d: PagePlanDeps, real: string, asked: string): Promise<PagePlan> {
  const st = await d.stat(real);
  if (!st) return deny(HTTP_STATUS.notFound);
  if (!st.isFile) return deny(HTTP_STATUS.notFound); // no folder listing
  if (isSecretFileName(real) || isSecretFileName(asked)) return deny(HTTP_STATUS.notFound);
  const type = contentTypeOf(real);
  if (d.head && !/^(image|font|video|audio)\/|^application\/(wasm|pdf)$/.test(type)) {
    let first = '';
    try { first = await d.head(real); } catch { /* unreadable: the stream below fails the same way */ }
    if (PRIVATE_KEY_HEAD.test(first)) return deny(HTTP_STATUS.notFound);
  }
  return {
    status: HTTP_STATUS.ok,
    headers: { ...BASE_HEADERS, 'Content-Type': type, 'Cross-Origin-Resource-Policy': corpOf(type) },
    path: real,
    ...(isRewritable(type) ? { rewrite: true } : {}),
  };
}

/**
 * IDX-1357: a file the token does not serve in place (or one named on the router host) goes, by a real redirect, to the token of ITS
 * own folder, when its type may be embedded at all and that folder would serve it; anything else is refused. A real redirect (not a
 * webRequest one) because Chromium then sends Origin: null on a CORS request that followed it, so the target refuses that too.
 */
async function redirectToOwnFolder(d: PagePlanDeps, u: URL, asked: string): Promise<PagePlan> {
  if (!d.rootOf || embedKindsOf(asked).length === 0) return deny(HTTP_STATUS.forbidden);
  const token = d.roots.tokenFor(d.rootOf(dirname(asked)));
  if (token === u.host) return deny(HTTP_STATUS.forbidden); // its own folder will not serve it (symlink out, dot file, too deep)
  const target = `${LOCAL_PAGE.scheme}://${token}${encodeAbs(asked)}${u.search}${u.hash}`;
  const check = await planPageResponse({ ...d, origin: null, method: 'HEAD', url: target });
  if (check.status !== HTTP_STATUS.ok) return deny(check.status === HTTP_STATUS.notFound ? HTTP_STATUS.notFound : HTTP_STATUS.forbidden);
  return { status: HTTP_STATUS.temporaryRedirect, headers: { ...BASE_HEADERS, Location: target } };
}

export interface GateDeps extends Omit<PagePlanDeps, 'method' | 'origin' | 'rootOf'> {
  /** webRequest's resourceType: mainFrame, subFrame, image, media, stylesheet, script, xhr, font, … */
  resourceType: string;
  /** webRequest's initiatorOrigin: absent for loads IDX itself starts. */
  initiator: string | undefined;
  /** For an opaque initiator ('null', a sandboxed frame): the nearest real origin above the requesting frame. */
  nearestOrigin?: string | null | undefined;
}

/** Only IDX itself and local pages may ask the scheme for anything; a web page (http, https, data, …) never may. */
export function isLocalInitiator(initiator: string | undefined, nearestOrigin?: string | null): boolean {
  const local = (o: string | null | undefined): boolean => typeof o === 'string' && o.startsWith(`${LOCAL_PAGE.scheme}://`);
  if (initiator === undefined) return true;
  if (initiator === 'null') return local(nearestOrigin);
  return local(initiator);
}

/**
 * IDX-1357, every idx-page:// request before it is served (session webRequest: the only place that knows the request kind and initiator):
 *  - a request a web page started is cancelled (a web page never frames or loads a local page, image or file);
 *  - a file the token serves in place passes;
 *  - a file in another folder (a climbing relative address, a rewritten file:// one, a deeper file next to a wide folder) passes only when
 *    the request kind may embed its type (crossFolder: a page as a frame, an image as an image, …); planPageResponse then redirects it.
 */
export async function gateRequest(d: GateDeps): Promise<{ cancel: true } | Record<string, never>> {
  let u: URL;
  try { u = new URL(d.url); } catch { return {}; }
  if (u.protocol !== `${LOCAL_PAGE.scheme}:`) return {};
  if (!isLocalInitiator(d.initiator, d.nearestOrigin)) return { cancel: true };
  const root = isRouter(u.host) ? undefined : d.roots.get(u.host);
  if (!isRouter(u.host) && !root) return {}; // unknown token: planPageResponse answers 404
  const asked = pagePathOf(u);
  if (asked === null) return {}; // planPageResponse refuses it
  if (root) {
    let real: string | null = null;
    try { real = await d.realpath(asked); } catch { /* missing: planPageResponse answers 404 */ }
    if (real === null || isServable(real, root)) return {};
  }
  const want = LOCAL_PAGE.crossFolder[d.resourceType];
  return want && embedKindsOf(asked).includes(want) ? {} : { cancel: true };
}
