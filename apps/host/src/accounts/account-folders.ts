import { lstat, readdir, rm, stat } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { ACCOUNTS } from '@idx/protocol/config';

/**
 * IDX-277 folder facts. Everything here looks at names, sizes and times only: no credential file is opened, no
 * Keychain item is read, and deleting never follows a link out of the folder (a shared `projects` link is removed as a link).
 */

export type Place = 'same' | 'inside' | 'holds' | 'apart';

/** A folder compared as the same place however it is spelled (`~/x`, a trailing slash, a symlink). */
export function samePlace(p: string, home: string): string {
  const abs = resolve(p === '~' ? home : p.startsWith('~/') ? join(home, p.slice(2)) : p);
  try { return realpathSync.native(abs); } catch { return abs; }
}

const withSep = (p: string): string => (p.endsWith(sep) ? p : p + sep);

/** How `a` sits next to `b` (both already resolved): the same place, inside it, holding it, or apart. */
export function relation(a: string, b: string): Place {
  if (a === b) return 'same';
  if (a.startsWith(withSep(b))) return 'inside';
  if (b.startsWith(withSep(a))) return 'holds';
  return 'apart';
}

/**
 * Whether a CLI may be using the folder now: one of its lock markers exists and was touched recently. The Gemini CLI has no
 * known marker, so it is never reported (unknown is not "free", but no marker means we cannot say).
 */
export async function folderInUse(provider: 'claude' | 'codex' | 'gemini' | 'grok' | 'cursor' | 'kimi' | 'opencode' | 'dsh' | 'acp', folder: string, now: number = Date.now()): Promise<boolean> {
  if (provider === 'grok') return false; // IDX-458: Grok has no IDX-made folders and no known marker
  if (provider === 'codex') return false; // IDX-1167: a Codex account has no IDX-made folder
  if (provider === 'kimi') return false; // IDX-969: a Kimi account has no IDX-made folder
  if (provider === 'opencode') return false; // IDX-970: an OpenCode account has no IDX-made folder
  if (provider === 'cursor') return false; // IDX-459: a Cursor account has no IDX-made folder
  if (provider === 'dsh') return false; // IDX-971: nor has DeepSeek Harness
  if (provider === 'acp') return false; // an added agent has no known lock marker
  for (const name of ACCOUNTS.folder.inUseMarkers[provider]) {
    const st = await stat(join(folder, name)).catch(() => undefined);
    if (st && now - st.mtimeMs <= ACCOUNTS.folder.inUseMaxAgeMs) return true;
  }
  return false;
}

export async function folderExists(folder: string): Promise<boolean> {
  return stat(folder).then((s) => s.isDirectory(), () => false);
}

/** Names inside a folder (empty when it cannot be listed). */
export async function folderNames(folder: string): Promise<string[]> {
  return readdir(folder).catch(() => []);
}

/** Size in bytes of the files under a folder, counted without following links and cut at `ACCOUNTS.folder.sizeMaxEntries`. */
export async function folderSize(folder: string): Promise<{ bytes: number; complete: boolean }> {
  let bytes = 0;
  let seen = 0;
  const cap = ACCOUNTS.folder.sizeMaxEntries;
  const walk = async (dir: string): Promise<boolean> => {
    for (const name of await readdir(dir).catch(() => [] as string[])) {
      if (++seen > cap) return false;
      const full = join(dir, name);
      const st = await lstat(full).catch(() => undefined);
      if (!st) continue;
      if (st.isSymbolicLink()) continue; // a link is not the folder's own data
      if (st.isDirectory()) { if (!(await walk(full))) return false; } else bytes += st.size;
    }
    return true;
  };
  const complete = await walk(folder);
  return { bytes, complete };
}

export interface DeleteGuard {
  /** The app's data folder: it and everything above it are never deleted (account folders live INSIDE it, which is fine). */
  dataRoot?: string | undefined;
  /** Resolved folders of every account that still exists, and the default roots: none may be deleted or held by the target. */
  protectedPlaces: string[];
  home: string;
}

/** Why a folder cannot be deleted from here, or undefined when it can. Pure on resolved paths. */
export function unsafeToDelete(target: string, g: DeleteGuard): string | undefined {
  if (target === '/' || target === g.home || relation(target, g.home) === 'holds') return ACCOUNTS.folder.copy.refusedUnsafe;
  if (g.dataRoot !== undefined && ['same', 'holds'].includes(relation(target, g.dataRoot))) return ACCOUNTS.folder.copy.refusedUnsafe;
  for (const p of g.protectedPlaces) {
    const r = relation(target, p);
    if (r !== 'apart') return ACCOUNTS.folder.copy.refusedUnsafe;
  }
  return undefined;
}

/**
 * Deletes a folder's own files. A link inside it (the shared chat history) is removed as a link: what it points at stays.
 * The caller has already checked the name, the in-use marker and `unsafeToDelete`.
 */
export async function deleteFolderFiles(path: string): Promise<void> {
  // rm never follows a symbolic link: a link inside the folder (or the folder itself) is unlinked, its target is untouched.
  await rm(path, { recursive: true, force: true });
}

/**
 * A recorded path is only deleted when it is already in its plain absolute form: no `..` segment (a lexical `..` after a symlink
 * names a different place than the check saw), no trailing slash (rm would follow a link spelled `link/`), not relative.
 */
export function plainAbsolute(p: string): boolean {
  return isAbsolute(p) && !p.split(sep).includes('..') && p === resolve(p);
}
