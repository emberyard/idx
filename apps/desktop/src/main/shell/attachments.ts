import { extname, join } from 'node:path';
import { COMPOSER } from '@idx/protocol/config';

/**
 * IDX-45: every path the composer is about to attach (drop, paste, picker, ⌘⇧V, browser capture) passes through
 * here first. Missing paths and oversized files are refused with a reason the renderer can show; images Claude would
 * reject (HEIC/TIFF/…, an edge over the model's limit, or too many bytes) are re-encoded to a PNG/JPEG copy under
 * the clipboard image folder so the send can never fail on them.
 */
import type { PreparedAttachment } from '../../shared/bridge';
export type { PreparedAttachment };

export interface ImageInfo { width: number; height: number }

export interface PrepareDeps {
  stat(path: string): Promise<{ isDirectory: boolean; size: number } | null>;
  /** Decoded size of an image, or null when macOS cannot decode it. */
  imageSize(path: string): Promise<ImageInfo | null>;
  /** Writes a re-encoded copy, scaled down to `maxEdge` when given (never up); returns its path (null on failure). */
  reencode(path: string, maxEdge: number | null, outPath: string): Promise<string | null>;
  outDir: string;
  newId(): string;
}

const ext = (p: string): string => extname(p).slice(1).toLowerCase();
const isIn = (list: readonly string[], e: string): boolean => list.includes(e);

export const isImagePath = (p: string): boolean =>
  isIn(COMPOSER.imageExtensions, ext(p)) || isIn(COMPOSER.convertibleImageExtensions, ext(p));

/** Pure decision for an image: send as is, or re-encode (and why). */
export function imagePlan(e: string, size: number, info: ImageInfo): 'as-is' | 'reencode' {
  if (!isIn(COMPOSER.imageExtensions, e)) return 'reencode';
  if (Math.max(info.width, info.height) > COMPOSER.imageMaxLongEdgePx) return 'reencode';
  if (size > COMPOSER.imageMaxBytes) return 'reencode';
  return 'as-is';
}

export async function prepareAttachment(path: string, d: PrepareDeps): Promise<PreparedAttachment> {
  const st = await d.stat(path).catch(() => null);
  if (!st) return { path, ok: false, reason: 'missing' };
  if (st.isDirectory) return { path, ok: true, kind: 'dir', sendPath: path, size: 0 };
  if (!isImagePath(path)) {
    if (st.size > COMPOSER.maxFileBytes) return { path, ok: false, reason: 'too-large' };
    return { path, ok: true, kind: 'file', sendPath: path, size: st.size };
  }
  const info = await d.imageSize(path).catch(() => null);
  if (!info) return { path, ok: false, reason: isIn(COMPOSER.imageExtensions, ext(path)) ? 'unreadable-image' : 'unsupported-image' };
  if (imagePlan(ext(path), st.size, info) === 'as-is') return { path, ok: true, kind: 'image', sendPath: path, size: st.size };
  const scale = Math.max(info.width, info.height) > COMPOSER.imageMaxLongEdgePx ? COMPOSER.imageMaxLongEdgePx : null;
  const out = await d.reencode(path, scale, join(d.outDir, `${d.newId()}.png`)).catch(() => null);
  if (!out) return { path, ok: false, reason: 'unsupported-image' };
  const outSt = await d.stat(out).catch(() => null);
  return { path, ok: true, kind: 'image', sendPath: out, size: outSt?.size ?? 0 };
}

export function prepareAttachments(paths: readonly string[], d: PrepareDeps): Promise<PreparedAttachment[]> {
  return Promise.all(paths.map((p) => prepareAttachment(p, d)));
}

/** Scale (w, h) so the long edge is at most `maxEdge` (never upscales). */
export function fitWithin(info: ImageInfo, maxEdge: number): ImageInfo {
  const long = Math.max(info.width, info.height);
  if (long <= maxEdge) return info;
  const k = maxEdge / long;
  return { width: Math.max(1, Math.round(info.width * k)), height: Math.max(1, Math.round(info.height * k)) };
}
