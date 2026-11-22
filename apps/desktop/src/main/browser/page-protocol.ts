import { createReadStream, realpathSync } from 'node:fs';
import { open, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { Readable } from 'node:stream';
import type { Session } from 'electron';
import { LOCAL_PAGE } from '@idx/protocol/config-desktop';
import { PageRoots, isWideFolder, planPageResponse, toPageUrl, toShownUrl, type PageRoot } from './page-scheme';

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

/** Serves the scheme on a browser-panel session. Call once per partition. */
export function installPageProtocol(s: Session): void {
  s.protocol.handle(LOCAL_PAGE.scheme, async (request) => {
    const plan = await planPageResponse({
      method: request.method,
      url: request.url,
      roots,
      realpath: (p) => realpath(p),
      stat: async (p) => { try { return { isFile: (await stat(p)).isFile() }; } catch { return null; } },
      head: async (p) => {
        const f = await open(p, 'r');
        try { const b = Buffer.alloc(LOCAL_PAGE.sniffBytes); const { bytesRead } = await f.read(b, 0, b.length, 0); return b.subarray(0, bytesRead).toString('latin1'); } finally { await f.close(); }
      },
    });
    if (!plan.path || request.method === 'HEAD') return new Response(null, { status: plan.status, headers: plan.headers });
    const body = Readable.toWeb(createReadStream(plan.path)) as ReadableStream<Uint8Array>;
    return new Response(body, { status: plan.status, headers: plan.headers });
  });
}
