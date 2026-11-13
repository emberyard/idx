import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { z } from 'zod';
import { BROWSER_REPORTS } from '@idx/protocol/config';
import { IPC_LIMITS } from '@idx/protocol/config-desktop';
import type { BrowserReport, BrowserTabsEvent } from '../../shared/bridge';
import type { Log } from '../log';

/**
 * IDX-658 (IDX-523 option B): the Browser panel's Reports list, per project. A local HTML file the project opens in its Browser
 * becomes a report (once, keyed by path). Main keeps each report's title (read from the file's <title>) and its change time
 * fresh by polling one stat per file, and tells the project's window when either changes. Nothing here touches the tabs:
 * the panel decides what "changed since it loaded" means from the tab's loadedAt.
 */

export interface SavedReport { path: string; title: string; mtime: number; addedAt: number }
export type SavedReports = Record<string, SavedReport[]>;

export interface ReportsDeps {
  /** Change time (epoch ms) of a file; null when it is gone or unreadable. */
  stat(path: string): number | null;
  /** The first `bytes` of a file as text; null when unreadable. */
  readHead(path: string, bytes: number): string | null;
  emit(projectId: string, reports: BrowserReport[]): void;
  persist?(state: SavedReports): void;
  saved?: SavedReports;
  now(): number;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', middot: '·' };

/** The text of the first <title> in an HTML head, entities decoded and spaces collapsed; '' when there is none. */
export function titleOf(html: string): string {
  const m = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html);
  if (!m) return '';
  const text = m[1]!
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => safeChar(Number(`0x${h}`)))
    .replace(/&#(\d+);/g, (_, d: string) => safeChar(Number(d)))
    .replace(/&([a-z]+);/gi, (all, n: string) => ENTITIES[n.toLowerCase()] ?? all)
    .replace(/\s+/g, ' ')
    .trim();
  return text.slice(0, BROWSER_REPORTS.titleMaxChars);
}
/** A numeric entity's character; '' for a code point that does not exist. */
const safeChar = (code: number): string => { try { return code > 0 ? String.fromCodePoint(code) : ''; } catch { return ''; } };

/** The local path of a report address (a file: URL ending in .html / .htm, query and fragment ignored); null otherwise. */
export function reportPathOf(url: string): string | null {
  if (!/^file:/i.test(url)) return null;
  let path: string;
  try { path = fileURLToPath(new URL(url).href.replace(/[?#].*$/, '')); } catch { return null; }
  const lower = path.toLowerCase();
  return BROWSER_REPORTS.extensions.some((e) => lower.endsWith(e)) ? path : null;
}

export class ReportsStore {
  private readonly lists = new Map<string, SavedReport[]>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly d: ReportsDeps) {
    for (const [projectId, list] of Object.entries(d.saved ?? {})) this.lists.set(projectId, list.slice(0, BROWSER_REPORTS.maxPerProject));
  }

  /** Every tabs event: file tabs that are reports join their project's list (an existing one is refreshed). */
  noteTabs(e: Pick<BrowserTabsEvent, 'projectId' | 'tabs'>): void {
    let changed = false;
    for (const t of e.tabs) {
      const path = reportPathOf(t.error?.url ?? t.url);
      if (path && this.add(e.projectId, path)) changed = true;
    }
    if (changed) this.changed(e.projectId);
  }

  list(projectId: string): BrowserReport[] {
    return (this.lists.get(projectId) ?? []).map((r) => ({ path: r.path, url: pathToFileURL(r.path).href, title: r.title, mtime: r.mtime, gone: r.mtime === 0 }));
  }

  /** "Remove from list": the file stays on disk. */
  remove(projectId: string, path: string): void {
    const list = this.lists.get(projectId);
    if (!list?.some((r) => r.path === path)) return;
    this.lists.set(projectId, list.filter((r) => r.path !== path));
    this.changed(projectId);
  }

  destroyProject(projectId: string): void {
    if (!this.lists.delete(projectId)) return;
    this.persist();
  }

  /** One pass: re-stat every listed file; a changed one has its title re-read. Emits per project that changed. */
  poll(): void {
    for (const [projectId, list] of this.lists) {
      try {
        let changed = false;
        for (const r of list) {
          const mtime = this.d.stat(r.path) ?? 0;
          if (mtime === r.mtime) continue;
          r.mtime = mtime;
          if (mtime !== 0) r.title = this.readTitle(r.path) || r.title;
          changed = true;
        }
        if (changed) this.changed(projectId);
      } catch {
        // One listener throwing must not skip the other projects or kill the interval.
      }
    }
  }

  start(intervalMs: number = BROWSER_REPORTS.pollMs): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.poll(), intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  snapshot(): SavedReports {
    const out: SavedReports = {};
    for (const [projectId, list] of this.lists) if (list.length > 0) out[projectId] = list.map((r) => ({ ...r }));
    return out;
  }

  private add(projectId: string, path: string): boolean {
    const list = this.lists.get(projectId) ?? [];
    if (list.some((r) => r.path === path)) return false;
    const mtime = this.d.stat(path) ?? 0;
    const next = [{ path, title: mtime ? this.readTitle(path) : '', mtime, addedAt: this.d.now() }, ...list];
    // Over the cap: the report whose file changed longest ago goes.
    if (next.length > BROWSER_REPORTS.maxPerProject) {
      next.sort((a, b) => b.mtime - a.mtime || b.addedAt - a.addedAt);
      next.length = BROWSER_REPORTS.maxPerProject;
    }
    this.lists.set(projectId, next);
    return true;
  }

  private readTitle(path: string): string {
    const head = this.d.readHead(path, BROWSER_REPORTS.titleReadBytes);
    return head === null ? '' : titleOf(head);
  }

  private changed(projectId: string): void {
    this.d.emit(projectId, this.list(projectId));
    this.persist();
  }

  private persist(): void { this.d.persist?.(this.snapshot()); }
}

const SavedReportSchema = z.object({
  path: z.string().min(1).max(IPC_LIMITS.pathChars),
  title: z.string().max(BROWSER_REPORTS.titleMaxChars).catch(''),
  mtime: z.number().min(0).catch(0),
  addedAt: z.number().min(0).catch(0),
});
const SavedReportsSchema = z.record(z.string().max(IPC_LIMITS.idChars), z.array(SavedReportSchema).max(BROWSER_REPORTS.maxPerProject));

/** A missing or bad file restores an empty list (never a crash). */
export function readReportsState(file: string, log: Log): SavedReports {
  let raw: string;
  try { raw = readFileSync(file, 'utf8'); } catch { return {}; }
  try {
    const parsed = SavedReportsSchema.safeParse(JSON.parse(raw));
    if (parsed.success) return parsed.data;
    log('warn', `browser reports ignored: ${parsed.error.issues.length} invalid field(s)`);
  } catch (err) { log('warn', `browser reports unreadable: ${String(err)}`); }
  return {};
}

/** Atomic write (temp file + rename). */
export function writeReportsState(file: string, state: SavedReports, log: Log): void {
  try {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(state));
    renameSync(tmp, file);
  } catch (err) { log('warn', `browser reports not saved: ${String(err)}`); }
}
