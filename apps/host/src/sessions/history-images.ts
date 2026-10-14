import { createHash } from 'node:crypto';
import { mkdir, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { COMPOSER } from '@idx/protocol/config';

/** IDX-224: file extension for the media types the CLI records an image with; anything else is not saved. */
const EXT: Readonly<Record<string, string>> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };

/**
 * Saves an image from the CLI's own session record as `<dir>/<sha256>.<ext>` (idempotent: re-importing the same
 * conversation writes nothing new) and returns its path; null for an unknown type or an oversized row.
 */
export function historyImageSaver(dir: string): (bytes: Buffer, mediaType: string) => Promise<string | null> {
  return async (bytes, mediaType) => {
    const ext = EXT[mediaType];
    if (!ext || bytes.length === 0 || bytes.length > COMPOSER.historyImageMaxBytes) return null;
    const dest = join(dir, `${createHash('sha256').update(bytes).digest('hex')}.${ext}`);
    const have = await stat(dest).catch(() => null);
    if (have?.isFile() && have.size === bytes.length) return dest;
    await mkdir(dir, { recursive: true });
    const tmp = `${dest}.part-${process.pid}`;
    await writeFile(tmp, bytes);
    await rename(tmp, dest);
    return dest;
  };
}
