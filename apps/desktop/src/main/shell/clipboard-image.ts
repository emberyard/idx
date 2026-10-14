import { join } from 'node:path';
import { PNG_SIGNATURE_HEX } from '@idx/protocol/config-desktop';

export interface ClipboardImageDeps {
  /** PNG bytes of the clipboard image, or null when the clipboard holds no image. */
  readPng(): Promise<Buffer | null>;
  /** `<data dir>/screenshots`. */
  dir: string;
  newId(): string;
  mkdir(dir: string): Promise<void>;
  writeFile(path: string, data: Buffer): Promise<void>;
}

/** Writes the clipboard image as `<dir>/<uuid>.png` and returns its path; null when there is no image. */
export async function saveClipboardImage(d: ClipboardImageDeps): Promise<string | null> {
  const png = await d.readPng().catch(() => null);
  if (png === null || png.length === 0) return null;
  await d.mkdir(d.dir);
  const path = join(d.dir, `${d.newId()}.png`);
  await d.writeFile(path, png);
  return path;
}

/**
 * PNG straight through when offered; otherwise the first image type (decoded and re-encoded as PNG). IDX-224: the macOS
 * pasteboard names (`public.png`, `public.tiff`, …) count too, in case the platform lists them instead of a MIME type.
 */
export function pickImageType(types: readonly string[]): string | null {
  const pngs = ['image/png', 'public.png'];
  for (const t of pngs) if (types.includes(t)) return t;
  return types.find((t) => t.startsWith('image/') || /^public\.(tiff|jpeg|jpeg-2000|heic|heif)$/.test(t)) ?? null;
}

export const isPngBytes = (b: Uint8Array): boolean => Buffer.from(b.buffer, b.byteOffset, Math.min(b.byteLength, PNG_SIGNATURE_HEX.length / 2)).toString('hex') === PNG_SIGNATURE_HEX;
