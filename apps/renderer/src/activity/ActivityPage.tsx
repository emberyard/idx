import { ACTIVITY_TEACH, DAY_MS, LAYOUT, keysFor, MAC_ACTIVITY, OUTSIDE_CHATS, TIME_LEDGER, USAGE_ACTIVITY, USAGE_PAGE } from '#config';
import { ACTIVITY_TABS } from '@idx/protocol/config-activity-tabs';
import { ArrowLeft, ArrowRight, CalendarClock, ChevronRight, Clock, DollarSign, Download, FileText, Gauge } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAsync } from '../lib/useAsync';
import { useActions, useClient, useIdx } from '../store/context';
import { Button, Dialog, DropdownMenu, EmptyState, IconButton, Kbd, PageHeader, Segmented, toast, type MenuEntry } from '../ui';
import { cn } from '../lib/cn';
import { usePageColumn } from '../shell/pageFrame';
import { FoldChevron } from '../ui/Fold';
import { useAppEntries, useNoTopBar } from '../shell/TopBar';
import type { MacActivityStatus } from '@idx/protocol/observability';
import { buildQuery, cliLabel, customDays, dayString, describeFilters, effectiveRange, loadFilters, parseDay, saveFilters, timeRangeOf, type ActivityFilters } from '../usage/activityModel';
import { useRecheck } from '../usage/UsageBar';
import { SCHEDULES } from '@idx/protocol/config-schedules';
import { LedgerHealth } from './LedgerHealth';
import { LimitsHead, LimitsTab, ResetsLeft } from './LimitsTab';
import { RangeControl } from './RangeControl';
import { TimeRegion } from './TimeRegion';
import { UsageTab } from './UsageTab';
import { useResync } from '../store/resync';
import { MoreIcon, NewChatIcon } from '../ui/icons';

const A = USAGE_ACTIVITY;
const H = A.page.copy;
const M = MAC_ACTIVITY.copy;
const S = ACTIVITY_TABS.sections;

/**
 * ticket 1950, 2048: Usage, one page. What each account has left is the page. Everything else is behind the one History row, closed until the person
 * opens it: what was used, with its range (remembered per window), then Time, folded, over the same range, then what was left at each reset. Nothing
 * behind the row is asked for while it is closed. Each region loads and fails on its own, so one slow or failing call never blanks another.
 */
export function ActivityPage() {
  const { ref: columnRef, max: room } = usePageColumn<HTMLDivElement>();
  // ticket 2036: the column's content is as wide as Settings' (the page's side gutters stand outside it); wider rooms keep the shared page width.
  const max = Math.max(room, LAYOUT.settingsColumnWidth);
  const fit = room <= LAYOUT.settingsColumnWidth ? 'box-content' : 'w-full';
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
  const [timeOpen, setTimeOpen] = useState(region === 'time');
  const [historyOpen, setHistoryOpen] = useState(region === 'time');
  const { busy, run } = useRecheck();
  const noBar = useNoTopBar();
  const appEntries = useAppEntries();
  useEffect(() => { saveFilters(filters); }, [filters]);
  const set = (patch: Partial<ActivityFilters>): void => setFilters((f) => ({ ...f, ...patch }));
  const reload = (): void => { setAnchor(Date.now()); setNonce((n) => n + 1); };

  // "Time" from the palette and Settings search: open History at its Time fold and bring it into view.
  useEffect(() => {
    if (region !== 'time') return;
    setHistoryOpen(true);
    setTimeOpen(true);
    const frame = requestAnimationFrame(() => timeRef.current?.scrollIntoView?.({ block: 'start' }));
    return () => cancelAnimationFrame(frame);
  }, [region]);

  // Ticket 1526: whole-Mac scope. The first ask starts the host's index of saved chats; while it reads, the page shows its progress and re-asks for
  // the figures when the count moves (never blocking the page). Labs off = nothing is read, and the page says so.
  const mac = filters.scope === 'mac';
  const [macStatus, setMacStatus] = useState<MacActivityStatus | null>(null);
  const [macTick, setMacTick] = useState(0);
  const sync = useResync('mac-activity');
  useEffect(() => {
    if (!mac || !historyOpen) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last = -1;
    const look = (): void => {
      void client.call('usage.macStatus', {}).then((st) => {
        if (!live || !st) return;
        setMacStatus(st);
        if ((st.done ?? -1) !== last) { last = st.done ?? -1; setMacTick((n) => n + 1); }
        if (st.state === 'reading' || st.state === 'idle') timer = setTimeout(look, MAC_ACTIVITY.pollMs);
      }, () => { if (live) setMacStatus(null); });
    };
    look();
    return () => { live = false; if (timer) clearTimeout(timer); };
  }, [client, mac, historyOpen, nonce, sync]);
  const query = useMemo(() => buildQuery(filters, anchor), [filters, anchor]);
  const time = useMemo(() => timeRangeOf(filters, anchor, TIME_LEDGER.rangeMaxDays), [filters, anchor]);
  // ticket 1575: the two small reads below answer "nothing" on a failure, so after the connection to the host came back they ask again (the tabs do it themselves).
  const connection = useIdx((st) => st.connection);
  const [epoch, setEpoch] = useState(0);
  const wasOpen = useRef(true);
  useEffect(() => {
    if (connection === 'open' && !wasOpen.current) setEpoch((n) => n + 1);
    wasOpen.current = connection === 'open';
  }, [connection]);
  const ledger = useAsync(() => client.call('usage.status', {}).catch(() => null), [client, nonce, epoch]);
  const status = { data: ledger.data === undefined ? undefined : ledger.data?.enabled ?? null };
  // ticket 1595: the first reply the per-reply record holds, for where All time starts (read once here; the record line under the Usage tab shows the same answer).
  const health = useAsync(() => client.call('usage.ledgerHealth', {}).catch(() => null), [client, nonce, epoch]);
  const ledgerFirst = health.data?.firstRowAt == null ? '' : dayString(health.data.firstRowAt);
  // ticket 1602 / ticket 1629: All time starts at the earliest record any source holds: the app's own turns, the per-reply record, and (Whole Mac) the saved chats
  // the agents wrote. It used to start at the app's first turn, which cut off every older reply the record holds and every older saved chat.
  const first = [ledger.data?.since ?? '', ledgerFirst, mac ? macStatus?.firstDay ?? '' : ''].filter((d) => Number.isFinite(parseDay(d))).sort()[0] ?? '';
  useEffect(() => { if (first !== filters.first) setFilters((f) => ({ ...f, first })); }, [first]); // eslint-disable-line react-hooks/exhaustive-deps
  // Nothing ever recorded (a new install): the page first says what it will show; the regions (live limits, schedules) follow as usual.
  const nothing = ledger.data !== undefined && ledger.data !== null && ledger.data.rows === 0 && ledger.data.since === null;
  const custom = effectiveRange(filters) === 'custom';
  const steppable = custom || effectiveRange(filters) === 'today' || effectiveRange(filters) === 'week' || effectiveRange(filters) === 'month';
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
  const refreshNow = (): void => { void run().then(reload); reload(); };
  // ticket 1183 r2: the page header is the title, the range and one menu; the period stepper and Refresh live in the menu.
  const entries: MenuEntry[] = [
    // Scheduled has no sidebar icon: it opens from here, from ⌘K and from Settings.
    { kind: 'item', id: 'scheduled', icon: CalendarClock, label: SCHEDULES.copy.title, onSelect: () => actions.openScheduled() },
    { kind: 'separator', id: 's-1' },
    // The period and the filters belong to History, so its two steps and the export of what it lists are here only while they can be seen.
    ...(historyOpen ? [{ kind: 'item', id: 'earlier', icon: ArrowLeft, label: effectiveRange(filters) === 'week' ? H.stepBackWeek : H.stepBack, disabled: !steppable, onSelect: stepBack },
    { kind: 'item', id: 'later', icon: ArrowRight, label: effectiveRange(filters) === 'week' ? H.stepForwardWeek : H.stepForward, disabled: atNow || !steppable, onSelect: stepForward },
    { kind: 'separator', id: 's0' },
    { kind: 'item', id: 'csv', icon: Download, label: H.menu.csv, onSelect: () => exportActivity('csv') },
    { kind: 'item', id: 'json', icon: Download, label: H.menu.json, onSelect: () => exportActivity('json') }] satisfies MenuEntry[] : []),
    { kind: 'item', id: 'ledger', icon: Download, label: H.menu.ledger, onSelect: () => void client.call('usage.export', {}).then((r) => saved(r.path), failed) },
    { kind: 'item', id: 'time-csv', icon: Download, label: H.menu.timeCsv, onSelect: () => void client.call('time.export', { format: 'csv' }).then((r) => saved(r.path), failed) },
    { kind: 'item', id: 'time-json', icon: Download, label: H.menu.timeJson, onSelect: () => void client.call('time.export', { format: 'json' }).then((r) => saved(r.path), failed) },
    { kind: 'separator', id: 's2' },
    { kind: 'item', id: 'reads', icon: FileText, label: H.menu.reads, onSelect: () => setReads(true) },
    // With no header over the page, the window's own rows are here.
    ...(noBar ? withRule(appEntries()) : []),
  ];

  return (
    <div ref={scroller} className="scrollbar-gutter-stable @container h-0 min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain" data-testid="activity-page">
      <div data-page-column style={{ maxWidth: max }} className={cn('mx-auto min-w-0 px-page-gutter', noBar ? 'pt-4' : 'pt-8', fit)}>
       <PageHeader testId="activity-header" title={H.title} actions={<>
        <LimitsHead busy={busy !== null} onRecheck={refreshNow} />
        <DropdownMenu label={H.title} entries={entries} align="end" width="wide" trigger={(p) => <IconButton {...p} label={H.more} size="sm" variant="quiet" data-testid="activity-menu"><MoreIcon /></IconButton>} />
       </>} />
      </div>
      <div data-testid="activity-column" data-page-column ref={columnRef} style={{ maxWidth: max }} className={cn('mx-auto flex min-w-0 flex-col gap-3 px-page-gutter pt-3 pb-12', fit)}>
        <section aria-label={S.limits} data-testid="activity-section-limits" className="min-w-0">
          <LimitsTab nonce={nonce} />
        </section>
        {/* Records being lost is said here, never behind the fold: recording is off, or copying has stopped. */}
        {status.data === false ? <RecordingOff onTurnedOn={reload} />
          : <LedgerHealth health={health.data ?? null} now={anchor} onChangeLimit={() => actions.openSettings('data', { reveal: { key: 'usageArchiveCapGb' } })} />}
        <section aria-label={S.history} data-testid="activity-history" className="flex min-w-0 flex-col gap-3">
          <button type="button" data-testid="activity-history-toggle" aria-label={S.history} aria-description={ACTIVITY_TABS.historyHolds} aria-expanded={historyOpen} onClick={() => setHistoryOpen(!historyOpen)}
            className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded-md px-4 text-left focus-ring-inset state-fill">
            <FoldChevron open={historyOpen} /><span className="type-verb">{S.history}</span><span className="min-w-0 type-meta text-subtle-foreground">{ACTIVITY_TABS.historyHolds}</span>
          </button>
          {historyOpen ? (
            <div data-testid="activity-history-body" className="flex min-w-0 flex-col gap-3">
            <section aria-label={S.use} data-testid="activity-section-use" className="flex min-w-0 flex-col gap-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <Segmented label={M.switchLabel} value={filters.scope} onValueChange={(scope) => set({ scope })} options={[{ value: 'app', label: M.app }, { value: 'mac', label: M.mac }]} />
                <RangeControl filters={filters} set={(p) => { set(p); setAnchor(Date.now()); }} now={anchor} />
              </div>
              {/* ticket 2023: only what is happening now (switched off, still reading, could not read) stands above the numbers; how they are counted is behind "How this is counted". */}
              {mac ? <MacScope status={macStatus} /> : null}
              {nothing && !(mac && (macStatus?.total ?? 0) > 0) ? <ActivityTeach /> : null}
              <UsageTab filters={filters} set={set} query={query} nonce={nonce + macTick} now={anchor}
                how={mac ? macHow(macStatus) : null}
                foot={(
                  <Button size="sm" variant="quiet" aria-expanded={timeOpen} onClick={() => setTimeOpen(!timeOpen)}>
                    <ChevronRight aria-hidden className={cn('transition-quick', timeOpen && 'rotate-90')} />{S.time}
                  </Button>
                )} />
            </section>
            <section ref={timeRef} aria-label={S.time} data-testid="activity-section-time" className="min-w-0 scroll-mt-4 empty:hidden">
              {/* Drawn only while open: it asks the host again on every heartbeat. */}
              {timeOpen ? <TimeRegion from={time.from} to={time.to} nonce={nonce} /> : null}
            </section>
            <ResetsLeft nonce={nonce} />
            </div>
          ) : null}
        </section>
      </div>
      <Dialog open={reads} onOpenChange={setReads} title={H.readsTitle} description={USAGE_PAGE.copy.readersNote}>
        <p className="type-meta text-muted-foreground">{H.readsSettings}</p>
        <LedgerHealth full health={health.data ?? null} now={anchor} onChangeLimit={() => { setReads(false); actions.openSettings('data', { reveal: { key: 'usageArchiveCapGb' } }); }} />
      </Dialog>
    </div>
  );
}

/** Nothing new is recorded: said with its one next step. */
function RecordingOff({ onTurnedOn }: { onTurnedOn: () => void }) {
  const client = useClient();
  const [turning, setTurning] = useState(false);
  const C = H.cost;
  const turnOn = (): void => {
    setTurning(true);
    void client.call('settings.set', { usageTracking: true }).then(() => { setTurning(false); toast({ title: C.turnedOn }); onTurnedOn(); }, () => { setTurning(false); toast({ title: C.turnOnFailed, tone: 'error' }); });
  };
  return <p className="flex flex-wrap items-center gap-3 px-4 type-ui text-muted-foreground" data-testid="activity-ledger-off">{C.recordingOff}<Button size="sm" variant="secondary" loading={turning} onClick={turnOn}>{C.turnOn}</Button></p>;
}

/** Rows under a line of their own; nothing when there are none. */
const withRule = (rows: MenuEntry[]): MenuEntry[] => (rows.length === 0 ? [] : rows[0]!.kind === 'separator' ? rows : [{ kind: 'separator', id: 'app-sep' }, ...rows]);

/** Ticket 1526: what stands between the person and the Whole Mac figures right now: the switch is off, the reading is not done, a store could not be read. */
function MacScope({ status }: { status: MacActivityStatus | null }) {
  const actions = useActions();
  const off = status?.state === 'labs-off';
  const reading = status?.state === 'reading' && status.total !== null && status.done !== null;
  const unreadable = status && status.unreadable.length > 0;
  if (!off && !reading && !unreadable) return null;
  return (
    <div data-testid="activity-scope" className="-mb-2 flex flex-col gap-1 type-meta text-muted-foreground">
      {off ? (
        <p data-testid="activity-mac-labs-off">{M.labOff} <Button look="text" variant="quiet" size="sm" data-testid="activity-mac-labs-open" className="inline-flex" onClick={() => actions.openSettings('data', { reveal: { lab: OUTSIDE_CHATS.labId } })}>{M.labOffOpen}</Button></p>
      ) : reading ? <p data-testid="activity-mac-progress" role="status">{M.reading(status.done!, status.total!)}</p> : null}
      {unreadable ? <p data-testid="activity-mac-unreadable">{M.unreadable(status.unreadable.map((c) => cliLabel(c)).join(', '))}</p> : null}
    </div>
  );
}

/** ticket 1629, 2023: how the Whole Mac figures are counted (words from MAC_ACTIVITY.copy). A figure an agent's store does not hold is said, never shown as 0. */
function macHow(status: MacActivityStatus | null): string {
  const ready = status?.state === 'ready' && status.total !== null;
  const agents = ready ? (status.agents ?? []).filter((a) => a.chats > 0) : [];
  const noTokens = agents.filter((a) => a.withTokens === 0 && a.chats > a.inApp);
  return [
    M.scopeMac,
    ...(ready ? agents.length === 0 ? [M.ready(status.total!)] : [M.found(agents.reduce((n, a) => n + a.chats, 0), agents.map((a) => `${cliLabel(a.cli)} ${a.chats.toLocaleString('en-US')}`)), M.countedIn] : []),
    ...(noTokens.length > 0 ? [M.noTokens(noTokens.reduce((n, a) => n + a.chats - a.inApp, 0), noTokens.map((a) => cliLabel(a.cli)).join(', '))] : []),
    M.noCost, M.cursor,
  ].join(' ');
}

const TEACH_ICONS = [DollarSign, Gauge, Clock, CalendarClock] as const;

/** Activity before anything was recorded: one headline, what the page will show, one step, and beside it a small invented week (inert). */
function ActivityTeach() {
  const actions = useActions();
  const T = ACTIVITY_TEACH;
  return (
    <div data-testid="activity-teach">
      <EmptyState variant="page" icon={Gauge} title={T.title} description={T.meaning} benefits={T.benefits.map((text, i) => ({ icon: TEACH_ICONS[i] ?? Gauge, text }))}
        action={<Button variant="primary" data-testid="activity-start-chat" onClick={() => void actions.newChat()}><NewChatIcon aria-hidden />{T.action}<Kbd keys={keysFor('chat.new')} tone="on-primary" /></Button>} />
    </div>
  );
}
