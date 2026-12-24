import { APP_SCHEME, HTTP_STATUS, LOCAL_PAGE } from '@idx/protocol/config-desktop';
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { protocol } from 'electron';
import { FILE_SCHEME } from '../../shared/file-url';
import { planFileResponse } from './file-protocol';

/** Must run before `app.whenReady()`. Every privileged scheme is listed in this one call. */
export function registerFileSchemePrivileged(): void {
  protocol.registerSchemesAsPrivileged([
    // IDX-1336: the app's own UI in a packaged build (main/app-scheme), so file:// needs no extra privileges (fuse off).
    { scheme: APP_SCHEME.scheme, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } },
    { scheme: FILE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
    // IDX-1333: local HTML pages in the Browser panel (main/browser/page-protocol). Standard, so each folder token is its own origin
    // and relative links, module scripts and fetch of the page's own files work; served on the panel's sessions only.
    { scheme: LOCAL_PAGE.scheme, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
  ]);
}

/** After ready: serve `idx-file://local/<abs path>` read-only from the allowlisted roots. */
export function installFileProtocol(roots: () => Promise<string[]>, opened: (real: string) => boolean = () => false): void {
  protocol.handle(FILE_SCHEME, async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: HTTP_STATUS.methodNotAllowed });
    const plan = await planFileResponse({
      url: request.url,
      rangeHeader: request.headers.get('range'),
      roots,
      opened,
      realpath: (p) => realpath(p),
      stat: async (p) => { const s = await stat(p); return { isFile: s.isFile(), size: s.size }; },
    });
    if (!plan.path || !plan.range || request.method === 'HEAD') return new Response(null, { status: plan.status, headers: plan.headers });
    const body = Readable.toWeb(createReadStream(plan.path, { start: plan.range.start, end: plan.range.end })) as ReadableStream<Uint8Array>;
    return new Response(body, { status: plan.status, headers: plan.headers });
  });
}

/** Realpath each root, dropping ones that no longer exist. */
export async function realRoots(paths: readonly string[]): Promise<string[]> {
  const out = await Promise.all(paths.map((p) => realpath(p).catch(() => null)));
  return out.filter((p): p is string => p !== null);
}
