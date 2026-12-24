import { nativeImage } from 'electron';
import { realpath } from 'node:fs/promises';
import { FILE_THUMBNAIL } from '@idx/protocol/config-desktop';
import { isInsideRoots } from '../files/file-protocol';

/**
 * ticket 1247 r2: the first page of a PDF as a small picture, made by the system's own Quick Look thumbnailer (Electron's
 * `nativeImage.createThumbnailFromPath`, macOS and Windows) in the main process. No PDF plugin, no subprocess, nothing runs in the page.
 * Only a PDF inside a project folder the file scheme already serves, or one the person has open in the viewer; anything else, or any failure, is null (the card stays as it is).
 */
export async function fileThumbnail(abs: string, roots: () => Promise<string[]>, platform: NodeJS.Platform = process.platform, opened: (real: string) => boolean = () => false): Promise<string | null> {
  if (platform !== 'darwin' && platform !== 'win32') return null;
  if (!FILE_THUMBNAIL.extensions.some((e) => abs.toLowerCase().endsWith(e))) return null;
  try {
    const real = await realpath(abs);
    if (!isInsideRoots(real, await roots()) && !opened(real)) return null;
    const img = await nativeImage.createThumbnailFromPath(real, { width: FILE_THUMBNAIL.sizePx, height: FILE_THUMBNAIL.sizePx });
    return img.isEmpty() ? null : img.toDataURL();
  } catch {
    return null;
  }
}
