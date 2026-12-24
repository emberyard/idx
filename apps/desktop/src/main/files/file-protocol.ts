import { HTTP_STATUS } from '@idx/protocol/config-desktop';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { FILE_HOST, FILE_SCHEME } from '../../shared/file-url';

/** Read-only preview types. Anything else (html, js, …) is refused so the scheme cannot serve active content. */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon', svg: 'image/svg+xml', heic: 'image/heic',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', aac: 'audio/aac', flac: 'audio/flac',
  pdf: 'application/pdf',
};

export function contentTypeFor(path: string): string | null {
  return CONTENT_TYPES[extname(path).slice(1).toLowerCase()] ?? null;
}

/** `idx-file://local/<abs path>` → absolute path, or null if malformed / not ours. */
export function parseIdxFileUrl(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== `${FILE_SCHEME}:` || u.host !== FILE_HOST) return null;
  const segments = u.pathname.split('/').slice(1);
  const decoded: string[] = [];
  for (const raw of segments) {
    let seg: string;
    try {
      seg = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (seg.includes('/') || seg.includes('\0') || seg === '..' || seg === '.') return null;
    decoded.push(seg);
  }
  const path = `/${decoded.join('/')}`;
  return path === '/' ? null : path;
}

/** True when `path` (absolute) is strictly inside one of `roots` (absolute, already realpath'd). */
export function isInsideRoots(path: string, roots: readonly string[]): boolean {
  if (!isAbsolute(path)) return false;
  const target = resolve(path);
  return roots.some((root) => {
    const rel = relative(resolve(root), target);
    return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
  });
}

export type ByteRange = { start: number; end: number };

/** Single `bytes=` range → inclusive range; null when absent; 'invalid' when unsatisfiable or unsupported. */
export function parseRange(header: string | null, size: number): ByteRange | null | 'invalid' {
  if (header === null) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return 'invalid';
  let start: number;
  let end: number;
  if (m[1] === '') {
    const suffix = Number(m[2]);
    if (suffix === 0) return 'invalid';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || start > end) return 'invalid';
  return { start, end };
}

export interface FilePlan {
  status: number;
  headers: Record<string, string>;
  path?: string;
  range?: ByteRange;
}

export interface FilePlanDeps {
  url: string;
  rangeHeader: string | null;
  /** Allowed roots (project paths + screenshot folder), realpath'd. */
  roots(): Promise<string[]>;
  /** IDX-1899: true for one file (realpath'd) the person has open in the viewer. */
  opened?(real: string): boolean;
  realpath(p: string): Promise<string>;
  stat(p: string): Promise<{ isFile: boolean; size: number }>;
}

const BASE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  // SVGs are documents: never let one run script or load anything.
  'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
  'Cache-Control': 'no-store',
};

const deny = (status: number): FilePlan => ({ status, headers: { ...BASE_HEADERS } });

export async function planFileResponse(d: FilePlanDeps): Promise<FilePlan> {
  const requested = parseIdxFileUrl(d.url);
  if (requested === null) return deny(HTTP_STATUS.forbidden);
  let real: string;
  try {
    real = await d.realpath(requested); // resolves symlinks so a link cannot escape a root
  } catch {
    return deny(HTTP_STATUS.notFound);
  }
  if (!isInsideRoots(real, await d.roots()) && !d.opened?.(real)) return deny(HTTP_STATUS.forbidden);
  // Type comes from the file actually served: a `.png` symlink to an `.html` file must not pass.
  const type = contentTypeFor(real);
  if (type === null) return deny(HTTP_STATUS.forbidden);
  let st: { isFile: boolean; size: number };
  try {
    st = await d.stat(real);
  } catch (err) {
    return deny((err as { code?: unknown } | null)?.code === 'ENOENT' ? HTTP_STATUS.notFound : HTTP_STATUS.forbidden); // gone or unreadable: an answer, not a hung request
  }
  if (!st.isFile) return deny(HTTP_STATUS.forbidden); // no directory listing
  const range = parseRange(d.rangeHeader, st.size);
  if (range === 'invalid') return { status: HTTP_STATUS.rangeNotSatisfiable, headers: { ...BASE_HEADERS, 'Content-Range': `bytes */${st.size}` } };
  const headers: Record<string, string> = { ...BASE_HEADERS, 'Content-Type': type, 'Accept-Ranges': 'bytes' };
  if (range === null) {
    if (st.size === 0) return { status: HTTP_STATUS.ok, headers: { ...headers, 'Content-Length': '0' }, path: real };
    return { status: HTTP_STATUS.ok, headers: { ...headers, 'Content-Length': String(st.size) }, path: real, range: { start: 0, end: st.size - 1 } };
  }
  return {
    status: HTTP_STATUS.partialContent,
    headers: { ...headers, 'Content-Length': String(range.end - range.start + 1), 'Content-Range': `bytes ${range.start}-${range.end}/${st.size}` },
    path: real,
    range,
  };
}
