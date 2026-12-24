import { realpath, stat } from 'node:fs/promises';
import { VIEWER } from '@idx/protocol/config-viewer';
import type { FileStamp } from '../../shared/bridge';
import { contentTypeFor } from './file-protocol';

/**
 * IDX-1899: the files the person has open in the viewer. Asking for one answers its change time and size (the viewer draws it again when they
 * change), and lets the read-only preview scheme serve that exact file (its real path, preview types only) when it is outside every project
 * folder. In memory for this run; the oldest is forgotten past `VIEWER.grantsMax`.
 */
export class ViewedFiles {
  private readonly real = new Set<string>();

  readonly has = (path: string): boolean => this.real.has(path);

  readonly view = async (abs: string): Promise<FileStamp | null> => {
    if (!abs.startsWith('/') || abs.includes('\0')) return null;
    try {
      const path = await realpath(abs);
      const s = await stat(path);
      if (s.isDirectory()) return { kind: 'dir', mtime: s.mtimeMs, size: 0 };
      if (!s.isFile()) return null;
      if (contentTypeFor(path) !== null) {
        this.real.delete(path);
        this.real.add(path);
        while (this.real.size > VIEWER.grantsMax) this.real.delete(this.real.values().next().value!);
      }
      return { kind: 'file', mtime: s.mtimeMs, size: s.size };
    } catch { return null; }
  };
}
