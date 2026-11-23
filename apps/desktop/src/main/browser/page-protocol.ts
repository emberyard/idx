import { createReadStream, realpathSync } from 'node:fs';
import { open, readFile, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { Readable } from 'node:stream';
import type { Session, WebFrameMain } from 'electron';
import { LOCAL_PAGE } from '@idx/protocol/config-desktop';
import { PageRoots, isWideFolder, gateRequest, planPageResponse, rewriteFileUrls, toPageUrl, toShownUrl, type PageRoot } from './page-scheme';

/** IDX-1333: one table of page folders for the whole app (tokens are per folder, valid for this launch). */
const roots = new PageRoots();

const realOr = (p: string): string => { try { return realpathSync(p); } catch { return p; } };
const rootOf = (folder: string): PageRoot => {
  const real = realOr(folder);
  return { shown: folder, real, deep: !isWideFolder(real, realOr(homedir())) };
};

/** The address the view loads for `url`: a local page goes through the scheme, anything else unchanged. */
export const loadUrlFor = (url: string): string => toPageUrl(url, roots, rootOf) ?? url;
/** The address the person sees (and the tab keeps) for what the view has loaded. */
export const shownUrlOf = (url: string): string => toShownUrl(url, roots);
export const isLocalPageUrl = (url: string): boolean => url.startsWith(`${LOCAL_PAGE.scheme}:`);

const fsDeps = {
  realpath: (p: string) => realpath(p),
  stat: async (p: string) => { try { return { isFile: (await stat(p)).isFile() }; } catch { return null; } },
  head: async (p: string) => {
    const f = await open(p, 'r');
    try { const b = Buffer.alloc(LOCAL_PAGE.sniffBytes); const { bytesRead } = await f.read(b, 0, b.length, 0); return b.subarray(0, bytesRead).toString('latin1'); } finally { await f.close(); }
  },
};

/** The nearest real (non-opaque) origin at or above a frame: a sandboxed frame's own origin is 'null'. */
function nearestOrigin(frame: WebFrameMain | null | undefined): string | null {
  for (let f: WebFrameMain | null | undefined = frame; f; f = f.parent) {
    try { if (f.origin && f.origin !== 'null') return f.origin; } catch { return null; }
  }
  return null;
}

/** Serves the scheme on a browser-panel session. Call once per partition. */
export function installPageProtocol(s: Session): void {
  // IDX-1357: every idx-page:// request passes here first, the only place that knows its kind and initiator: web pages are refused, and a
  // request into another folder passes only when its kind may embed that type (the handler below then redirects it to that folder).
  // https://www.electronjs.org/docs/latest/api/web-request#webrequestonbeforerequestfilter-listener (initiatorOrigin, resourceType)
  s.webRequest.onBeforeRequest({ urls: [`${LOCAL_PAGE.scheme}://*/*`] }, (details, callback) => {
    let frameOrigin: string | null = null;
    try { frameOrigin = details.initiatorOrigin === 'null' ? nearestOrigin(details.frame) : null; } catch { frameOrigin = null; }
    gateRequest({ url: details.url, resourceType: details.resourceType, initiator: details.initiatorOrigin, nearestOrigin: frameOrigin, roots, ...fsDeps })
      .then((plan) => callback(plan), () => callback({ cancel: true }));
  });
  s.protocol.handle(LOCAL_PAGE.scheme, async (request) => {
    const plan = await planPageResponse({ method: request.method, url: request.url, origin: request.headers.get('origin'), roots, rootOf, ...fsDeps });
    if (!plan.path || request.method === 'HEAD') return new Response(null, { status: plan.status, headers: plan.headers });
    // IDX-1357: a served page's file:// addresses point back into the scheme (Chromium refuses file:// from it); big files go out as they are.
    if (plan.rewrite && (await stat(plan.path)).size <= LOCAL_PAGE.rewriteMaxBytes) {
      const text = rewriteFileUrls((await readFile(plan.path)).toString('latin1'));
      return new Response(Buffer.from(text, 'latin1'), { status: plan.status, headers: plan.headers });
    }
    const body = Readable.toWeb(createReadStream(plan.path)) as ReadableStream<Uint8Array>;
    return new Response(body, { status: plan.status, headers: plan.headers });
  });
}
