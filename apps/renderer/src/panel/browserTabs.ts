import { pathOfFileUrl } from './addressInfo';

/** The least a tab needs for naming and closing (the panel's BrowserTab has more). */
export interface TabLike { id: string; url: string; title: string; active?: boolean; error?: { url: string } | null }

/** A tab's address: the page it shows, or the one it failed on. Shared with the Reports list (reportsModel.ts, ticket 658). */
export const addressOf = (t: Pick<TabLike, 'url' | 'error'>): string => t.error?.url ?? t.url;

/** ticket 657: a local file (a report an agent wrote), as opposed to a site. */
export const isFileTab = (t: TabLike): boolean => /^file:/i.test(addressOf(t));

/** The file's name ("report.html"), or null for a site. */
export function fileNameOf(url: string): string | null {
  const p = pathOfFileUrl(url);
  return p ? (p.split('/').filter(Boolean).at(-1) ?? null) : null;
}

/**
 * ticket 657: where a file lives, short: relative to the project folder when inside it ("research/swap-test/"), else with
 * the home folder as "~". Ends with "/" ("" for a file at the project root). Null for a site.
 */
export function folderOf(url: string, projectPath: string | null, home: string | null = null): string | null {
  const p = pathOfFileUrl(url);
  if (!p) return null;
  const dir = p.slice(0, p.lastIndexOf('/') + 1);
  const root = projectPath ? projectPath.replace(/\/+$/, '') + '/' : null;
  if (root && dir.startsWith(root)) return dir.slice(root.length);
  const h = home ? home.replace(/\/+$/, '') + '/' : null;
  if (h && dir.startsWith(h)) return `~/${dir.slice(h.length)}`;
  return dir;
}

/** A tab's name: its page title, else the file's name, else the site without its scheme, else "New tab". */
export function tabLabel(t: TabLike, newTab: string): string {
  if (t.title) return t.title;
  const a = addressOf(t);
  return fileNameOf(a) ?? (a ? a.replace(/^https?:\/\//, '').replace(/\/$/, '') : newTab);
}

/** The quiet second line of a tab in the picker: a file's folder and name, a site's host and path. */
export function tabDetail(t: TabLike, projectPath: string | null, home: string | null = null): string {
  const a = addressOf(t);
  const name = fileNameOf(a);
  if (name !== null) return `${folderOf(a, projectPath, home) ?? ''}${name}`;
  return a.replace(/^https?:\/\//, '');
}

export type CloseMany = 'others' | 'right' | 'all';

/** ticket 657: which tabs a "close many" closes, in strip order. `pivot` = the tab the menu was opened on. */
export function tabsToClose<T extends { id: string }>(tabs: readonly T[], pivot: string, which: CloseMany): T[] {
  const at = tabs.findIndex((t) => t.id === pivot);
  if (which === 'all') return [...tabs];
  if (at < 0) return [];
  if (which === 'others') return tabs.filter((t) => t.id !== pivot);
  return tabs.slice(at + 1);
}

/**
 * Case-insensitive match of every word of `query` against a tab's name and its short address (a file's path inside the
 * project, a site's host and path): the folders every report shares (the project's own path) never match everything.
 */
export function matchesTab(t: TabLike, query: string, newTab: string, projectPath: string | null = null): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = `${tabLabel(t, newTab)} ${tabDetail(t, projectPath)}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}
