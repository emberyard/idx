import type { FileList, FileNode, FsChange } from '../host/rpc';

/** Directory a change sits in. `''` means the project root listing. */
export function dirOf(path: string): string {
  const i = path.lastIndexOf('/');
  return i < 0 ? '' : path.slice(0, i);
}

function nameOf(path: string): string {
  const i = path.lastIndexOf('/');
  return i < 0 ? path : path.slice(i + 1);
}

/** Split one `files.changed` batch into root rows and the folders whose own listing should refresh. */
export function splitChanges(changes: readonly FsChange[]): { root: FsChange[]; dirs: string[] } {
  const root: FsChange[] = [];
  const dirs = new Set<string>();
  for (const c of changes) {
    const d = dirOf(c.path);
    if (d === '') root.push(c);
    else dirs.add(d);
  }
  return { root, dirs: [...dirs] };
}

/**
 * Patch a root listing in place. Returns null when a change is not a root row (the caller should re-list).
 * `change` does not add or remove a row. New names go at the end; the host's order of untouched rows stays.
 */
export function applyRootChanges(nodes: readonly FileNode[], changes: readonly FsChange[]): FileList | null {
  let next: FileNode[] = [...nodes];
  for (const c of changes) {
    if (dirOf(c.path) !== '') return null;
    if (c.type === 'change') continue;
    if (c.type === 'unlink' || c.type === 'unlinkDir') {
      next = next.filter((n) => n.path !== c.path);
      continue;
    }
    if (next.some((n) => n.path === c.path)) continue;
    next = [...next, { name: nameOf(c.path), path: c.path, kind: c.type === 'addDir' ? 'dir' : 'file', ...(c.ignored ? { ignored: true } : {}) }];
  }
  const out = next as FileList;
  const mark = (nodes as FileList).truncated;
  if (mark) out.truncated = mark;
  return out;
}
