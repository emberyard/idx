import { ACTIVITY_TEACH, DAY_MS, keysFor, MAC_ACTIVITY, TIME_LEDGER, USAGE_ACTIVITY, USAGE_PAGE } from '#config';
import { ACTIVITY_TABS, type ActivityTabId } from '@idx/protocol/config-activity-tabs';
import { CalendarClock, Clock, DollarSign, Gauge } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAsync } from '../lib/useAsync';
import { useActions, useClient, useIdx } from '../store/context';
import { Button, Dialog, DropdownMenu, EmptyState, IconButton, Kbd, PageHeader, Segmented, Tabs, toast, type MenuEntry } from '../ui';
import { usePageColumn } from '../shell/pageFrame';
import type { MacActivityStatus } from '@idx/protocol/observability';
import { buildQuery, cliLabel, customDays, dayString, describeFilters, effectiveRange, loadFilters, parseDay, saveFilters, timeRangeOf, type ActivityFilters } from '../usage/activityModel';
import { useRecheck } from '../usage/UsageBar';
import { SCHEDULES } from '@idx/protocol/config-schedules';
import { LedgerHealth } from './LedgerHealth';
import { LimitsTab } from './LimitsTab';
import { RangeControl } from './RangeControl';
import { TimeRegion } from './TimeRegion';
import { UsageTab } from './UsageTab';
import { useResync } from '../store/resync';
import { MoreIcon, NewChatIcon } from '../ui/icons';

const A = USAGE_ACTIVITY;
const H = A.page.copy;
const M = MAC_ACTIVITY.copy;

/**
 * ticket 1165 (wave 4): Activity, one place for plan limits and their resets, what things cost and which chats cost it, scheduled tasks, and where the
 * time went. It replaces Settings > Usage, the Activity panel and the time view. Limits come first and ignore the range (they are live); the range
 * (remembered per window) drives Cost and Time. Each region loads and fails on its own, so one slow or failing call never blanks another.
 */
export function ActivityPage() {
  const { ref: columnRef, max } = usePageColumn<HTMLDivElement>();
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
  // ticket 1602: three tabs; the open one is remembered. ⌘K / "Time" links open the Time tab.
  const [tab, setTab] = useState<ActivityTabId>(() => loadTab());
  const pick = (t: ActivityTabId): void => { setTab(t); saveTab(t); };
  const { busy, run } = useRecheck();
  useEffect(() => { saveFilters(filters); }, [filters]);
  const set = (patch: Partial<ActivityFilters>): void => setFilters((f) => ({ ...f, ...patch }));
  const reload = (): void => { setAnchor(Date.now()); setNonce((n) => n + 1); };

  // "Time" from the palette, the old time view's links and Settings search: open the Time tab.
  useEffect(() => { if (region === 'time') pick('time'); }, [region]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ticket 1526: whole-Mac scope. The first ask starts the host's index of saved chats; while it reads, the page shows its progress and re-asks for
  // the figures when the count moves (never blocking the page). Labs off = nothing is read, and the page says so.
  const mac = filters.scope === 'mac';
  const [macStatus, setMacStatus] = useState<MacActivityStatus | null>(null);
  const [macTick, setMacTick] = useState(0);
  const sync = useResync('mac-activity');
  useEffect(() => {
    if (!mac) return;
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
  }, [client, mac, nonce, sync]);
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
    ...(tab === 'limits' ? [] : [
      { kind: 'item', id: 'earlier', label: H.stepBack, disabled: !steppable, onSelect: stepBack },
      { kind: 'item', id: 'later', label: H.stepForward, disabled: atNow || !steppable, onSelect: stepForward },
    ] satisfies MenuEntry[]),
    { kind: 'item', id: 'refresh', label: H.refresh, disabled: busy !== null, onSelect: refreshNow },
    { kind: 'separator', id: 's0' },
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
    <div ref={scroller} className="scrollbar-gutter-stable @container h-0 min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain" data-testid="activity-page">
      <div data-page-column style={{ maxWidth: max }} className="mx-auto w-full min-w-0 px-page-gutter pt-8">
       <PageHeader testId="activity-header" title={H.title} actions={<>
        {/* Scheduled has no sidebar icon: it opens from here (and ⌘K), next to the page that shows scheduled work. */}
        <Button look="text" variant="quiet" size="sm" data-testid="activity-open-scheduled" className="gap-1 text-muted-foreground" onClick={() => actions.openScheduled()}>
          <CalendarClock aria-hidden />{SCHEDULES.copy.title}
        </Button>
        {/* ticket 1899: a control stands only on the tab it changes. Limits are live (no period, no scope); Time has a period and is only this app's. */}
        {tab === 'usage' ? <Segmented label={M.switchLabel} value={filters.scope} onValueChange={(scope) => set({ scope })} options={[{ value: 'app', label: M.app }, { value: 'mac', label: M.mac }]} /> : null}
        {tab === 'limits' ? null : <RangeControl filters={filters} set={(p) => { set(p); setAnchor(Date.now()); }} now={anchor} />}
        <DropdownMenu label={H.title} entries={entries} align="end" trigger={(p) => <IconButton {...p} label={H.more} size="sm" variant="quiet" data-testid="activity-menu"><MoreIcon /></IconButton>} />
       </>}
        tabs={<Tabs variant="underline" label={ACTIVITY_TABS.tabsLabel} idBase="activity" value={tab} onValueChange={pick} items={ACTIVITY_TABS.tabs.map((t) => ({ value: t.id, label: t.label, testId: `activity-tab-${t.id}` }))} />} />
      </div>
      <div data-testid="activity-column" data-page-column ref={columnRef} style={{ maxWidth: max }} className="mx-auto flex w-full min-w-0 flex-col gap-8 px-page-gutter pt-6 pb-12">
        {/* ticket 1602: the explainer lines above the numbers are gone; only the Whole Mac notes (what it covers, how far the reading has got) stay, because they change what the numbers mean. */}
        {mac && tab === 'usage' ? <div data-testid="activity-scope" className="-mb-4 flex flex-col gap-1 type-meta text-muted-foreground"><MacScope status={macStatus} /></div> : null}
        {nothing && !(mac && (macStatus?.total ?? 0) > 0) && tab === 'usage' ? <ActivityTeach /> : null}
        <div role="tabpanel" id={`activity-panel-${tab}`} aria-labelledby={`activity-tab-${tab}`} data-testid={`activity-panel-${tab}`}>
          {tab === 'usage' ? <UsageTab filters={filters} set={set} query={query} nonce={nonce + macTick} now={anchor} enabled={status.data ?? null} health={health.data ?? null} />
            : tab === 'limits' ? <LimitsTab nonce={nonce} />
              : <TimeRegion from={time.from} to={time.to} nonce={nonce} regionRef={timeRef} />}
        </div>
      </div>
      <Dialog open={reads} onOpenChange={setReads} title={H.readsTitle} description={USAGE_PAGE.copy.readersNote}>
        <p className="type-meta text-muted-foreground">{H.readsSettings}</p>
        <LedgerHealth full health={health.data ?? null} now={anchor} onChangeLimit={() => { setReads(false); actions.openSettings('data', { reveal: { key: 'usageArchiveCapGb' } }); }} />
      </Dialog>
    </div>
  );
}

/** The open tab is remembered in this window (local storage); an unknown value falls back to the default tab. */
export function loadTab(): ActivityTabId {
  try {
    const v = window.localStorage.getItem(ACTIVITY_TABS.storageKey);
    return ACTIVITY_TABS.tabs.some((t) => t.id === v) ? (v as ActivityTabId) : ACTIVITY_TABS.defaultTab;
  } catch { return ACTIVITY_TABS.defaultTab; }
}
function saveTab(t: ActivityTabId): void { try { window.localStorage.setItem(ACTIVITY_TABS.storageKey, t); } catch { /* a convenience only */ } }

/** Ticket 1526: what the Whole Mac scope covers, how far the reading has got, and what is not reported (words from MAC_ACTIVITY.copy). */
function MacScope({ status }: { status: MacActivityStatus | null }) {
  const actions = useActions();
  const labsOff = status?.state === 'labs-off';
  return (
    <>
      <p data-testid="activity-scope-mac">{M.scopeMac}</p>
      {labsOff ? (
        <p data-testid="activity-mac-labs-off">{M.labOff} <Button look="text" variant="quiet" size="sm" data-testid="activity-mac-labs-open" className="inline-flex" onClick={() => actions.openSettings('data')}>{M.labOffOpen}</Button></p>
      ) : status?.state === 'reading' && status.total !== null && status.done !== null ? (
        <p data-testid="activity-mac-progress" role="status">{M.reading(status.done, status.total)}</p>
      ) : status?.state === 'ready' && status.total !== null ? <MacFound status={status} /> : null}
      {status && status.unreadable.length > 0 ? <p data-testid="activity-mac-unreadable">{M.unreadable(status.unreadable.map((c) => cliLabel(c)).join(', '))}</p> : null}
      <p data-testid="activity-mac-notes">{M.noCost} {M.cursor}</p>
    </>
  );
}

/** ticket 1629: the saved chats found, per agent, and what the figures do and do not count (words from MAC_ACTIVITY.copy). A figure the agent's store does not hold is said, never shown as 0. */
function MacFound({ status }: { status: MacActivityStatus }) {
  const agents = (status.agents ?? []).filter((a) => a.chats > 0);
  if (agents.length === 0 || status.total === null) return <p data-testid="activity-mac-ready">{M.ready(status.total ?? 0)}</p>;
  const noTokens = agents.filter((a) => a.withTokens === 0 && a.chats > a.inApp);
  return (
    <>
      <p data-testid="activity-mac-found">{M.found(agents.reduce((n, a) => n + a.chats, 0), agents.map((a) => `${cliLabel(a.cli)} ${a.chats.toLocaleString('en-US')}`))}</p>
      <p data-testid="activity-mac-counted">{M.countedIn}</p>
      {noTokens.length > 0 ? <p data-testid="activity-mac-no-tokens">{M.noTokens(noTokens.reduce((n, a) => n + a.chats - a.inApp, 0), noTokens.map((a) => cliLabel(a.cli)).join(', '))}</p> : null}
    </>
  );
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
