import { DAY_MS, LAYOUT, TIME_LEDGER, USAGE_ACTIVITY, USAGE_PAGE } from '#config';
import { ChevronLeft, ChevronRight, Ellipsis, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { COMPACT_TIME } from '#config';
import { cn } from '../lib/cn';
import { useAsync } from '../lib/useAsync';
import { useActions, useClient, useIdx } from '../store/context';
import { Dialog, DropdownMenu, IconButton, Segmented, toast, type MenuEntry } from '../ui';
import { buildQuery, customDays, dayString, describeFilters, effectiveRange, loadFilters, parseDay, periodOf, saveFilters, timeRangeOf, type ActivityFilters } from '../usage/activityModel';
import { useRecheck } from '../usage/UsageBar';
import { CostRegion } from './CostRegion';
import { LimitsRegion } from './LimitsRegion';
import { ScheduledRegion } from './ScheduledRegion';
import { TimeRegion } from './TimeRegion';

const A = USAGE_ACTIVITY;
const H = A.page.copy;

/** "Today" · "Yesterday" · "Nov 5 – Nov 11": the period the page shows, in words. */
export function periodLabel(f: ActivityFilters, now: number): string {
  const { sinceMs, untilMs } = periodOf(f, now);
  const last = (untilMs ?? now + 1) - 1;
  const d = (ts: number): string => { const x = new Date(ts); return `${COMPACT_TIME.months[x.getMonth()]} ${x.getDate()}`; };
  if (dayString(sinceMs) === dayString(last)) {
    const diff = Math.round((parseDay(dayString(now)) - parseDay(dayString(sinceMs))) / DAY_MS);
    return diff === 0 ? COMPACT_TIME.today : diff === 1 ? COMPACT_TIME.yesterday : d(sinceMs);
  }
  return `${d(sinceMs)} – ${d(last)}`;
}

/**
 * ticket 1165 (wave 4): Activity, one place for plan limits and their resets, what things cost and which chats cost it, scheduled tasks, and where the
 * time went. It replaces Settings > Usage, the Activity panel and the time view. Limits come first and ignore the range (they are live); the range
 * (remembered per window) drives Cost and Time. Each region loads and fails on its own, so one slow or failing call never blanks another.
 */
export function ActivityPage() {
  const client = useClient();
  const actions = useActions();
  const region = useIdx((s) => s.activityRegion);
  const profiles = useIdx((s) => s.profiles);
  const [filters, setFilters] = useState<ActivityFilters>(() => loadFilters(Date.now()));
  const [nonce, setNonce] = useState(0);
  const [anchor, setAnchor] = useState(() => Date.now());
  const [reads, setReads] = useState(false);
  const timeRef = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const { busy, run } = useRecheck();
  useEffect(() => { saveFilters(filters); }, [filters]);
  const set = (patch: Partial<ActivityFilters>): void => setFilters((f) => ({ ...f, ...patch }));
  const reload = (): void => { setAnchor(Date.now()); setNonce((n) => n + 1); };

  // "Time" from the palette, the old time view's links and Settings search: bring the region into view once the page is drawn.
  useEffect(() => {
    if (region !== 'time') return;
    const el = scroller.current?.querySelector<HTMLElement>('[data-testid="activity-time"]');
    el?.scrollIntoView?.({ block: 'start' });
  }, [region]);

  const query = useMemo(() => buildQuery(filters, anchor), [filters, anchor]);
  const time = useMemo(() => timeRangeOf(filters, anchor, TIME_LEDGER.rangeMaxDays), [filters, anchor]);
  const status = useAsync(() => client.call('usage.status', {}).then((s) => s.enabled).catch(() => null), [client, nonce]);
  const custom = effectiveRange(filters) === 'custom';
  const stepBack = (): void => {
    if (custom) { const n = customDays(filters); set({ from: dayString(parseDay(filters.from) - n * DAY_MS), to: dayString(parseDay(filters.to) - n * DAY_MS) }); } else set({ offset: filters.offset + 1 });
    setAnchor(Date.now());
  };
  const stepForward = (): void => {
    if (custom) { const n = customDays(filters); set({ from: dayString(parseDay(filters.from) + n * DAY_MS), to: dayString(parseDay(filters.to) + n * DAY_MS) }); } else set({ offset: Math.max(0, filters.offset - 1) });
    setAnchor(Date.now());
  };
  const atNow = custom ? parseDay(filters.to) >= parseDay(dayString(Date.now())) : filters.offset === 0;

  const projectName = (id: string): string => id;
  const saved = (path: string): void => { toast({ title: A.copy.exported(path) }); };
  const failed = (): void => { toast({ title: A.copy.exportFailed, tone: 'error' }); };
  const exportActivity = (format: 'csv' | 'json'): void => {
    const filterText = describeFilters(filters, anchor, projectName, [], (id) => profiles.find((p) => p.id === id)?.label ?? id);
    void client.call('usage.activityExport', { query: { ...query, limit: A.rowsMax }, format, filterText }).then((r) => saved(r.path), failed);
  };
  const entries: MenuEntry[] = [
    { kind: 'item', id: 'csv', label: H.menu.csv, onSelect: () => exportActivity('csv') },
    { kind: 'item', id: 'json', label: H.menu.json, onSelect: () => exportActivity('json') },
    { kind: 'separator', id: 's1' },
    { kind: 'item', id: 'ledger', label: H.menu.ledger, onSelect: () => void client.call('usage.export', {}).then((r) => saved(r.path), failed) },
    { kind: 'item', id: 'time-csv', label: H.menu.timeCsv, onSelect: () => void client.call('time.export', { format: 'csv' }).then((r) => saved(r.path), failed) },
    { kind: 'item', id: 'time-json', label: H.menu.timeJson, onSelect: () => void client.call('time.export', { format: 'json' }).then((r) => saved(r.path), failed) },
    { kind: 'separator', id: 's2' },
    { kind: 'item', id: 'reads', label: H.menu.reads, onSelect: () => setReads(true) },
  ];

  return (
    <div ref={scroller} className="@container h-0 min-h-0 flex-1 overflow-y-auto overscroll-contain" data-testid="activity-page">
      <div className="sticky top-0 z-10 border-b border-border bg-background px-gutter py-2">
       <div style={{ maxWidth: LAYOUT.activityColumnWidth }} className="mx-auto flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2">
        <h1 className="page-title">{H.title}</h1>
        <span className="flex-1" />
        <Segmented label={A.copy.rangeLabel} value={filters.range} onValueChange={(range) => { set({ range, offset: 0 }); setAnchor(Date.now()); }} options={A.ranges.map((r) => ({ value: r.id, label: r.label }))} />
        {custom ? (
          <span className="flex flex-wrap items-center gap-2" data-activity-custom>
            <input type="date" aria-label={A.copy.from} value={filters.from} max={dayString(anchor)} onChange={(e) => set({ from: e.target.value })} className="h-control-sm rounded-control border border-border bg-background px-2 type-ui focus-ring" />
            <input type="date" aria-label={A.copy.to} value={filters.to} max={dayString(anchor)} onChange={(e) => set({ to: e.target.value })} className="h-control-sm rounded-control border border-border bg-background px-2 type-ui focus-ring" />
          </span>
        ) : null}
        <span className="flex items-center gap-0.5">
          <IconButton label={H.stepBack} size="sm" variant="ghost-muted" onClick={stepBack}><ChevronLeft /></IconButton>
          <span className="min-w-20 text-center type-ui tabular-nums" data-testid="activity-period">{periodLabel(filters, anchor)}</span>
          <IconButton label={H.stepForward} size="sm" variant="ghost-muted" disabled={atNow} onClick={stepForward}><ChevronRight /></IconButton>
        </span>
        <IconButton label={H.refresh} size="sm" variant="ghost-muted" data-testid="activity-refresh" disabled={busy !== null} onClick={() => { void run().then(reload); reload(); }}><RefreshCw className={cn(busy !== null && 'animate-spin')} /></IconButton>
        <DropdownMenu label={H.title} entries={entries} align="end" trigger={(p) => <IconButton {...p} label={H.more} size="sm" variant="ghost-muted" data-testid="activity-menu"><Ellipsis /></IconButton>} />
       </div>
      </div>
      <div data-testid="activity-column" style={{ maxWidth: LAYOUT.activityColumnWidth }} className="mx-auto flex w-full flex-col gap-6 px-gutter pt-6 pb-12">
        <LimitsRegion nonce={nonce} />
        <div className="grid min-w-0 items-start gap-6 @5xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <CostRegion filters={filters} set={set} query={query} nonce={nonce} now={anchor} enabled={status.data ?? null} />
          <div className="flex min-w-0 flex-col gap-6">
            <ScheduledRegion nonce={nonce} />
            <TimeRegion from={time.from} to={time.to} nonce={nonce} regionRef={timeRef} />
          </div>
        </div>
      </div>
      <Dialog open={reads} onOpenChange={setReads} title={H.readsTitle} description={USAGE_PAGE.copy.readersNote}>
        <p className="type-meta text-muted-foreground">{H.readsSettings}</p>
      </Dialog>
    </div>
  );
}
