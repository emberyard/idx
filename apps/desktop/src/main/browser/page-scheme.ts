import { randomBytes } from 'node:crypto';
import { basename, dirname, extname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HTTP_STATUS, LOCAL_PAGE } from '@idx/protocol/config-desktop';
import { fileUrlOfPath } from './url';
import { mapCss, mapMarkup } from '../../shared/page-addresses';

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

/** Lexically inside the folder as named (a wide folder: a direct child only). Dot names never reach here (pagePathOf refuses them). */
export function isPathInRoot(p: string, root: PageRoot): boolean {
  const rel = relative(root.shown, p);
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return false;
  return root.deep || !rel.includes(sep);
}

/**
 * `idx-page://<token>/a/b/x.html?q#h` → `file:///a/b/x.html?q#h`; any other URL comes back unchanged.
 * IDX-1359 (review finding 5): only a path inside the token's own folder is shown as a file. A page can `history.pushState` any path on its
 * own origin; outside its folder that would make the tab show (and the agent and Reports pick it by) a file it is not. Such a URL, and
 * the router host (never a page's own address), keep their real idx-page:// address.
 */
export function toShownUrl(url: string, roots: PageRoots): string {
  let u: URL;
  try { u = new URL(url); } catch { return url; }
  if (u.protocol !== `${LOCAL_PAGE.scheme}:`) return url;
  const root = isRouter(u.host) ? undefined : roots.get(u.host);
  if (!root) return url;
  const p = pagePathOf(u);
  return p === null || !isPathInRoot(p, root) ? url : `${fileUrlOfPath(p)}${u.search}${u.hash}`;
}

/**
 * IDX-1357: Chromium refuses any file:// address from a page that is not itself file:// ("Not allowed to load local resource"), in the
 * renderer, before the request exists: no webRequest, will-frame-navigate or protocol handler ever sees it. So served markup and css get
 * their file:// ADDRESSES mapped to `idx-page://file/x`, which gateRequest and planPageResponse then route or refuse.
 * IDX-1359 (review finding 4): addresses only (shared/page-addresses): attributes that carry them and css url()/@import. Visible text,
 * script text and JSON are served as written. The mapping grants nothing: a page could write those addresses itself.
 */
export function rewriteFileUrls(text: string, contentType = 'text/html'): string {
  return contentType.split(';')[0]!.trim() === 'text/css' ? mapCss(text) : mapMarkup(text);
}
export const isRewritable = (contentType: string): boolean => (LOCAL_PAGE.rewriteTypes as readonly string[]).includes(contentType.split(';')[0]!.trim());
/** The router address of a file (`idx-page://file/<abs path>`), the form a mapped file:// address takes. */
export const routerUrlOf = (abs: string): string => `${LOCAL_PAGE.scheme}://${LOCAL_PAGE.routerHost}${encodeAbs(abs)}`;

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
  // IDX-1359 (review finding 8): every type, images too (a key saved as k.png was served): 512 bytes is cheap.
  if (d.head) {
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

export interface GateDeps extends Omit<PagePlanDeps, 'method' | 'origin'> {
  /** webRequest's resourceType: mainFrame, subFrame, image, media, stylesheet, script, xhr, font, … */
  resourceType: string;
  /** webRequest's initiatorOrigin: absent for loads IDX itself starts. */
  initiator: string | undefined;
  /** For an opaque initiator ('null', a sandboxed frame): the origin of the requesting frame's document or the nearest real one above it. */
  nearestOrigin?: string | null | undefined;
  /** IDX-1359: where another folder's files may be embedded from (rule 3). Absent: nothing crosses folders. */
  allow?: AllowContext | undefined;
  /** IDX-1359: told of every request the gate lets the handler serve (the handler serves nothing else). */
  approve?(url: string): void;
  /** IDX-1360 (the rule): told of every frame or main-frame page load it lets through that a page of another folder caused. */
  crossFolderPage?(url: string): void;
}

/**
 * IDX-1360 (reviews 2 and 3 of #1316): THE RULE. Whenever a local page causes a page of ANOTHER folder to load, in any frame (top, frame,
 * nested, named target, sandboxed, srcdoc child) and by any means (click or not, link, script, form, redirect), that page loads with no
 * input the first page chose: no query, no hash, an empty window.name, and no opener beyond what an embedded frame has. The same top-level
 * tree is no exception (one clickjacked click would otherwise run a payload in a sibling folder). Only loads the owner starts from the app
 * (address bar, chat link, Reports list) keep their query and hash. A page's own folder tree is unchanged.
 * Where it is enforced: the main frame here and in the view (a real click is also required, below); frames in the view's
 * will-frame-navigate (a cross-folder frame load carrying a query or hash is refused: the hook cannot rewrite it) and in the gate (which
 * notes every cross-folder page load for the pane preload, which drops what is left and clears window.name before the page's own script).
 *
 * The main frame: Electron reports no user gesture on will-navigate (44.7: url, isSameDocument, isMainFrame, frame, initiator), so the
 * pane's isolated-world preload reports each real (isTrusted) click on a link, and the view passes `clicked` here.
 *  - same: the target is in the page's own folder tree (it could read it anyway): unchanged.
 *  - refuse: another folder, and not a real click on a link to exactly that address; or not a page; or a system path.
 *  - load: another folder by a real click. The view loads it itself, without query or hash.
 */
export type PageNavigation = { kind: 'same' } | { kind: 'refuse' } | { kind: 'load'; fileUrl: string; path: string };

/** The file path a local address names (`idx-page://<any host>/<path>` or `file:///<path>`), with its query and hash; null for any other address. */
export function localTargetOf(url: string): { path: string; search: string; hash: string } | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol === `${LOCAL_PAGE.scheme}:`) {
    const p = pagePathOf(u);
    return p === null ? null : { path: p, search: u.search, hash: u.hash };
  }
  if (u.protocol === 'file:' && (u.host === '' || u.host === 'localhost')) {
    try { return { path: fileURLToPath(u), search: u.search, hash: u.hash }; } catch { return null; }
  }
  return null;
}

/**
 * IDX-1360: does a load of `toUrl` caused by the document at `fromUrl` cross into another folder? null when the rule does not apply
 * (the document is not a local page, or the target is not a local address). The router host and an unknown token own no folder.
 */
export function crossesFolder(fromUrl: string, toUrl: string, roots: PageRoots): boolean | null {
  let from: URL;
  try { from = new URL(fromUrl); } catch { return null; }
  if (from.protocol !== `${LOCAL_PAGE.scheme}:`) return null;
  const to = localTargetOf(toUrl);
  if (to === null) return null;
  const root = isRouter(from.host) ? undefined : roots.get(from.host);
  return !(root && isPathInRoot(to.path, root));
}

export function planPageNavigation(fromUrl: string, toUrl: string, clicked: boolean, roots: PageRoots, homes: readonly string[]): PageNavigation | null {
  const cross = crossesFolder(fromUrl, toUrl, roots);
  if (cross === null) return null; // not a local page, or not a local target: the view's other rules
  if (!cross) return { kind: 'same' };
  const to = localTargetOf(toUrl)!;
  if (!clicked || !PAGE_EXT.has(extname(to.path).toLowerCase()) || isSystemPath(to.path, homes)) return { kind: 'refuse' };
  return { kind: 'load', path: to.path, fileUrl: fileUrlOfPath(to.path) };
}

/**
 * IDX-1360 (the rule; L3-3): page loads a local page caused in another folder, per pane (webContents id), keyed by the URL without its
 * hash. The pane preload asks once, at the start of every local document: a marked one has its query and hash dropped from the address
 * and window.name cleared before the page's own script runs. Each mark is used once and expires.
 */
export class CrossFolderMarks {
  private readonly byKey = new Map<string, number[]>();
  constructor(private readonly ttlMs: number = LOCAL_PAGE.markTtlMs, private readonly now: () => number = Date.now) {}
  private static key(wc: number, url: string): string { const i = url.indexOf('#'); return `${wc} ${i === -1 ? url : url.slice(0, i)}`; }
  mark(wc: number, url: string): void {
    const k = CrossFolderMarks.key(wc, url);
    const t = this.now();
    this.byKey.set(k, [...(this.byKey.get(k) ?? []).filter((x) => t - x < this.ttlMs), t]);
    if (this.byKey.size > 4096) for (const [key, v] of this.byKey) if (v.every((x) => t - x >= this.ttlMs)) this.byKey.delete(key);
  }
  take(wc: number, url: string): boolean {
    const k = CrossFolderMarks.key(wc, url);
    const t = this.now();
    const live = (this.byKey.get(k) ?? []).filter((x) => t - x < this.ttlMs);
    const ok = live.length > 0;
    if (ok) live.shift();
    if (live.length === 0) this.byKey.delete(k); else this.byKey.set(k, live);
    return ok;
  }
}

/** Only IDX itself and local pages may ask the scheme for anything; a web page (http, https, data, …) never may. */
export function isLocalInitiator(initiator: string | undefined, nearestOrigin?: string | null): boolean {
  const local = (o: string | null | undefined): boolean => typeof o === 'string' && o.startsWith(`${LOCAL_PAGE.scheme}://`);
  if (initiator === undefined) return true;
  if (initiator === 'null') return local(nearestOrigin);
  return local(initiator);
}

/**
 * IDX-1359 (review finding 1): the folder's OWN sender: a page of that folder (its origin, or an opaque frame of its own document) or IDX
 * itself (no initiator: a load the app starts, reload, back and forward). Only it gets the folder's files in place. Any other sender, even
 * one that learned the token (a token leaks through postMessage's e.origin), goes through the cross-folder rules, exactly as through
 * the router host: so a token is never enough on its own. A classic <script> sends no Origin header, so the handler cannot tell; this can.
 */
export function isOwnSender(host: string, initiator: string | undefined, nearestOrigin?: string | null, resourceType?: string): boolean {
  if (initiator === undefined) return true;
  const self = `${LOCAL_PAGE.scheme}://${host}`;
  // IDX-1360 (L2-4): for a navigation, the frame Electron names may be the frame being navigated, not the one that asked; an opaque
  // (sandboxed) sender is then taken at that frame's word. So an opaque sender counts as the folder's own only for subresources.
  // IDX-1360 (L3-5): nor for reads (fetch, XHR). The sandbox itself holds (the document's origin is opaque), but Chromium does not hold
  // this scheme to CORS, so a sandboxed document's fetch of its own folder was served as the folder's own: an owner page that sandboxes
  // content it does not trust would have let that content read the folder.
  if (initiator === 'null') return !NAVIGATION_KINDS.has(resourceType ?? '') && !READ_KINDS.has(resourceType ?? '') && nearestOrigin === self;
  return initiator === self;
}
const NAVIGATION_KINDS: ReadonlySet<string> = new Set(['mainFrame', 'subFrame']);
const READ_KINDS: ReadonlySet<string> = new Set(['xhr', 'webSocket', 'other']);

/** The token an `idx-page://<token>` origin names, or null. */
const tokenOfOrigin = (o: string | null | undefined): string | null => {
  const pre = `${LOCAL_PAGE.scheme}://`;
  if (typeof o !== 'string' || !o.startsWith(pre)) return null;
  const t = o.slice(pre.length);
  return TOKEN_RE.test(t) ? t : null;
};

/**
 * IDX-1359 (review findings 3 and 7): where a local page may embed another folder's frames, images, media and stylesheets from.
 * `home` as named and realpath'd; project and opened folders as named and realpath'd.
 */
export interface AllowContext {
  homes: readonly string[];
  /** Folder trees of the projects open in the app. */
  projects(): readonly string[];
  /** Folders the owner opened a page from in this app session. */
  opened(): readonly string[];
}

/** `p` is `root` or inside it. */
const within = (p: string, root: string): boolean => {
  const rel = relative(root, p);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};

/** System and app-data locations: never embedded from another folder (temp folders, where tests run, excepted). */
export function isSystemPath(p: string, homes: readonly string[]): boolean {
  if (LOCAL_PAGE.systemPrefixes.some((s) => within(p, s)) && !LOCAL_PAGE.systemExceptions.some((s) => within(p, s))) return true;
  for (const home of homes) {
    if (within(p, join(home, LOCAL_PAGE.homeSystemFolder)) && !within(p, join(home, LOCAL_PAGE.homeSystemException))) return true;
    const parent = dirname(home);
    if (parent !== home && parent !== sep && within(p, parent) && !within(p, home)) return true; // another user's home (a sibling of this one)
  }
  return false;
}

/**
 * The top-level tree a folder belongs to under home: `~/<first>` (both under ~/Desktop, both under one repo), and under ~/Library/Caches
 * one level deeper (`~/Library/Caches/<app>`). Null outside home, for home itself and for ~/Library/Caches itself.
 */
export function topTreeOf(folder: string, homes: readonly string[]): string | null {
  for (const home of homes) {
    const rel = relative(home, folder);
    if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) continue;
    const parts = rel.split(sep);
    const caches = LOCAL_PAGE.homeSystemException.split('/');
    if (parts[0] === caches[0] && parts[1] === caches[1]) return parts.length >= 3 ? join(home, ...parts.slice(0, 3)) : null;
    return join(home, parts[0]!);
  }
  return null;
}

/** Inside a granted folder: a wide one (home, the disk root or above home) grants only its direct children. */
const inGranted = (p: string, folder: string, homes: readonly string[]): boolean =>
  homes.some((h) => isWideFolder(folder, h)) ? dirname(p) === folder : within(p, folder) && p !== folder;

/**
 * IDX-1359, rule 3: another folder's file `paths` (as asked and realpath'd; every one must pass) may be embedded by a page whose folder
 * is one of `embedder` (as named and realpath'd) only when it is not a system path and lies inside (a) a project open in the app, (b) a
 * folder the owner opened a page from, or (c) the same top-level tree under home as the embedding page.
 */
export function isEmbedAllowed(paths: readonly string[], embedder: readonly string[], ctx: AllowContext): boolean {
  const trees = new Set(embedder.map((f) => topTreeOf(f, ctx.homes)).filter((t): t is string => t !== null));
  const projects = ctx.projects();
  const opened = ctx.opened();
  return paths.every((p) => !isSystemPath(p, ctx.homes) && (
    projects.some((r) => inGranted(p, r, ctx.homes))
    || opened.some((r) => inGranted(p, r, ctx.homes))
    || ((): boolean => { const t = topTreeOf(dirname(p), ctx.homes); return t !== null && trees.has(t); })()
  ));
}

/**
 * IDX-1357, IDX-1359: every idx-page:// request before it is served (session webRequest: the only place that knows the request kind and initiator):
 *  - a request a web page started is cancelled (a web page never frames or loads a local page, image or file);
 *  - the folder's own sender (its pages, or IDX) gets a file inside the folder in place;
 *  - anything else (another folder's file, or any file to another sender, even one holding the token) passes only when the request kind
 *    may embed its type (crossFolder), the allow rule passes (embeds: rule 3; a main-frame link: not a system path) and the file's own
 *    folder would serve it (no secret, dot file or symlink out). Every refusal there, a missing file included, is the same cancel, after
 *    the same realpath, so a page cannot tell a refused file from a missing one.
 */
export async function gateRequest(d: GateDeps): Promise<{ cancel: true } | Record<string, never>> {
  let u: URL;
  try { u = new URL(d.url); } catch { return {}; }
  if (u.protocol !== `${LOCAL_PAGE.scheme}:`) return {};
  const cancel = { cancel: true } as const;
  if (!isLocalInitiator(d.initiator, d.nearestOrigin)) return cancel;
  const root = isRouter(u.host) ? undefined : d.roots.get(u.host);
  if (!isRouter(u.host) && !root) return {}; // unknown token: planPageResponse answers 404
  const asked = pagePathOf(u);
  if (asked === null) return {}; // planPageResponse refuses it
  const pass = (): Record<string, never> => { d.approve?.(d.url); return {}; };
  if (root && isOwnSender(u.host, d.initiator, d.nearestOrigin, d.resourceType)) {
    let real: string | null = null;
    try { real = await d.realpath(asked); } catch { /* missing: planPageResponse answers 404 */ }
    if (real === null || isServable(real, root)) return pass();
  }
  const want = LOCAL_PAGE.crossFolder[d.resourceType];
  if (!want || !embedKindsOf(asked).includes(want) || !d.allow || !d.rootOf) return cancel;
  let real: string;
  try { real = await d.realpath(asked); } catch { return cancel; } // missing: the same answer as refused
  const sender = tokenOfOrigin(d.initiator === 'null' ? d.nearestOrigin : d.initiator);
  const from = sender === null ? undefined : d.roots.get(sender);
  const embedder = from ? [from.shown, from.real] : [];
  const allowed = (LOCAL_PAGE.embedKinds as readonly string[]).includes(d.resourceType)
    ? isEmbedAllowed([asked, real], embedder, d.allow)
    : !isSystemPath(asked, d.allow.homes) && !isSystemPath(real, d.allow.homes);
  if (!allowed) return cancel;
  const token = d.roots.tokenFor(d.rootOf(dirname(asked)));
  const check = await planPageResponse({ ...d, method: 'HEAD', origin: null, url: `${LOCAL_PAGE.scheme}://${token}${encodeAbs(asked)}` });
  if (check.status !== HTTP_STATUS.ok) return cancel;
  if (NAVIGATION_KINDS.has(d.resourceType) && !(from && isPathInRoot(asked, from))) d.crossFolderPage?.(d.url);
  return pass();
}

/**
 * IDX-1359: the gate's approvals, handed to the protocol handler, which serves (or redirects) only a request the gate let through. So the
 * handler never serves on a token alone. Keyed by the URL without its fragment; each approval is used once and expires.
 */
export class PageApprovals {
  private readonly byUrl = new Map<string, number[]>();
  constructor(private readonly ttlMs: number = LOCAL_PAGE.approvalTtlMs, private readonly now: () => number = Date.now) {}
  private static key(url: string): string { const i = url.indexOf('#'); return i === -1 ? url : url.slice(0, i); }
  approve(url: string): void {
    const k = PageApprovals.key(url);
    const t = this.now();
    const live = (this.byUrl.get(k) ?? []).filter((x) => t - x < this.ttlMs);
    live.push(t);
    this.byUrl.set(k, live);
    if (this.byUrl.size > 4096) for (const [key, v] of this.byUrl) if (v.every((x) => t - x >= this.ttlMs)) this.byUrl.delete(key);
  }
  take(url: string): boolean {
    const k = PageApprovals.key(url);
    const t = this.now();
    const live = (this.byUrl.get(k) ?? []).filter((x) => t - x < this.ttlMs);
    const ok = live.length > 0;
    if (ok) live.shift();
    if (live.length === 0) this.byUrl.delete(k); else this.byUrl.set(k, live);
    return ok;
  }
}

/**
 * IDX-1359 (review finding 2): a redirect INTO idx-page:// is refused unless the URL it redirects from is itself idx-page:// (the scheme's
 * own redirect to a file's folder). A web address the owner opens (no initiator, so it looked like IDX itself) can no longer put a local
 * page of its choosing, with its query and hash, on screen.
 */
export function isRefusedRedirect(fromUrl: string | undefined, toUrl: string): boolean {
  const local = (x: string | undefined): boolean => typeof x === 'string' && x.startsWith(`${LOCAL_PAGE.scheme}:`);
  return local(toUrl) && !local(fromUrl);
}

/** Session-level: request ids that reached idx-page:// by a refused redirect (webRequest onBeforeRedirect, then onBeforeRequest). */
export class RedirectGuard {
  private readonly ids = new Set<number>();
  note(id: number, fromUrl: string, toUrl: string): void {
    if (isRefusedRedirect(fromUrl, toUrl)) { this.ids.add(id); if (this.ids.size > 4096) this.ids.delete(this.ids.values().next().value!); }
  }
  /** True (once) for a request that a refused redirect brought here. */
  refuses(id: number): boolean { const had = this.ids.delete(id); return had; }
}
