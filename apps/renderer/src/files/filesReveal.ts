import { create } from 'zustand';
import { foldMemory } from '../store/foldMemory';
import { filesFoldScope } from '../panel/filesFoldScope';

/** `a/b/c` -> `a`, `a/b`, `a/b/c`: the folders to open so `c` shows in the tree. */
export const ancestorsOf = (dir: string): string[] => (dir === '' ? [] : dir.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/')));
/** The folder a project-relative path sits in (`''` at the top). */
export const dirOf = (path: string): string => path.split('/').slice(0, -1).join('/');

/**
 * Ticket 1784: the file the Files tree should show as "the open one": its folders are opened (remembered, like any fold) and its row is
 * marked and brought into view. Set by anything that opens a file (the one opener, `openFile.ts`) and by "Reveal in Files". The tree reads it
 * whenever it is on screen, so a file opened in Details while the Files tab was closed is found there later. Nothing here opens a preview.
 */
export const useFilesReveal = create<{ at: { projectId: string; path: string; dir: boolean; nonce: number } | null }>(() => ({ at: null }));

/** Open the folders above `path` (and `path` itself when it is a folder) and ask the tree to mark it. */
export function revealInTree(projectId: string, path: string, dir = false): void {
  foldMemory.setMany(filesFoldScope(projectId), ancestorsOf(dir ? path : dirOf(path)), true);
  useFilesReveal.setState((s) => ({ at: { projectId, path, dir, nonce: (s.at?.nonce ?? 0) + 1 } }));
}
