import { createHash } from 'node:crypto';
import { COMPOSER } from '@idx/protocol/config';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { basename, join, relative, isAbsolute, sep } from 'node:path';

/**
 * IDX-224: an attached image is COPIED into IDX's own folder the moment it is attached, so the composer, the transcript,
 * a relaunch and a resume never depend on where it came from. macOS screenshots first land in a temp folder
 * (`/var/folders/…/TemporaryItems/NSIRD_screencaptureui_*`) that disappears within minutes, and the app's preview scheme
 * serves only IDX's folders and the project folders: an image from anywhere else rendered as a blank picture.
 *
 * Layout: `<dir>/<sha256 prefix>/<original file name>`. The content hash makes attaching the same bytes twice (the paste
 * flow checks, then attaches) one file, and the original name (spaces, the narrow no-break space macOS puts before
 * "PM") is kept so the chat can show what the person attached.
 */

/** A name safe as one path segment: no separators or NULs; never empty, never dot-only. */
export function storedFileName(original: string): string {
  const name = basename(original).replace(/[/\\\0]/g, '_').trim();
  return name === '' || /^\.+$/.test(name) ? 'image' : name;
}

export const isInside = (path: string, dir: string): boolean => {
  const rel = relative(dir, path);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

/** Copies `path` into `dir` (idempotent) and returns the stored path. Throws the fs error (ENOENT, EPERM, …) when the source cannot be read. */
export async function storeImage(path: string, dir: string): Promise<string> {
  if (isInside(path, dir)) {
    await stat(path); // already ours: only make sure it is still there
    return path;
  }
  const bytes = await readFile(path);
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, COMPOSER.imageStoreHashChars);
  const dest = join(dir, hash, storedFileName(path));
  const have = await stat(dest).catch(() => null);
  if (have?.isFile() && have.size === bytes.length) return dest;
  await mkdir(join(dir, hash), { recursive: true });
  const tmp = `${dest}.part-${process.pid}`;
  await writeFile(tmp, bytes);
  await rename(tmp, dest);
  return dest;
}
