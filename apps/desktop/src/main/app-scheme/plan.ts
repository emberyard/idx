import { posix } from 'node:path';
import { APP_SCHEME, HTTP_STATUS, LOCAL_PAGE } from '@idx/protocol/config-desktop';

/** IDX-1336: where the app's own page lives. */
export const APP_ORIGIN = `${APP_SCHEME.scheme}://${APP_SCHEME.host}`;
export const APP_ENTRY_URL = `${APP_ORIGIN}/${APP_SCHEME.entry}`;
export const APP_MIGRATE_URL = `${APP_ORIGIN}/${APP_SCHEME.migratePage}`;

export interface AppFilePlan { status: number; path?: string | undefined; headers: Record<string, string> }

const NOSNIFF = { 'x-content-type-options': 'nosniff' };

/**
 * `idx-app://app/<path>` → a file under `root` (the built renderer). GET/HEAD only, the app host only, no `..`, no dot files, and the
 * real path must stay under the real root (a symlink out is refused). The migration page is answered from memory (no file, no script).
 */
export async function planAppFile(o: {
  method: string; url: string; root: string;
  realpath: (p: string) => Promise<string>;
  isFile: (p: string) => Promise<boolean>;
}): Promise<AppFilePlan & { inline?: string | undefined }> {
  if (o.method !== 'GET' && o.method !== 'HEAD') return { status: HTTP_STATUS.methodNotAllowed, headers: NOSNIFF };
  let u: URL;
  try { u = new URL(o.url); } catch { return { status: HTTP_STATUS.notFound, headers: NOSNIFF }; }
  if (u.protocol !== `${APP_SCHEME.scheme}:` || u.hostname !== APP_SCHEME.host || u.port !== '' || u.username !== '' || u.password !== '') return { status: HTTP_STATUS.notFound, headers: NOSNIFF };
  let rel: string;
  try { rel = decodeURIComponent(u.pathname); } catch { return { status: HTTP_STATUS.notFound, headers: NOSNIFF }; }
  if (rel === '/' || rel === '') rel = `/${APP_SCHEME.entry}`;
  if (rel.includes('\0') || rel.includes('\\')) return { status: HTTP_STATUS.notFound, headers: NOSNIFF };
  const parts = rel.split('/').filter((x) => x !== '');
  if (parts.some((x) => x === '..' || x === '.' || x.startsWith('.'))) return { status: HTTP_STATUS.notFound, headers: NOSNIFF };
  if (parts.join('/') === APP_SCHEME.migratePage) {
    return { status: HTTP_STATUS.ok, inline: '<!doctype html><meta charset="utf-8"><title></title>', headers: { ...NOSNIFF, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'" } };
  }
  const root = await o.realpath(o.root).catch(() => null);
  if (root === null) return { status: HTTP_STATUS.notFound, headers: NOSNIFF };
  const want = posix.join(root, ...parts);
  const real = await o.realpath(want).catch(() => null);
  if (real === null || !(real === root || real.startsWith(`${root}/`)) || !(await o.isFile(real).catch(() => false))) return { status: HTTP_STATUS.notFound, headers: NOSNIFF };
  const ext = posix.extname(real).toLowerCase();
  const type = LOCAL_PAGE.contentTypes[ext] ?? LOCAL_PAGE.fallbackContentType;
  return { status: HTTP_STATUS.ok, path: real, headers: { ...NOSNIFF, 'content-type': type } };
}

/** True for the app's own page (any query or hash), never for another path or origin. */
export function isAppEntryUrl(url: string): boolean {
  return url.split(/[?#]/)[0] === APP_ENTRY_URL;
}

/** The keys the new origin does not have yet: an existing value is never overwritten. */
export function storageToCopy(old: Record<string, string>, now: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(old)) if (typeof v === 'string' && !(k in now)) out[k] = v;
  return out;
}
