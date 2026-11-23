import { createReadStream, realpathSync } from 'node:fs';
import { open, readFile, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname } from 'node:path';
import { Readable } from 'node:stream';
import type { Session, WebFrameMain } from 'electron';
import { HTTP_STATUS, LOCAL_PAGE } from '@idx/protocol/config-desktop';
import { fileUrlOfPath } from './url';
import {
  CrossFolderMarks, PageApprovals, PageRoots, RedirectGuard, crossesFolder, isEmbedAllowed, isSystemPath, isWideFolder, gateRequest, pageFilePath, planPageNavigation, planPageResponse, rewriteFileUrls,
  localTargetOf, toPageUrl, toShownUrl, type AllowContext, type PageRoot,
} from './page-scheme';

/** IDX-1333: one table of page folders for the whole app (tokens are per folder, valid for this launch). */
const roots = new PageRoots();
/** IDX-1359: what the gate let through; the handler serves nothing else. */
const approvals = new PageApprovals();
/** IDX-1359: requests a web redirect brought into the scheme. */
const redirects = new RedirectGuard();
/** IDX-1360 (the rule): cross-folder page loads, for the pane preload to strip (query, hash, window.name) before the page's script runs. */
const marks = new CrossFolderMarks();
export const markCrossFolderLoad = (wcId: number, url: string): void => marks.mark(wcId, url);
export const takeCrossFolderLoad = (wcId: number, url: string): boolean => marks.take(wcId, url);

const realOr = (p: string): string => { try { return realpathSync(p); } catch { return p; } };
const rootOf = (folder: string): PageRoot => {
  const real = realOr(folder);
  return { shown: folder, real, deep: !isWideFolder(real, realOr(homedir())) };
};

/** IDX-1359, rule 3 (b): folders the owner opened a page from in this session (as named and realpath'd). */
const openedFolders = new Set<string>();
/** IDX-1359, rule 3 (a): the folder trees of projects open in the app, set by main (as named and realpath'd). */
let projectFolders: () => readonly string[] = () => [];
export function setPageProjectFolders(get: () => readonly string[]): void { projectFolders = get; }
const allow: AllowContext = {
  get homes() { return [...new Set([homedir(), realOr(homedir())])]; },
  projects: () => projectFolders(),
  opened: () => [...openedFolders],
};

/** The address the view loads for `url`: a local page goes through the scheme, anything else unchanged. */
export const loadUrlFor = (url: string): string => toPageUrl(url, roots, rootOf) ?? url;
/**
 * IDX-1359: what the owner (address bar, chat link, Reports, an agent's open) loads. A local page's folder becomes one embeds may come from
 * (rule 3 b). An idx-page:// address is never loaded by its token: it is mapped back to its file and given that file's own folder token
 * (a token is never enough on its own); one that names no file inside its folder does not load.
 */
export function ownerLoadUrlFor(url: string): string {
  const asFile = isLocalPageUrl(url) ? toShownUrl(url, roots) : url;
  if (isLocalPageUrl(asFile)) return 'about:blank';
  const p = pageFilePath(asFile);
  if (p !== null) { openedFolders.add(dirname(p)); openedFolders.add(realOr(dirname(p))); }
  return loadUrlFor(asFile);
}
/**
 * IDX-1360 (L3-4): a restored tab that a page (not the owner) navigated to: a local page loads without its query and hash, through its own
 * folder, and its folder is NOT added to the folders the owner opened. Any other address is loaded as the owner's (web pages keep theirs).
 */
export function restoredLoadUrlFor(url: string): string {
  const p = isLocalPageUrl(url) ? null : pageFilePath(url);
  if (p === null) return isLocalPageUrl(url) ? 'about:blank' : ownerLoadUrlFor(url);
  return loadUrlFor(fileUrlOfPath(p));
}
/** The address the person sees (and the tab keeps) for what the view has loaded. */
export const shownUrlOf = (url: string): string => toShownUrl(url, roots);
export const isLocalPageUrl = (url: string): boolean => url.startsWith(`${LOCAL_PAGE.scheme}:`);

/**
 * IDX-1360 (L2-1): a local page's own main-frame navigation (will-navigate). 'same': let it go as it is. 'refuse': the tab stays where it is.
 * A URL: the view loads that instead (another folder's page, reached by a real click; its query and hash only inside the same top-level
 * tree). The target is checked as the gate would check it (resolved path not a system path, and its own folder serves it), because a load
 * the view starts has no initiator and the gate takes it as the owner's.
 */
/**
 * IDX-1360 (the rule; L3-1): a frame (not the main frame) about to navigate. `parentUrl` is the page that holds the frame, `initiatorUrl`
 * the page that asked (a named target can be another frame). Judged from both: a load into another folder than either is refused when it
 * carries a query or hash (will-frame-navigate cannot rewrite it) or when the embed rule refuses it from the holding page's folder.
 * Anything else goes on (the gate then checks it again and notes it, so the preload clears window.name).
 */
export function frameNavigationRefused(parentUrl: string | null, initiatorUrl: string | null, toUrl: string): boolean {
  const target = localTargetOf(toUrl);
  if (target === null) return false;
  const crosses = [parentUrl, initiatorUrl].map((u) => (u ? crossesFolder(u, toUrl, roots) : null));
  if (!crosses.some((c) => c === true)) return false;
  if (target.search !== '' || target.hash !== '') return true;
  const holder = parentUrl ? roots.get(hostOf(parentUrl)) : undefined;
  if (crosses[0] === true && !holder) return true; // held by a page that owns no folder (the router host, an unknown token)
  return !!holder && !isEmbedAllowed([target.path, realOr(target.path)], [holder.shown, holder.real], allow);
}
const hostOf = (u: string): string => { try { return new URL(u).host; } catch { return ''; } };

/** True when a local page's main-frame navigation to `toUrl` leaves its own folder tree (pageNavigationFor then decides). */
export const isCrossFolderNavigation = (fromUrl: string, toUrl: string): boolean => {
  const plan = planPageNavigation(fromUrl, toUrl, false, roots, allow.homes);
  return plan !== null && plan.kind !== 'same';
};
export async function pageNavigationFor(fromUrl: string, toUrl: string, clicked: boolean): Promise<'same' | 'refuse' | string> {
  const plan = planPageNavigation(fromUrl, toUrl, clicked, roots, allow.homes);
  if (plan === null || plan.kind === 'same') return 'same';
  if (plan.kind === 'refuse') return 'refuse';
  let real: string;
  try { real = await realpath(plan.path); } catch { return 'refuse'; }
  if (isSystemPath(real, allow.homes)) return 'refuse';
  const via = loadUrlFor(plan.fileUrl);
  const check = await planPageResponse({ method: 'HEAD', url: via, origin: null, roots, rootOf, ...fsDeps });
  return check.status === HTTP_STATUS.ok ? via : 'refuse';
}

const fsDeps = {
  realpath: (p: string) => realpath(p),
  stat: async (p: string) => { try { return { isFile: (await stat(p)).isFile() }; } catch { return null; } },
  head: async (p: string) => {
    const f = await open(p, 'r');
    try { const b = Buffer.alloc(LOCAL_PAGE.sniffBytes); const { bytesRead } = await f.read(b, 0, b.length, 0); return b.subarray(0, bytesRead).toString('latin1'); } finally { await f.close(); }
  },
};

/**
 * The origin a request from `frame` speaks for when its initiator is opaque ('null', a sandboxed frame): the frame's own document when it
 * has a real address (a web page stays a web page, a local page its own folder), else the nearest frame above with one (srcdoc, about:blank).
 */
function nearestOrigin(frame: WebFrameMain | null | undefined): string | null {
  for (let f: WebFrameMain | null | undefined = frame; f; f = f.parent) {
    try {
      const url = f.url;
      if (/^(https?|idx-page):/i.test(url)) return new URL(url).origin === 'null' ? `${LOCAL_PAGE.scheme}://${new URL(url).host}` : new URL(url).origin;
      if (f.origin && f.origin !== 'null') return f.origin;
    } catch { return null; }
  }
  return null;
}

/** Serves the scheme on a browser-panel session. Call once per partition. */
export function installPageProtocol(s: Session): void {
  // IDX-1359 (review finding 2): a web address that redirects into the scheme (main frame, frame or subresource) is refused here, for every
  // way a redirect can happen (a server redirect is the only one webRequest sees as such; client redirects are new navigations, refused
  // by the initiator rule and will-navigate). Electron allows one listener per event per session: this is the only one.
  s.webRequest.onBeforeRedirect((details) => { redirects.note(details.id, details.url, details.redirectURL); });
  // IDX-1357: every idx-page:// request passes here first, the only place that knows its kind and initiator: web pages are refused, and a
  // request into another folder passes only when its kind may embed that type (the handler below then redirects it to that folder).
  // https://www.electronjs.org/docs/latest/api/web-request#webrequestonbeforerequestfilter-listener (initiatorOrigin, resourceType)
  s.webRequest.onBeforeRequest({ urls: [`${LOCAL_PAGE.scheme}://*/*`] }, (details, callback) => {
    if (redirects.refuses(details.id)) { callback({ cancel: true }); return; }
    let frameOrigin: string | null = null;
    // IDX-1360 (L2-4): for a frame navigation the frame named may be the one being navigated (it would vouch for the page it already
    // shows); the document that holds the frame is the one that embeds, so start from its parent.
    const navigation = details.resourceType === 'subFrame' || details.resourceType === 'mainFrame';
    try { frameOrigin = details.initiatorOrigin === 'null' ? nearestOrigin(navigation ? (details.frame?.parent ?? details.frame) : details.frame) : null; } catch { frameOrigin = null; }
    gateRequest({
      url: details.url, resourceType: details.resourceType, initiator: details.initiatorOrigin, nearestOrigin: frameOrigin,
      roots, rootOf, allow, approve: (u) => approvals.approve(u), crossFolderPage: (u) => { if (details.webContentsId !== undefined) marks.mark(details.webContentsId, u); }, ...fsDeps,
    }).then((plan) => callback(plan), () => callback({ cancel: true }));
  });
  s.protocol.handle(LOCAL_PAGE.scheme, async (request) => {
    const plan = await planPageResponse({ method: request.method, url: request.url, origin: request.headers.get('origin'), roots, rootOf, ...fsDeps });
    // IDX-1359: a file or a redirect only for what the gate approved; a request that never passed it gets a plain 404.
    if ((plan.path || plan.status === HTTP_STATUS.temporaryRedirect) && !approvals.take(request.url)) {
      const headers = Object.fromEntries(Object.entries(plan.headers).filter(([k]) => k !== 'Location' && k !== 'Content-Type'));
      return new Response(null, { status: HTTP_STATUS.notFound, headers });
    }
    if (!plan.path || request.method === 'HEAD') return new Response(null, { status: plan.status, headers: plan.headers });
    // IDX-1357: a served page's file:// addresses point back into the scheme (Chromium refuses file:// from it); big files go out as they are.
    if (plan.rewrite && (await stat(plan.path)).size <= LOCAL_PAGE.rewriteMaxBytes) {
      const text = rewriteFileUrls((await readFile(plan.path)).toString('latin1'), plan.headers['Content-Type']);
      return new Response(Buffer.from(text, 'latin1'), { status: plan.status, headers: plan.headers });
    }
    const body = Readable.toWeb(createReadStream(plan.path)) as ReadableStream<Uint8Array>;
    return new Response(body, { status: plan.status, headers: plan.headers });
  });
}
