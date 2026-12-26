import { pathToFileURL } from 'node:url';

/** IDX-1764: what an attachment goes on the clipboard as: a picture as an image, any file as a reference to the file. */
export type ClipboardAs = 'image' | 'file';
export type ClipboardFileResult = { ok: true } | { ok: false; reason: 'missing' | 'not-a-file' | 'unreadable-image' };

/** One clipboard entry per MIME type, as Electron 44's `clipboard.write([new ClipboardItem(...)])` takes them. */
export type ClipboardEntries = Record<string, string | Buffer>;

export interface ClipboardFileDeps {
  /** true = a file, false = something else (a folder), null = nothing there. */
  isFile(path: string): Promise<boolean | null>;
  /** The picture at a path re-encoded as PNG bytes, or null when it cannot be decoded. */
  readPng(path: string): Promise<Buffer | null>;
  write(entries: ClipboardEntries): Promise<void>;
}

/**
 * Copies one stored file to the system clipboard. A picture goes as an image (paste it in any app); any file as a reference to the file
 * (`text/uri-list`, which Finder and other apps paste as the file). Reads only the picture's own bytes; never writes a file.
 */
export async function copyFileToClipboard(deps: ClipboardFileDeps, absPath: string, as: ClipboardAs): Promise<ClipboardFileResult> {
  const found = await deps.isFile(absPath);
  if (found === null) return { ok: false, reason: 'missing' };
  if (!found) return { ok: false, reason: 'not-a-file' };
  if (as === 'image') {
    const png = await deps.readPng(absPath);
    if (png === null) return { ok: false, reason: 'unreadable-image' };
    await deps.write({ 'image/png': png });
    return { ok: true };
  }
  await deps.write({ 'text/uri-list': pathToFileURL(absPath).href });
  return { ok: true };
}
