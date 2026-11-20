import { BROWSER_REPORTS, PANEL_EMPTY } from '#config';
import { FileText, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { type BrowserReport, type BrowserTab, preload } from '../host/preload';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { useActions, useIdx } from '../store/context';
import { Button, EmptyState, IconButton, Row, SearchField, Tooltip } from '../ui';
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
  /** ticket 1247: no report is open, so the list is the whole tab body (never folded to a rail). */
  fill?: boolean;
  projectId: string;
  reports: BrowserReport[];
  tabs: BrowserTab[];
  activeId: string | null;
  onOpen(r: BrowserReport, reload: boolean): void;
  onRemove(r: BrowserReport): void;
}

/** ticket 658: Reports, one row per file: name from <title>, grouped by folder, newest first, searchable; a calm dot = changed on disk. */
function ReportsList({ fill = false, projectId, reports, tabs, activeId, onOpen, onRemove }: ListProps) {
  const actions = useActions();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useFold(projectId, root);
  const [query, setQuery] = useState('');
  useEffect(() => setQuery(''), [projectId]);
  const projectPath = useIdx((s) => s.projects[projectId]?.path ?? null);
  const groups = useMemo(() => groupReports(reports, query, projectPath), [reports, query, projectPath]);
  const tabOf = (r: BrowserReport): BrowserTab | null => tabForUrl(tabs, r.url);
  const changedCount = reports.filter((r) => changedOnDisk(r, tabOf(r))).length;
  const now = Date.now();

  if (!open && !fill) {
    return (
      <div ref={root} data-testid="browser-reports" data-folded="" className="flex w-reports-rail shrink-0 flex-col items-center gap-1 border-r border-border py-1">
        <Tooltip label={changedCount > 0 ? `${COPY.showList} · ${COPY.changedCount(changedCount)}` : COPY.showList}>
          <IconButton label={COPY.showList} size="sm" variant="quiet" className="relative" onClick={() => setOpen(true)}>
            <PanelLeftOpen />
            {changedCount > 0 ? <span data-testid="reports-changed-any" className="absolute right-1 top-1 size-1.5 rounded-full bg-foreground"><span className="sr-only">{changedCount}</span></span> : null}
          </IconButton>
        </Tooltip>
        {/* ticket 1259 polish: folded, the rail is still the list: one named button per report (the open one selected), never a bare strip. */}
        {reports.length > 0 ? <span aria-hidden className="my-0.5 h-px w-5 bg-border" /> : null}
        <div role="list" aria-label={COPY.listLabel} data-testid="reports-rail-list" className="flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto">
          {reports.map((r) => {
            const tab = tabOf(r);
            const changed = changedOnDisk(r, tab);
            const on = !!tab && tab.id === activeId;
            return (
              <div key={r.path} role="listitem" data-rail-report={r.path} data-active={on ? '' : undefined} className={cn('rounded-md', on ? 'bg-accent-surface text-foreground' : 'text-muted-foreground')}>
                <Tooltip label={reportName(r)}>
                  <IconButton label={reportName(r)} size="sm" variant="quiet" aria-current={on ? 'page' : undefined} onClick={() => onOpen(r, changed)}
                    className="relative">
                    <FileText />
                    {changed ? <span aria-hidden className="absolute right-1 top-1 size-1.5 rounded-full bg-foreground" /> : null}
                  </IconButton>
                </Tooltip>
              </div>
            );
          })}
        </div>
      </div>
    );
  }
  return (
    <div ref={root} data-testid="browser-reports" data-fill={fill || undefined} className={cn('flex flex-col', fill ? 'min-w-0 flex-1' : 'w-reports-list shrink-0 border-r border-border')}>
      <div hidden={(fill && reports.length === 0) || undefined} className="flex items-center gap-1 p-1.5">
        <SearchField size="sm" label={COPY.search} placeholder={COPY.search} value={query} onValueChange={setQuery} className="min-w-0 flex-1" />
        {fill ? null : (
          <Tooltip label={COPY.hideList}>
            <IconButton label={COPY.hideList} size="xs" variant="quiet" onClick={() => setOpen(false)}><PanelLeftClose /></IconButton>
          </Tooltip>
        )}
      </div>
      <div role="list" aria-label={COPY.listLabel} className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
        {reports.length === 0 ? (
          fill ? <EmptyState variant="page" icon={FileText} title={COPY.emptyTitle} description={COPY.emptyBody}
            action={<Button size="sm" variant="secondary" data-testid="reports-ask" onClick={() => actions.mentionInComposer(PANEL_EMPTY.reports.prompt)}>{PANEL_EMPTY.reports.action}</Button>} /> : (
            <div className="px-1.5 py-3 type-meta text-muted-foreground">
              <p className="font-medium text-foreground">{COPY.emptyTitle}</p>
              <p className="mt-1">{COPY.emptyBody}</p>
            </div>
          )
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
                <Row key={r.path} variant="list" size="sm" selected={on} onClick={() => onOpen(r, changed)} trailingOnHover={false}
                  title={reportName(r)} leading={<FileText aria-hidden />}
                  meta={r.gone ? COPY.gone : r.mtime > 0 ? <span className="group-hover/row:hidden">{formatAge(Math.max(0, now - r.mtime))}</span> : undefined}
                  rootProps={{ role: 'listitem', 'data-report': r.path, 'data-active': on ? '' : undefined, 'data-changed': changed ? '' : undefined }}
                  controlProps={{ 'aria-current': on ? 'page' : undefined, 'aria-description': r.gone ? `${r.path} \u00b7 ${COPY.gone}` : r.path }}
                  trailing={
                    <>
                      {changed ? (
                        <Tooltip label={COPY.changedHelp}>
                          <IconButton label={`${COPY.reload}: ${reportName(r)} (${COPY.changed})`} size="xs" variant="quiet" data-testid="report-changed" onClick={() => onOpen(r, true)}>
                            <span aria-hidden className="size-2 rounded-full bg-foreground" />
                          </IconButton>
                        </Tooltip>
                      ) : null}
                      <Tooltip label={COPY.removeHelp}>
                        <IconButton label={`${COPY.remove}: ${reportName(r)}`} size="xs" variant="quiet" data-report-remove={r.path}
                          className="hidden group-hover/row:flex group-focus-within/row:flex" onClick={() => onRemove(r)}><X /></IconButton>
                      </Tooltip>
                    </>
                  } />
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
  /** The tabs the Browser tab's row shows (sites only). */
  siteTabs: BrowserTab[];
  /** Reports listed or open as tabs. */
  reportCount: number;
  /** Bring a page of this kind to the front: the one used last, else the newest report / a new tab (start page). */
  switchTo(m: BrowserMode): void;
  /** The Reports list: beside the open report, or (`fill`) the whole body while none is open. */
  list(fill: boolean): ReactNode;
}

/**
 * ticket 658, ticket 1247: everything the Browser and Reports tabs need, kept out of BrowserView so the two can change apart. Reports (local HTML
 * files) has its own panel tab; the Browser tab shows sites only. Switching to Reports shows the open report used last, else opens the newest
 * one; switching to the Browser shows the site used last, else a new tab (the start page).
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
  const list = (fill: boolean): ReactNode => (
    <ReportsList fill={fill} projectId={projectId} reports={reports} tabs={tabs} activeId={active?.id ?? null} onOpen={openReport}
      onRemove={(r) => {
        api.removeReport(projectId, r.path);
        const t = tabForUrl(tabs, r.url);
        if (t) api.closeTab(projectId, t.id);
      }} />
  );
  return { mode, siteTabs, reportCount, switchTo, list };
}
