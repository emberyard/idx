import { FILE_EXTENSIONS, FILE_NAMES, FOLDER_NAMES, FOLDER_NAMES_OPEN } from './fileIconMap.generated';

/** ticket 1777: the bundled Material Icon Theme subset (MIT; licence beside the files and in Third-party notices), by icon name. */
const urls = import.meta.glob<string>('../assets/file-icons/material/*.svg', { query: '?url', import: 'default', eager: true });
const byName: Record<string, string> = Object.fromEntries(Object.entries(urls).map(([p, u]) => [p.slice(p.lastIndexOf('/') + 1, -4), u]));

export const GENERIC_FILE_ICON = 'file';
export const GENERIC_FOLDER_ICON = 'folder';
export const GENERIC_FOLDER_OPEN_ICON = 'folder-open';

/**
 * The icon name for a row: a known whole name first (package.json, Dockerfile), then the longest known extension (`a.d.ts` tries `d.ts`,
 * then `ts`), then the generic file. A folder uses its name's icon, its open variant when expanded, else the generic folder.
 */
export function fileIconName(name: string, dir = false, open = false): string {
  const n = name.toLowerCase();
  if (dir) {
    const own = open ? FOLDER_NAMES_OPEN[n] : FOLDER_NAMES[n];
    return own ?? (open ? GENERIC_FOLDER_OPEN_ICON : GENERIC_FOLDER_ICON);
  }
  const whole = FILE_NAMES[n];
  if (whole) return whole;
  if (n.startsWith('.env')) return 'tune';
  for (let i = n.indexOf('.'); i >= 0; i = n.indexOf('.', i + 1)) {
    const hit = FILE_EXTENSIONS[n.slice(i + 1)];
    if (hit) return hit;
  }
  return GENERIC_FILE_ICON;
}

/** The bundled SVG's URL for an icon name; the generic file icon when the name is not bundled. */
export const fileIconUrl = (icon: string): string => byName[icon] ?? byName[GENERIC_FILE_ICON] ?? '';
