import { join } from 'node:path';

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

/** PNG straight through when offered; otherwise the first image type (decoded and re-encoded as PNG). */
export function pickImageType(types: readonly string[]): string | null {
  if (types.includes('image/png')) return 'image/png';
  return types.find((t) => t.startsWith('image/')) ?? null;
}
