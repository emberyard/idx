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
