import { BROWSER_REPORTS } from '#config';
import { FileText, PanelLeftClose, PanelLeftOpen, Search, X } from 'lucide-react';
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { type BrowserReport, type BrowserTab, preload } from '../host/preload';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { useIdx } from '../store/context';
import { IconButton, Segmented, Tooltip } from '../ui';
import { type BrowserMode, changedOnDisk, groupReports, isReportTab, reportName, tabForUrl } from './reportsModel';

const COPY = BROWSER_REPORTS.copy;
const FOLD_KEY = (projectId: string): string => `idx.browserReports.open.${projectId}`;

/** ticket 658: the project's Reports list as main keeps it (live: a new report, a changed title or file time). */
export function useReports(projectId: string): BrowserReport[] {
  const [reports, setReports] = useState<BrowserReport[]>([]);
  useEffect(() => {
    let live = true;
    let pushed = false; // a live event is newer than the first fetch
    setReports([]);
    void preload().browser.reports(projectId).then((r) => { if (live && !pushed) setReports(r); });
    const off = preload().browser.onReports(projectId, (r) => { pushed = true; setReports(r); });
    return () => { live = false; off(); };
  }, [projectId]);
  return reports;
}

/** The list beside the page: open, or folded to a thin rail. Open by default on a wide panel; the user's choice is remembered per project. */
function useFold(projectId: string, host: React.RefObject<HTMLElement | null>): [boolean, (open: boolean) => void] {
  const read = (): boolean | null => { try { const v = localStorage.getItem(FOLD_KEY(projectId)); return v === null ? null : v === '1'; } catch { return null; } };
  const [chosen, setChosen] = useState<boolean | null>(read);
  const [wide, setWide] = useState(true);
  useEffect(() => setChosen(read()), [projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const panel = host.current?.closest<HTMLElement>('[data-testid=browser-view]');
    if (!panel) return;
    const measure = (): void => { const w = panel.getBoundingClientRect().width; if (w > 0) setWide(w >= BROWSER_REPORTS.openFromPanelPx); };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(panel);
    return () => ro.disconnect();
  }, [host]);
  const set = (open: boolean): void => { setChosen(open); try { localStorage.setItem(FOLD_KEY(projectId), open ? '1' : '0'); } catch { /* per-viewer convenience only */ } };
  return [chosen ?? wide, set];
}

interface ListProps {
  projectId: string;
  reports: BrowserReport[];
  tabs: BrowserTab[];
  activeId: string | null;
  onOpen(r: BrowserReport, reload: boolean): void;
  onRemove(r: BrowserReport): void;
}

/** ticket 658: Reports, one row per file: name from <title>, grouped by folder, newest first, searchable; a calm dot = changed on disk. */
function ReportsList({ projectId, reports, tabs, activeId, onOpen, onRemove }: ListProps) {
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useFold(projectId, root);
  const [query, setQuery] = useState('');
  useEffect(() => setQuery(''), [projectId]);
  const projectPath = useIdx((s) => s.projects[projectId]?.path ?? null);
  const groups = useMemo(() => groupReports(reports, query, projectPath), [reports, query, projectPath]);
  const tabOf = (r: BrowserReport): BrowserTab | null => tabForUrl(tabs, r.url);
  const changedCount = reports.filter((r) => changedOnDisk(r, tabOf(r))).length;
  const now = Date.now();

  if (!open) {
    return (
      <div ref={root} data-testid="browser-reports" data-folded="" className="flex w-reports-rail shrink-0 flex-col items-center gap-1 border-r border-border py-1">
        <Tooltip label={changedCount > 0 ? `${COPY.showList} · ${COPY.changedCount(changedCount)}` : COPY.showList}>
          <IconButton label={COPY.showList} size="sm" variant="ghost-muted" className="relative" onClick={() => setOpen(true)}>
            <PanelLeftOpen />
            {changedCount > 0 ? <span data-testid="reports-changed-any" className="absolute right-1 top-1 size-1.5 rounded-full bg-foreground"><span className="sr-only">{changedCount}</span></span> : null}
          </IconButton>
        </Tooltip>
      </div>
    );
  }
  return (
    <div ref={root} data-testid="browser-reports" className="flex w-reports-list shrink-0 flex-col border-r border-border">
      <div className="flex items-center gap-1 p-1.5">
        <label className="flex h-control-xs min-w-0 flex-1 items-center gap-1.5 rounded-md border border-field-border bg-background px-2 focus-within:ring-2 focus-within:ring-ring">
          <Search aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
          <input type="search" aria-label={COPY.search} placeholder={COPY.search} value={query} onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape' && query) { e.stopPropagation(); setQuery(''); } }}
            className="min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none" />
        </label>
        <Tooltip label={COPY.hideList}>
          <IconButton label={COPY.hideList} size="xs" variant="ghost-muted" onClick={() => setOpen(false)}><PanelLeftClose /></IconButton>
        </Tooltip>
      </div>
      <div role="list" aria-label={COPY.listLabel} className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
        {reports.length === 0 ? (
          <div className="px-1.5 py-3 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">{COPY.emptyTitle}</p>
            <p className="mt-1">{COPY.emptyBody}</p>
          </div>
        ) : groups.length === 0 ? (
          <p className="px-1.5 py-3 text-xs text-muted-foreground">{COPY.noMatch}</p>
        ) : groups.map((g) => (
          <div key={g.folder} role="group" aria-label={g.folder || COPY.projectRoot} className="mt-1.5 first:mt-0">
            <div data-report-folder={g.folder} title={g.folder || COPY.projectRoot} className="truncate px-1.5 pb-0.5 pt-1 text-xs text-muted-foreground">{g.folder || COPY.projectRoot}</div>
            {g.reports.map((r) => {
              const tab = tabOf(r);
              const changed = changedOnDisk(r, tab);
              const on = !!tab && tab.id === activeId;
              return (
                <div key={r.path} role="listitem" data-report={r.path} data-active={on ? '' : undefined} data-changed={changed ? '' : undefined}
                  className={cn('group flex h-control-sm items-center gap-1 rounded-md pr-0.5 text-xs', on ? 'bg-hover text-foreground' : 'text-muted-foreground hover:bg-hover hover:text-foreground')}>
                  <button type="button" aria-current={on ? 'page' : undefined} title={r.gone ? `${r.path} · ${COPY.gone}` : r.path} onClick={() => onOpen(r, changed)}
                    className="flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-md pl-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <FileText aria-hidden className="size-icon-sm shrink-0 opacity-70" />
                    <span className={cn('min-w-0 flex-1 truncate', r.gone && 'line-through opacity-60')}>{reportName(r)}</span>
                    {r.mtime > 0 ? <span className="shrink-0 text-xs tabular-nums text-muted-foreground group-hover:hidden">{formatAge(Math.max(0, now - r.mtime))}</span> : null}
                  </button>
                  {changed ? (
                    <Tooltip label={COPY.changedHelp}>
                      <button type="button" aria-label={`${COPY.reload}: ${reportName(r)} (${COPY.changed})`} data-testid="report-changed" onClick={() => onOpen(r, true)}
                        className="flex size-control-xs shrink-0 items-center justify-center rounded-md hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        <span aria-hidden className="size-2 rounded-full bg-foreground" />
                      </button>
                    </Tooltip>
                  ) : null}
                  <Tooltip label={COPY.removeHelp}>
                    <IconButton label={`${COPY.remove}: ${reportName(r)}`} size="xs" variant="ghost-muted" data-report-remove={r.path}
                      className="hidden shrink-0 group-hover:flex group-focus-within:flex" onClick={() => onRemove(r)}><X /></IconButton>
                  </Tooltip>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

export interface BrowserReportsApi {
  newTab(projectId: string, url?: string): void;
  selectTab(projectId: string, tabId: string): void;
  closeTab(projectId: string, tabId: string): void;
  reloadTab(tabId: string): void;
  removeReport(projectId: string, path: string): void;
}

export interface BrowserReportsParts {
  /** Reports (the active tab is a local HTML file) or Sites (anything else, the start page included). */
  mode: BrowserMode;
  /** The tabs the short tab row shows (Sites only). */
  siteTabs: BrowserTab[];
  /** Reports N | Sites N, at the start of the tab row. */
  switcher: ReactNode;
  /** The list beside the page (Reports mode only). */
  list: ReactNode;
}

/**
 * ticket 658: everything the Browser panel needs for Reports and Sites, kept out of BrowserView so the two can change apart.
 * Mode follows the tab in front. Switching to Reports shows the open report used last, else opens the newest one; switching to
 * Sites shows the site used last, else a new tab (the start page).
 */
export function useBrowserReports(projectId: string, tabs: BrowserTab[], active: BrowserTab | null, api: BrowserReportsApi): BrowserReportsParts {
  const reports = useReports(projectId);
  const mode: BrowserMode = active && isReportTab(active) ? 'reports' : 'sites';
  const siteTabs = useMemo(() => tabs.filter((t) => !isReportTab(t)), [tabs]);
  const reportTabs = tabs.length - siteTabs.length;
  const lastUsed = (list: BrowserTab[]): BrowserTab | undefined => [...list].sort((a, b) => (b.loadedAt ?? 0) - (a.loadedAt ?? 0))[0];

  const openReport = (r: BrowserReport, reload: boolean): void => {
    const t = tabForUrl(tabs, r.url);
    if (!t) { api.newTab(projectId, r.url); return; }
    if (!t.active) api.selectTab(projectId, t.id);
    if (reload) api.reloadTab(t.id);
  };
  const switchTo = (m: BrowserMode): void => {
    if (m === mode) return;
    if (m === 'sites') {
      const t = lastUsed(siteTabs);
      if (t) api.selectTab(projectId, t.id); else api.newTab(projectId);
      return;
    }
    const t = lastUsed(tabs.filter(isReportTab));
    if (t) { api.selectTab(projectId, t.id); return; }
    const newest = [...reports].filter((r) => !r.gone).sort((a, b) => b.mtime - a.mtime)[0];
    if (newest) api.newTab(projectId, newest.url);
  };
  const reportCount = Math.max(reports.length, reportTabs);
  const switcher = (
    <Segmented<BrowserMode> label={COPY.modeLabel} size="xs" value={mode} onValueChange={switchTo} className="shrink-0"
      options={[
        { value: 'reports', label: COPY.reports(reportCount), disabled: reportCount === 0, ...(reportCount === 0 ? { hint: COPY.emptyBody } : {}) },
        { value: 'sites', label: COPY.sites(siteTabs.length) },
      ]} />
  );
  const list = mode === 'reports' ? (
    <ReportsList projectId={projectId} reports={reports} tabs={tabs} activeId={active?.id ?? null} onOpen={openReport}
      onRemove={(r) => {
        api.removeReport(projectId, r.path);
        const t = tabForUrl(tabs, r.url);
        if (t) api.closeTab(projectId, t.id);
      }} />
  ) : null;
  return { mode, siteTabs, switcher, list };
}
