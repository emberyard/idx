import { REVIEW } from '@idx/protocol/config-review';
import { lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

/**
 * IDX-1166 lane B: the one place that decides whether a path from the window may be read or written. Everything the review
 * code touches on the owner's disk goes through `folderPath` (a relative path from the window) or `insideFolder` (an absolute
 * path the host itself recorded, such as a turn copy's manifest). Refused, never "fixed":
 * - an absolute path, a drive letter, a `..` segment anywhere (also in a rename's old path), a NUL byte;
 * - a path whose real location (symlinks resolved on every directory above it) is outside the folder;
 * - a path that is itself a symbolic link (a write would follow it, a delete would hit the link, neither is the file the owner sees).
 */

export class PathRefused extends Error {
  constructor(readonly code: 'empty' | 'absolute' | 'traversal' | 'outside' | 'symlink', message: string) {
    super(message);
    this.name = 'PathRefused';
  }
}

/** The folder with symlinks resolved (a folder that is itself a link is fine: it is where the chat works). */
export function realFolder(root: string): string {
  try { return realpathSync(resolve(root)); } catch { return resolve(root); }
}

const within = (root: string, abs: string): boolean => {
  const rel = relative(root, abs);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

/** The deepest directory above `abs` that exists, resolved, and the part of the path below it that does not exist yet. */
function realAncestor(abs: string): { real: string; rest: string } {
  let dir = dirname(abs);
  for (let i = 0; i < REVIEW.host.maxAncestorWalk; i++) {
    try { return { real: realpathSync(dir), rest: relative(dir, abs) }; } catch { /* not there yet: look one level up */ }
    const up = dirname(dir);
    if (up === dir) return { real: dir, rest: relative(dir, abs) };
    dir = up;
  }
  return { real: dir, rest: relative(dir, abs) };
}

/** `abs` (already absolute) must be a file inside `root` by its real location, and not a symbolic link. Returns the path to use. */
export function insideFolder(root: string, abs: string): string {
  const base = realFolder(root);
  const { real, rest } = realAncestor(abs);
  const target = join(real, rest);
  if (!within(base, target)) throw new PathRefused('outside', 'That file is not inside this chat\'s folder');
  // Every part below the resolved ancestor is checked as it is: a (dangling) link in the middle is never followed, and the file itself is not a link.
  let cur = real;
  for (const seg of rest.split(sep)) {
    if (seg === '') continue;
    cur = join(cur, seg);
    try {
      if (lstatSync(cur).isSymbolicLink()) throw new PathRefused('symlink', 'That file is a symbolic link; IDX does not change it');
    } catch (err) {
      if (err instanceof PathRefused) throw err;
      break; // does not exist (yet): what lies below it does not either
    }
  }
  return target;
}

/** A path from the window, relative to the chat's folder: returns the relative form (as the review lists show it) and the safe absolute one. */
export function folderPath(root: string, input: string): { rel: string; abs: string } {
  if (typeof input !== 'string' || input === '') throw new PathRefused('empty', 'No file named');
  if (input.includes('\0')) throw new PathRefused('traversal', 'That path is not allowed');
  const base = realFolder(root);
  let rel = input;
  if (isAbsolute(input) || /^[A-Za-z]:[\\/]/.test(input)) {
    // The window may send an absolute path to a file in the folder (the Diff panel did); one outside it is refused.
    const asRel = relative(base, resolve(input));
    const asRelOriginal = relative(resolve(root), resolve(input));
    const chosen = within(base, resolve(input)) ? asRel : within(resolve(root), resolve(input)) ? asRelOriginal : null;
    if (chosen === null) throw new PathRefused('absolute', 'That file is not inside this chat\'s folder');
    rel = chosen;
  }
  if (rel.split(/[\\/]/).some((seg) => seg === '..')) throw new PathRefused('traversal', 'That path leaves this chat\'s folder');
  const abs = insideFolder(base, join(base, rel));
  return { rel: relative(base, abs).split(sep).join('/'), abs };
}

/** `folderPath` that answers null instead of throwing (for filters). */
export function tryFolderPath(root: string, input: string): { rel: string; abs: string } | null {
  try { return folderPath(root, input); } catch { return null; }
}
