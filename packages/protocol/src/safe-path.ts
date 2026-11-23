import { lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { REVIEW } from './config-review.js';

/**
 * IDX-1166 lane B, shared since IDX-1366: the one rule for "is this path inside that folder". The host's review code
 * (`apps/host/src/review/safe-path.ts`) and the agents' own file requests (Gemini's ACP `fs/write_text_file`) both use it, so
 * a symlink, a `..` or a dangling link is judged the same way everywhere. Node only (it reads the disk).
 */

/** The folder with symlinks resolved (a folder that is itself a link is fine: it is where the chat works). */
export function realFolder(root: string): string {
  try { return realpathSync(resolve(root)); } catch { return resolve(root); }
}

/** `abs` is strictly below `root` (both already resolved). */
export const within = (root: string, abs: string): boolean => {
  const rel = relative(root, abs);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

/** The deepest directory above `abs` that exists, resolved, and the part of the path below it that does not exist yet. */
export function realAncestor(abs: string): { real: string; rest: string } {
  let dir = dirname(abs);
  for (let i = 0; i < REVIEW.host.maxAncestorWalk; i++) {
    try { return { real: realpathSync(dir), rest: relative(dir, abs) }; } catch { /* not there yet: look one level up */ }
    const up = dirname(dir);
    if (up === dir) return { real: dir, rest: relative(dir, abs) };
    dir = up;
  }
  return { real: dir, rest: relative(dir, abs) };
}

/** The first part of `rest` below `real` that is a symbolic link (a dangling one: a write would follow it), or null. */
export function linkBelow(real: string, rest: string): string | null {
  let cur = real;
  for (const seg of rest.split(sep)) {
    if (seg === '') continue;
    cur = join(cur, seg);
    try {
      if (lstatSync(cur).isSymbolicLink()) return cur;
    } catch {
      return null; // does not exist (yet): what lies below it does not either
    }
  }
  return null;
}

/**
 * IDX-1366: where an agent's file request really lands, if that is inside one of `roots`; else null. Unlike the review rule
 * a file that is itself a link is fine when its target is inside (CLAUDE.md -> AGENTS.md); a link that leads out, a dangling
 * link (the write would create its target wherever it points), `..`, a relative path or a NUL byte are refused.
 */
export function agentPathInside(roots: readonly string[], abs: string): string | null {
  if (typeof abs !== 'string' || abs === '' || abs.includes('\0') || !isAbsolute(abs)) return null;
  // A root is resolved like the target: through its deepest existing folder, so `/tmp/x` (missing) and `/private/tmp/x/f` agree.
  const realRoot = (r: string): string => {
    try { return realpathSync(resolve(r)); } catch { const { real, rest } = realAncestor(resolve(r)); return join(real, rest); }
  };
  const bases = roots.filter((r) => typeof r === 'string' && r !== '' && isAbsolute(r)).map(realRoot);
  if (bases.length === 0) return null;
  let target: string;
  try {
    target = realpathSync(abs);
  } catch {
    const { real, rest } = realAncestor(resolve(abs));
    if (linkBelow(real, rest) !== null) return null;
    target = join(real, rest);
  }
  return bases.some((b) => within(b, target)) ? target : null;
}

/** IDX-1366: an id an agent CLI or the window hands us (session, conversation) before it becomes a folder or file name. */
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
export const isSafeId = (id: unknown): id is string => typeof id === 'string' && SAFE_ID.test(id);

/** IDX-1366: one directory name another program wrote (a registry slug, a listing): never `.`/`..`, a separator, a NUL or overlong. */
export const isSafeSegment = (s: unknown): s is string =>
  typeof s === 'string' && s.length > 0 && s.length <= 255 && s !== '.' && s !== '..' && !/[/\\\0]/.test(s);

/** `join(root, ...parts)` only when the result is still strictly below `root` (by name; no disk access), else null. */
export function joinInside(root: string, ...parts: string[]): string | null {
  const base = resolve(root);
  const full = resolve(base, ...parts);
  return within(base, full) ? full : null;
}
