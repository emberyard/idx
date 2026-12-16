import {
  FILE_EXTENSIONS, FILE_ICON_THEME, FILE_NAMES, FOLDER_NAMES, FOLDER_NAMES_WRAPPED,
  LIGHT_FILE_EXTENSIONS, LIGHT_FILE_NAMES, LIGHT_FOLDER_NAMES, LIGHT_FOLDER_NAMES_WRAPPED,
} from './fileIconMap.generated';

/**
 * ticket 1794: the whole Material Icon Theme (MIT; licence beside the files and in Third-party notices), by icon name. The files are
 * emitted as separate assets (`no-inline`), so the bundle holds only this name -> URL table and an icon is fetched when an image shows it.
 */
const urls = import.meta.glob<string>('../assets/file-icons/material/*.svg', { query: '?url&no-inline', import: 'default', eager: true });
const byName: Record<string, string> = Object.fromEntries(Object.entries(urls).map(([p, u]) => [p.slice(p.lastIndexOf('/') + 1, -4), u]));

export const GENERIC_FILE_ICON = FILE_ICON_THEME.generic.file;
export const GENERIC_FOLDER_ICON = FILE_ICON_THEME.generic.folder;
export const GENERIC_FOLDER_OPEN_ICON = FILE_ICON_THEME.generic.folderOpen;

/** The open icon of a folder icon: `folder-src` -> `folder-src-open`, `folder-jinja_light` -> `folder-jinja-open_light`. */
const openOf = (icon: string): string => (icon.endsWith('_light') ? `${icon.slice(0, -6)}-open_light` : `${icon}-open`);

const WRAPPER = /^(?:__(.+)__|[._-](.+))$/;
const wrappedSets = new WeakMap<readonly string[], ReadonlySet<string>>();
const setOf = (list: readonly string[]): ReadonlySet<string> => {
  let s = wrappedSets.get(list);
  if (!s) { s = new Set(list); wrappedSets.set(list, s); }
  return s;
};

const own = (map: Readonly<Record<string, string>>, key: string): string | undefined => (Object.hasOwn(map, key) ? map[key] : undefined);

/** A folder's closed icon: its exact name (`github/workflows` for a two-part key), else its name without a `.`, `_`, `-` or `__x__` wrapper. */
function folderIcon(names: Readonly<Record<string, string>>, wrapped: readonly string[], parts: string[]): string | undefined {
  const base = parts[parts.length - 1] ?? '';
  const pair = parts.length > 1 ? `${parts[parts.length - 2]}/${base}` : '';
  const direct = (k: string): string | undefined => own(names, k);
  const viaWrapper = (k: string): string | undefined => {
    const m = WRAPPER.exec(k);
    const b = m ? (m[1] ?? m[2]) : undefined;
    return b && setOf(wrapped).has(b) ? own(names, b) : undefined;
  };
  return (pair && (direct(pair) ?? viaWrapper(pair))) || direct(base) || viaWrapper(base);
}

function fileIcon(names: Readonly<Record<string, string>>, exts: Readonly<Record<string, string>>, parts: string[]): string | undefined {
  const base = parts[parts.length - 1] ?? '';
  const pair = parts.length > 1 ? `${parts[parts.length - 2]}/${base}` : '';
  const whole = (pair && own(names, pair)) || own(names, base);
  if (whole) return whole;
  // Compound extensions, longest first: `a.d.ts` tries `d.ts`, then `ts`.
  for (let i = base.indexOf('.'); i >= 0; i = base.indexOf('.', i + 1)) {
    const hit = own(exts, base.slice(i + 1));
    if (hit) return hit;
  }
  return undefined;
}

const partsOf = (path: string): string[] => path.toLowerCase().split('/').filter(Boolean);

/**
 * The icon name for a row (VS Code Material theme rules, case-insensitive): a known whole name first (package.json, CLAUDE.md, a
 * `.claude` folder), then the longest known extension, then the generic file. A folder uses its name's icon, the open variant while
 * expanded, else the generic folder. `name` may be a path: its last two parts are tried for the theme's `dir/name` keys.
 */
export function fileIconName(name: string, dir = false, open = false): string {
  const parts = partsOf(name);
  if (dir) {
    const closed = folderIcon(FOLDER_NAMES, FOLDER_NAMES_WRAPPED, parts);
    return closed ? (open ? openOf(closed) : closed) : open ? GENERIC_FOLDER_OPEN_ICON : GENERIC_FOLDER_ICON;
  }
  return fileIcon(FILE_NAMES, FILE_EXTENSIONS, parts) ?? GENERIC_FILE_ICON;
}

/** The theme's light-background variant of a row's icon, or null when upstream has none (the plain icon is used in both themes). */
export function fileIconLightName(name: string, dir = false, open = false): string | null {
  const parts = partsOf(name);
  if (dir) {
    const closed = folderIcon(LIGHT_FOLDER_NAMES, LIGHT_FOLDER_NAMES_WRAPPED, parts);
    return closed ? (open ? openOf(closed) : closed) : null;
  }
  return fileIcon(LIGHT_FILE_NAMES, LIGHT_FILE_EXTENSIONS, parts) ?? null;
}

/** The bundled SVG's URL for an icon name; the generic file icon when the name is not bundled. */
export const fileIconUrl = (icon: string): string => byName[icon] ?? byName[GENERIC_FILE_ICON] ?? '';
