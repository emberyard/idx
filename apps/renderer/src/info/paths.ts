import { CHAT_INFO } from '#config';
import { projectRelative } from './infoModel';

/** A home folder in a path, as `~`: the owner's name never shows. */
export const homeShort = (path: string): string => path.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, '~');

export interface ShownPath {
  /** What the row says: the path from the project folder, or (outside the project) the file name only. */
  name: string;
  /** Quiet hover text: for a file outside the project, its folder (home shown as `~`). */
  hover: string | undefined;
}

/** A path inside the project reads from the project folder; one outside shows its file name, with the folder in the hover. Never a whole home path. */
export function shownPath(path: string, root: string): ShownPath {
  const rel = projectRelative(path, root);
  if (rel !== path || !/^(?:\/|~)/.test(path)) return { name: rel, hover: undefined };
  const at = path.lastIndexOf('/');
  const name = path.slice(at + 1) || path;
  const folder = homeShort(path.slice(0, Math.max(at, 1)));
  return { name, hover: CHAT_INFO.outputsTab.outside(folder) };
}
