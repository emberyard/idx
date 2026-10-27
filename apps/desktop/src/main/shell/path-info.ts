import { constants as fsConstants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { PathInfo } from '../../shared/bridge';

/**
 * IDX-634: what is at each path a chat mentions: a file or folder this user can read, or null. `~` is this user's home.
 * Stat and access only; nothing is read, opened or run.
 */
export async function pathInfo(paths: readonly string[], home = homedir()): Promise<(PathInfo | null)[]> {
  return Promise.all(paths.map(async (p): Promise<PathInfo | null> => {
    const abs = p === '~' ? home : p.startsWith('~/') ? join(home, p.slice(2)) : p;
    if (!abs.startsWith('/') || abs.includes('\0')) return null;
    try {
      const s = await stat(abs);
      if (!s.isFile() && !s.isDirectory()) return null;
      await access(abs, fsConstants.R_OK);
      return s.isDirectory() ? { abs, kind: 'dir' } : { abs, kind: 'file', size: s.size };
    } catch { return null; }
  }));
}

