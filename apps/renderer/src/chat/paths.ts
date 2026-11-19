/** macOS links /tmp, /var and /etc into /private; the CLI reports the resolved path, the project keeps the short one. */
const unprivate = (p: string): string => p.replace(/^\/private(?=\/(?:tmp|var|etc)\/)/, '');
const trimSlash = (p: string): string => p.replace(/\/+$/, '');

/** A file path as the user thinks of it: relative to the project when it is inside it, unchanged otherwise. */
export function projectRelative(root: string, path: string): string {
  if (!path.startsWith('/')) return path.replace(/^\.\//, '');
  if (!root) return path;
  const base = `${trimSlash(unprivate(root))}/`;
  const abs = unprivate(path);
  return abs.startsWith(base) ? abs.slice(base.length) : path;
}

/** Ticket 505: is this absolute path inside the project folder? (A relative path is the project's own.) */
export function isInsideProject(root: string, path: string): boolean {
  return projectRelative(root, path) !== path || !path.startsWith('/');
}

/** ticket 632: the user's home folder shown as `~` (macOS and Linux homes; the renderer has no other way to know it). */
export const tildePath = (p: string): string => p.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, '~');

/**
 * ticket 632, IDX-1223: a folder beside a file name. Three parts or fewer stay whole.
 * A longer path keeps the last two folders (`apps/renderer/src/chat` -> `src/chat`), a readable parent, never `apps/…/chat`.
 * `elide` stays in the signature so callers that still pass the ellipsis token do not change.
 */
export function shortFolder(dir: string, elide: string): string {
  void elide;
  const parts = dir.split('/').filter((x, i) => x !== '' || i === 0);
  if (parts.length <= 3) return dir;
  return parts.slice(-2).join('/');
}

/** ticket 632: a changed file as a row reads it: the file name first, then its folder (home as `~`, long folders cut in the middle). */
export function fileParts(rel: string, elide: string): { name: string; dir: string } {
  const shown = tildePath(rel);
  const i = shown.lastIndexOf('/');
  if (i < 0) return { name: shown, dir: '' };
  const dir = shown.slice(0, i);
  return { name: shown.slice(i + 1), dir: shortFolder(dir === '' ? '/' : dir, elide) };
}
