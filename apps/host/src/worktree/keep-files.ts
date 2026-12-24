import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, renameSync, rmdirSync, type Stats } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import { cloneFile } from './copy-seed.js';

const W = WORKTREE_TASK;

/**
 * ticket 1968: removing a copy never removes a file git does not hold. What git ignores is moved (a rename, so size does not matter) to
 * `<data>/copy-keep/<copy>/<time>/` and moved back when the copy is made again. Installs and caches that a command rebuilds are not kept.
 */

export type KeepGit = (cwd: string, args: readonly string[]) => Promise<string>;

const REBUILT = new Set<string>(W.rebuiltNames);

/** `git status --porcelain -z --no-renames` with the names exactly as they are on disk (no quoting, directories end in `/`). */
export async function statusZ(git: KeepGit, cwd: string, extra: readonly string[] = []): Promise<{ xy: string; path: string }[]> {
  const out = await git(cwd, ['status', '--porcelain', '-z', '--no-renames', ...extra]);
  return out.split('\0').filter((r) => r.length > 3).map((r) => ({ xy: r.slice(0, 2), path: r.slice(3) }));
}

/** The keep folder of one copy. Keyed by the copy's own folder, so chats that share a copy share it. */
export function keptDir(root: string, copyPath: string): string {
  return join(root, W.keepFolder, relative(root, copyPath).split(sep).join('__'));
}

function statOf(path: string): Stats | null {
  try { return lstatSync(path); } catch (e) {
    if ((e as { code?: string }).code === 'ENOENT') return null;
    throw e;
  }
}

/** A repository inside the copy that git does not ignore: the copy's branch holds a pointer to it, never its files. */
async function ownGit(dir: string, rel: string, ignored: ReadonlySet<string>): Promise<string | null> {
  for (const e of await readdir(rel ? join(dir, rel) : dir, { withFileTypes: true })) {
    if (e.name === '.git') { if (rel) return rel; continue; }
    const child = rel ? `${rel}/${e.name}` : e.name;
    if (!e.isDirectory() || REBUILT.has(e.name) || ignored.has(child)) continue;
    const found = await ownGit(dir, child, ignored);
    if (found) return found;
  }
  return null;
}

/**
 * Call after the copy's work is committed and right before `git worktree remove`. Throws when something cannot be kept, with the copy left
 * whole. The answer moves everything back, for a removal that then fails.
 */
export async function keepUnheld(git: KeepGit, root: string, copyPath: string): Promise<() => void> {
  const batch = join(keptDir(root, copyPath), `${Date.now()}-${randomUUID().slice(0, 8)}`);
  const moved: string[] = [];
  const back = (): void => {
    for (const rel of moved.splice(0).reverse()) renameSync(join(batch, rel), join(copyPath, rel));
  };
  const entries = await statusZ(git, copyPath, ['--ignored', '--untracked-files=normal']);
  const ignored = entries.filter((e) => e.xy === '!!').map((e) => e.path.replace(/\/+$/, ''));
  const nested = await ownGit(copyPath, '', new Set(ignored));
  if (nested) throw new Error(W.copy.ownGit(nested));
  // Commits made off any branch would be dropped with the copy: give them a name git holds.
  if ((await git(copyPath, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim() === 'HEAD') {
    const sha = (await git(copyPath, ['rev-parse', 'HEAD'])).trim();
    await git(copyPath, ['update-ref', `refs/idx-kept/${sha}`, sha]);
  }
  // Files git was told not to look at (assume-unchanged, skip-worktree): their edits are on no branch.
  const hidden = (await git(copyPath, ['ls-files', '-v', '-z'])).split('\0').filter((r) => r.length > 2 && (r[0] === 'S' || r[0] !== r[0]!.toUpperCase())).map((r) => r.slice(2));
  try {
    for (const rel of hidden) {
      if (statOf(join(copyPath, rel))?.isFile()) cloneFile(join(copyPath, rel), join(batch, rel));
    }
    for (const rel of ignored) {
      if (REBUILT.has(rel.split('/').pop()!) || !statOf(join(copyPath, rel))) continue;
      mkdirSync(dirname(join(batch, rel)), { recursive: true });
      renameSync(join(copyPath, rel), join(batch, rel));
      moved.push(rel);
    }
  } catch (e) {
    back();
    throw new Error(`${W.copy.keepFailed} ${(e as Error).message}`);
  }
  return back;
}

/** Moves `from` into `to`. A name that is already there is left where it is kept: nothing is overwritten. */
function moveInto(from: string, to: string): void {
  for (const name of readdirSync(from)) {
    const src = join(from, name);
    const dst = join(to, name);
    const there = statOf(dst);
    if (!there) renameSync(src, dst);
    else if (there.isDirectory() && statOf(src)!.isDirectory()) moveInto(src, dst);
  }
  try { rmdirSync(from); } catch { /* something stayed: it is kept */ }
}

/** After the copy is made again: the kept files go back, the newest first. False when nothing was kept for it. */
export function restoreKept(root: string, copyPath: string): boolean {
  const dir = keptDir(root, copyPath);
  if (!statOf(dir)) return false;
  for (const batch of readdirSync(dir).sort().reverse()) moveInto(join(dir, batch), copyPath);
  try { rmdirSync(dir); } catch { /* something stayed: it is kept */ }
  return true;
}
