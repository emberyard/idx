import { BROWSER_REPORTS } from '#config';
import type { BrowserReport, BrowserTab } from '../host/preload';
import { pathOfFileUrl } from './addressInfo';

/**
 * ticket 658 (ticket 523, option B): the Browser panel's Reports list, pure parts. A report is a local HTML file (file: URL ending in
 * .html / .htm). Every other tab is a site and stays in the tab row.
 */

type TabAddress = Pick<BrowserTab, 'url'> & { error?: { url: string } | null };
const addressOf = (t: TabAddress): string => t.error?.url ?? t.url;

/** A local HTML file's address (query and fragment ignored). */
export function isReportUrl(url: string): boolean {
  const p = pathOfFileUrl(url);
  if (!p) return false;
  const lower = p.toLowerCase();
  return BROWSER_REPORTS.extensions.some((e) => lower.endsWith(e));
}
export const isReportTab = (t: TabAddress): boolean => isReportUrl(addressOf(t));

/** The comparable form of an address: parsed and re-serialised, without a fragment (so `a.html#x` and `a.html` are one page). */
export function addressKey(url: string): string {
  try { const u = new URL(url); u.hash = ''; return u.href; } catch { return url; }
}

/**
 * The tab of this project already showing `url` (its address, or the one it failed on), else null. Shared helper: ticket 657
 * (phase A) makes main's openTab reuse a tab the same way, so a report opened from chat and one opened from this list land in
 * the same tab. Once both are on main, this stays as the panel's fast path (no new tab is ever asked for).
 */
export function tabForUrl<T extends TabAddress>(tabs: readonly T[], url: string): T | null {
  const key = addressKey(url);
  return tabs.find((t) => addressKey(addressOf(t)) === key) ?? null;
}

/** A report's name: its <title>, else the file's name. */
export function reportName(r: Pick<BrowserReport, 'title' | 'path'>): string {
  return r.title || r.path.split('/').filter(Boolean).at(-1) || r.path;
}

/** Where a report lives, short: relative to the project ('' = the project folder itself), else with the home folder as "~". */
export function reportFolder(path: string, projectPath: string | null): string {
  const dir = path.slice(0, path.lastIndexOf('/') + 1);
  const root = projectPath ? `${projectPath.replace(/\/+$/, '')}/` : null;
  if (root && dir.startsWith(root)) return dir.slice(root.length).replace(/\/$/, '');
  return dir.replace(/^\/Users\/[^/]+\//, '~/').replace(/\/$/, '') || '/';
}

/** Open in a tab and the file changed on disk after that tab loaded it (a gone file never counts). */
export function changedOnDisk(r: Pick<BrowserReport, 'mtime' | 'gone'>, tab: Pick<BrowserTab, 'loadedAt'> | null): boolean {
  return !!tab && !r.gone && tab.loadedAt !== null && r.mtime > tab.loadedAt + BROWSER_REPORTS.changedSlackMs;
}

export interface ReportGroup { folder: string; reports: BrowserReport[] }

/**
 * The list as shown: every word of `query` must match the name or the path (any case); newest change first; grouped by folder,
 * the group with the newest report first. Gone files sort last.
 */
export function groupReports(reports: readonly BrowserReport[], query: string, projectPath: string | null): ReportGroup[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = reports
    .filter((r) => { const hay = `${reportName(r)} ${r.path}`.toLowerCase(); return words.every((w) => hay.includes(w)); })
    .sort((a, b) => Number(a.gone) - Number(b.gone) || b.mtime - a.mtime);
  const groups = new Map<string, BrowserReport[]>();
  for (const r of hits) {
    const f = reportFolder(r.path, projectPath);
    groups.set(f, [...(groups.get(f) ?? []), r]);
  }
  return [...groups].map(([folder, list]) => ({ folder, reports: list }));
}

export type BrowserMode = 'reports' | 'sites';
