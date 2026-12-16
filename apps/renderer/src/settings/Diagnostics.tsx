import { FileText, RefreshCw, ShieldCheck } from 'lucide-react';
import { ApprovalsLog, BypassLog } from './ApprovalSettings';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { CHAT_PROCESSES, CLAUDE_CLI, FOLDS, GEMINI_CLI, geminiVersionStatus, HEALTH, HOST_WINDOW, LIST_CAPS, MODELS, OBSERVABILITY, PERF, PERMISSIONS, REAL_SMOKE, UNITS } from '#config';
import { chatHealthLine } from '@idx/protocol/chat-facts';
import { SYNC_CHECK } from '@idx/protocol/config-sync-check';
import { useLab } from '../store/labs';
import { LogHealth } from './LogHealth';
import { LogViewer } from './LogViewer';
import { groupPrefix, type MetricsWeek } from '@idx/protocol/observability';
import { preload, type MainDiagnostics } from '../host/preload';
import type { GeminiCheck, ShellEnvStatus } from '../host/rpc';
import { compactTime, formatBytes, formatDuration } from '../lib/format';
import { SUPERVISOR } from '@idx/protocol/config-supervisor';
import { productName } from '../lib/productName';
import { errorMessage, useAsync } from '../lib/useAsync';
import { openReport } from '../obs/obs';
import { useClient } from '../store/context';
import { modelLabel } from '../composer/models';
import type { ModelInfo } from '../host/rpc';
import { AsyncBoundary, Badge, Button, EmptyState, Fold, FoldAllTextButton, FoldChevron, FoldHeader, SkeletonList, toast, type FoldMemory, useFold, useFoldGroup } from '../ui';
import { Card, Row } from './parts';
import { PageActions } from './pages/headSlot';
import { ActionRow, Section, Sections, SwitchRow } from './row';
import { RunningNow } from './RunningNow';
import { SupervisorCard } from './SupervisorCard';
import { SyncCheckCard } from './SyncCheckCard';
import { ListFilter, NoMatches, ShowAllButton, useCappedList } from '../ui/ListControls';

const errorText = (e: ErrorRecord): string => `${e.message} ${e.component} ${e.kind}`;

type ErrorRecord = MainDiagnostics['errors'][number];

const settle = <T,>(p: Promise<T>): Promise<T | null> => p.catch(() => null);

/** ticket 520: the Sync check list; the whole section is absent while Labs ▸ Sync check is Off. */
function SyncCheckSection() {
  const lab = useLab(SYNC_CHECK.labId);
  return lab.state === 'off' ? null : <Section name={SYNC_CHECK.copy.title} bare><SyncCheckCard /></Section>;
}

/**
 * Settings ▸ Diagnostics (tickets 67, 1165): health, what is running, the Supervisor and approvals, the real-CLI check, log health, the Sync check, versions,
 * budgets vs measured timings, disk use, recent errors, Mac permissions, the tools PATH and the index rebuild. Everything here is local; nothing is sent anywhere.
 * Refresh, Show logs and Report an issue sit in the page head. ticket 1419: Show logs opens the Logs section here (readable lines), never a
 * folder of `.jsonl` files in Finder that macOS has no app for.
 */
export function useDiagnosticsData() {
  const client = useClient();
  return useAsync(async () => {
    const [main, host, claude, gemini, week] = await Promise.all([
      preload().obs.diagnostics(),
      settle(client.call('diagnostics.info', {})),
      settle(client.call('claude.check', {})),
      settle(client.call('gemini.check', {})),
      settle(client.call('metrics.week', {})),
    ]);
    return { main, host, claude, gemini, week };
  }, [client]);
}

export type DiagnosticsData = NonNullable<ReturnType<typeof useDiagnosticsData>['data']>;

export function Diagnostics() {
  const data = useDiagnosticsData();
  const healthOn = useLab(HEALTH.labId).allows();
  // Ticket 1751: the disk figures are measured in the background; ask again until they are in.
  const measuring = data.data?.main.disk.measuring === true;
  const retryDisk = data.retry;
  useEffect(() => {
    if (!measuring) return;
    const t = window.setTimeout(retryDisk, OBSERVABILITY.page.measureAgainMs);
    return () => window.clearTimeout(t);
  }, [measuring, data.data, retryDisk]);
  const d = data.data;
  // Diagnostics can sit below another page's content (About and updates), so opening Logs scrolls to it; the margin keeps its
  // picker clear of the pane's top fade.
  const [logsOpen, setLogsOpen] = useState(false);
  const logsRef = useRef<HTMLDivElement>(null);
  // Scrolls the settings pane (only it: scrollIntoView would also move the Settings dialog) to the Logs section; run again once the
  // first lines are in, since the page above can still settle while the log is read.
  const scrollToLogs = useCallback(() => {
    const el = logsRef.current;
    if (!el) return;
    let pane = el.parentElement;
    while (pane && !/(auto|scroll)/.test(getComputedStyle(pane).overflowY)) pane = pane.parentElement;
    if (pane) pane.scrollTop += el.getBoundingClientRect().top - pane.getBoundingClientRect().top - OBSERVABILITY.viewer.topGapPx;
  }, []);
  const scrolledOnce = useRef(false);
  useEffect(() => { scrolledOnce.current = false; if (logsOpen) scrollToLogs(); }, [logsOpen, scrollToLogs]);
  const onLogsLoaded = useCallback(() => { if (!scrolledOnce.current) { scrolledOnce.current = true; scrollToLogs(); } }, [scrollToLogs]);
  return (
    <Sections>
      <PageActions>
        <Button size="sm" variant="secondary" onClick={data.retry}><RefreshCw aria-hidden />Refresh</Button>
        <Button size="sm" variant="secondary" aria-expanded={logsOpen} data-testid="diagnostics-show-logs" onClick={() => setLogsOpen((o) => !o)}><FileText aria-hidden />{logsOpen ? OBSERVABILITY.viewer.copy.hide : HOST_WINDOW.showLogs}</Button>
        <Button size="sm" variant="secondary" onClick={openReport}>Report an issue…</Button>
      </PageActions>
      <p className="flex items-center gap-1.5 type-meta text-muted-foreground"><ShieldCheck aria-hidden className="size-icon" />Stays on this Mac. No chats, prompts or file contents are recorded.</p>
      <AsyncBoundary status={data.status} error={data.error} isEmpty={!d} onRetry={data.retry} errorTitle="Diagnostics didn't load" empty={null}
        skeleton={<SkeletonList rows={4} label="Loading diagnostics" />}>{null}</AsyncBoundary>
      {logsOpen ? <div ref={logsRef} data-diagnostics-logs><Section name={OBSERVABILITY.viewer.copy.title} bare><LogViewer onLoaded={onLogsLoaded} /></Section></div> : null}
      {d ? (
        <Section name="Health">
          <Row label="Background service" description={d.main.host.lastDown ? OBSERVABILITY.page.lastStopped(compactTime(d.main.host.lastDown.ts, Date.now()), d.main.host.lastDown.reason) : undefined} compact>
            <span className="flex items-center gap-2">
              <Value>{d.host ? OBSERVABILITY.page.up(formatDuration(d.host.uptimeMs), formatBytes(d.host.memory.rssBytes)) : OBSERVABILITY.page.unreachable}</Value>
              {d.host ? (
                <Fold id="diag-host-details" label={OBSERVABILITY.page.details} headerClassName="type-meta">
                  <span className="block pl-6 type-meta text-muted-foreground">
                    {OBSERVABILITY.page.process(d.host.pid)}
                  </span>
                </Fold>
              ) : null}
            </span>
          </Row>
          <Row label="Restarts since launch" compact><Value>{String(d.main.host.restarts)}</Value></Row>
          <Row label="Chats" compact><Value>{d.host ? chatHealthLine(d.host.sessions) : '—'}</Value></Row>
          <Row label="Terminals open" compact><Value>{d.host ? String(d.host.terminals) : '—'}</Value></Row>
          <Row label="App process" compact><Value>{OBSERVABILITY.page.up(formatDuration(d.main.main.uptimeMs), formatBytes(d.main.main.rssBytes))}</Value></Row>
          <Row label="Crash reports kept" description={OBSERVABILITY.crashes.kept} compact><Value>{String(d.main.crashDumps)}</Value></Row>
        </Section>
      ) : null}
      <Section name={CHAT_PROCESSES.section} bare><RunningNow /></Section>
      <Section name={SUPERVISOR.copy.section} bare><SupervisorCard /></Section>
      <Section name="Approvals log"><ApprovalsLog /></Section>
      <Section name={BYPASS_HELD.copy.logTitle} bare><BypassLog /></Section>
      <Section name={REAL_SMOKE.copy.section}><RealCliCheck /></Section>
      {healthOn ? <Section name={HEALTH.copy.section} bare><LogHealth /></Section> : null}
      <SyncCheckSection />
      {d ? (
        <>
          <Section name="Performance"><Performance week={d.week} startupMs={d.main.startupMs} /></Section>
          <Section name="Disk">
            <Row label="Data folder" description={d.main.dataDir} compact><Value>{d.main.disk.measuring && d.main.disk.totalBytes === 0 ? OBSERVABILITY.page.measuring : formatBytes(d.main.disk.totalBytes)}</Value></Row>
            {d.main.disk.parts.filter((p) => p.bytes > 0).map((p) => <Row key={p.label} label={p.label} compact><Value>{formatBytes(p.bytes)}</Value></Row>)}
          </Section>
        </>
      ) : null}
      <Section name="Tools PATH"><ToolsPath /></Section>
      <Section name="Rebuild indexes"><RebuildIndexes /></Section>
    </Sections>
  );
}

/** ticket 1680: the Versions rows, for Data and about > Report a problem (they left this page: a person reads them to report a bug). */
export function VersionsRows({ d }: { d: DiagnosticsData }) {
  return (
    <>
      <Row label={d.main.app.name} compact><Value>{d.main.app.version}{d.main.app.packaged ? '' : ' (not packaged)'}</Value></Row>
      <Row label="Background service version" compact><Value>{d.host ? `${d.host.hostVersion} · protocol ${d.host.protocol} · Node ${d.host.nodeVersion}` : 'Not reachable'}</Value></Row>
      <Row label="Electron" compact><Value>{`${d.main.runtime.electron} · Chromium ${d.main.runtime.chrome} · Node ${d.main.runtime.node}`}</Value></Row>
      <Row label="Claude Code" description={d.claude?.path} compact><Value>{d.claude?.found ? d.claude.version ?? 'found' : 'Not found'}</Value></Row>
      {!d.claude?.found && d.claude?.tried?.length ? (
        <Fold id="diagnostics-claude-places" label={CLAUDE_CLI.checkedHeading(d.claude.tried.length)} data-testid="claude-checked-places" panelClassName="px-2 pb-2">
          <ul className="flex flex-col gap-0.5 type-code text-muted-foreground">{d.claude.tried.map((t) => <li key={t} className="break-all">{t}</li>)}</ul>
        </Fold>
      ) : null}
      <GeminiCliRow gemini={d.gemini} />
      {Object.entries(d.host?.sdk ?? {}).map(([name, v]) => <Row key={name} label={name} compact><Value>{v}</Value></Row>)}
      <Row label="macOS" compact><Value>{`${d.main.os.release} · ${d.main.os.arch}`}</Value></Row>
    </>
  );
}

/** ticket 1680: the recent-errors list, for Data and about > Report a problem. */
export function RecentErrorsList({ d, onCleared }: { d: DiagnosticsData; onCleared: () => void }) {
  return <RecentErrors errors={d.main.errors} onCleared={onCleared} />;
}

/**
 * ticket 107: the installed Gemini CLI, with a calm note when it is newer than the versions the app was verified against
 * (GEMINI_CLI.verified). Nothing is blocked: the CLI auto-updates and usually keeps working.
 */
function GeminiCliRow({ gemini }: { gemini: GeminiCheck | null }) {
  const newer = gemini?.found === true && geminiVersionStatus(gemini.version) === 'newer';
  const note = newer ? GEMINI_CLI.newerNotice.replace('{product}', productName()).replace('{max}', GEMINI_CLI.verified.max) : undefined;
  return (
    <Row label="Gemini CLI" description={[gemini?.path, note].filter(Boolean).join(' · ') || undefined} compact>
      <span className="flex items-center gap-2" data-testid="gemini-cli-version">
        <Value>{gemini?.found ? gemini.version ?? 'found' : 'Not found'}</Value>
        {newer ? <Badge>Newer than checked</Badge> : null}
      </span>
    </Row>
  );
}

/** Where children's PATH came from: login shell or the fallback, how long it took, whether it timed out. */
export const shellEnvSummary = (e: ShellEnvStatus): string =>
  `${e.source === 'login-shell' ? 'login shell' : 'fallback'} · ${e.shell} · ${Math.round(e.durationMs)} ms${e.timedOut ? ' · timed out' : ''}`;

/** Where children's PATH came from, with the button that reads the login shell again (what Accounts & CLIs did before): `shellEnv.refresh` once per press. */
function ToolsPath() {
  const client = useClient();
  const status = useAsync(() => client.call('shellEnv.status', {}), [client]);
  const [env, setEnv] = useState<ShellEnvStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    setBusy(true);
    try {
      setEnv(await client.call('shellEnv.refresh', {}));
    } catch (err) {
      toast({ title: "Couldn't refresh the shell environment", description: errorMessage(err), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  const shell = env ?? status.data ?? null;
  return (
    <>
      <Row label="Tools PATH" description={shell?.path} compact><Value>{shell ? shellEnvSummary(shell) : 'Not resolved'}</Value></Row>
      <ActionRow k="action:refreshLoginShell" action="Refresh tool paths" busy={busy} onClick={() => void refresh()} />
    </>
  );
}

/** One button for both search indexes (chat text `search.rebuild`, past chats `recall.rebuild`). An index that is switched off is left alone, as its own button was disabled then. */
function RebuildIndexes() {
  const client = useClient();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const [search, recall] = await Promise.all([settle(client.call('search.status', {})), settle(client.call('recall.status', {}))]);
      const jobs: Promise<unknown>[] = [];
      if (search?.enabled !== false && search?.state !== 'building') jobs.push(client.call('search.rebuild', {}));
      if (recall?.enabled !== false && recall?.state !== 'building') jobs.push(client.call('recall.rebuild', {}));
      const done = await Promise.allSettled(jobs);
      const bad = done.find((r): r is PromiseRejectedResult => r.status === 'rejected');
      if (bad) toast({ title: "Couldn't rebuild", description: errorMessage(bad.reason), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  return <ActionRow k="action:rebuildIndexes" action="Rebuild" busy={busy} onClick={() => void run()} />;
}

/** Ticket 709: the daily real-CLI check: the switch (Off by default, a home row) and the last run, one row per CLI. */
function RealCliCheck() {
  const client = useClient();
  const C = REAL_SMOKE.copy;
  const status = useAsync(() => client.call('smoke.last', {}), [client]);
  const last = status.data?.runs[0];
  const label: Record<string, string> = { pass: C.pass, fail: C.fail, 'signed-out': C.signedOut, timeout: C.timeout, missing: C.missing };
  return (
    <>
      {last ? (
        <>
          <Row label={C.lastRun(new Date(last.at).toLocaleString())} description={C.handCommand} compact><Value>{`${last.results.filter((r) => r.status === 'pass').length} of ${last.results.filter((r) => r.status !== 'missing').length} answered`}</Value></Row>
          {last.results.map((r) => (
            <Row key={r.cli} label={r.cli} description={r.detail} compact>
              <span className="flex items-center gap-2" data-testid={`smoke-${r.cli}`}>
                <Value>{[r.version, r.status === 'missing' ? null : `${(r.ms / UNITS.secondMs).toFixed(1)} s`].filter(Boolean).join(' · ')}</Value>
                {r.harness === 'newer' ? <Badge>{C.checkHarness}</Badge> : null}
                <Badge>{label[r.status] ?? r.status}</Badge>
              </span>
            </Row>
          ))}
        </>
      ) : status.status === 'ready' ? <Row label={C.none} description={C.handCommand} compact><span /></Row> : null}
    </>
  );
}

const Value = ({ children }: { children: ReactNode }) => <span className="shrink-0 text-right type-meta tabular-nums text-muted-foreground">{children}</span>;

/** Budgets (PERF.budgets) next to the latest and average measured values. */
function Performance({ week, startupMs }: { week: MetricsWeek | null; startupMs: number | null }) {
  const t = week?.timings ?? {};
  const rows: Array<{ id: string; label: string; budget: number | null; last: number | null; avg: number | null; n: number }> = [
    { id: 'startup', label: 'Startup → usable', budget: PERF.budgets.interactiveMs, last: t.startup?.lastMs ?? startupMs, avg: t.startup?.avgMs ?? null, n: t.startup?.count ?? 0 },
    { id: 'chatSwitch', label: 'Chat switch', budget: PERF.budgets.chatSwitchMs, last: t.chatSwitch?.lastMs ?? null, avg: t.chatSwitch?.avgMs ?? null, n: t.chatSwitch?.count ?? 0 },
    { id: 'firstToken', label: 'First token (send → first words)', budget: null, last: t.firstToken?.lastMs ?? null, avg: t.firstToken?.avgMs ?? null, n: t.firstToken?.count ?? 0 },
  ];
  return (
    <>
      {rows.map((r) => {
        const over = r.budget !== null && r.last !== null && r.last > r.budget;
        return (
          <Row key={r.id} label={r.label} description={`${r.budget === null ? 'No budget (depends on the model)' : `Budget ${r.budget} ms`}${r.n ? ` · ${r.n} measured this week, average ${r.avg} ms` : ''}`} compact>
            <span className="flex items-center gap-2">
              {r.last === null ? <Value>not measured yet</Value> : <Value>{`${r.last} ms`}</Value>}
              {r.budget !== null && r.last !== null ? <Badge tone={over ? 'neutral' : 'ok'}>{over ? 'Over' : 'OK'}</Badge> : null}
            </span>
          </Row>
        );
      })}
    </>
  );
}

/** ticket 155: one row of "Your week" per model, by name: an alias and the id it resolves to share a row. */
export interface ModelWeek { name: string; ids: string[]; tokensIn: number; tokensOut: number; cost: number }

/** ticket 155: this week's tokens and cost split by the model that answered each turn (named from the chat's list). */
export function usageByModel(week: MetricsWeek, models: readonly ModelInfo[]): ModelWeek[] {
  const cost = groupPrefix(week, 'cost.');
  const tokensIn = groupPrefix(week, 'tokens.in.');
  const tokensOut = groupPrefix(week, 'tokens.out.');
  const rows = new Map<string, ModelWeek>();
  for (const id of new Set([...Object.keys(cost), ...Object.keys(tokensIn), ...Object.keys(tokensOut)])) {
    // Turns on the agent's own pick that named no model were counted under its alias: "Auto", not today's default.
    const name = id === MODELS.defaultAlias || id === MODELS.autoAlias ? MODELS.autoLabel : modelLabel(id, models);
    const row = rows.get(name) ?? { name, ids: [], tokensIn: 0, tokensOut: 0, cost: 0 };
    row.ids.push(id);
    row.tokensIn += tokensIn[id] ?? 0;
    row.tokensOut += tokensOut[id] ?? 0;
    row.cost += cost[id] ?? 0;
    rows.set(name, row);
  }
  return [...rows.values()].sort((a, b) => b.tokensIn + b.tokensOut - (a.tokensIn + a.tokensOut));
}

/** One recent error: the one fold primitive (ticket 251), its state kept by the list so Expand all can reach it. */
function ErrorRow({ e, memory }: { e: ErrorRecord; memory: FoldMemory }) {
  const fold = useFold(e.id, false, { memory });
  return (
    <li className="border-b border-border last:border-b-0">
      <FoldHeader fold={fold} className="items-start px-4 py-2 state-fill">
        <FoldChevron open={fold.open} className="mt-0.5" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">{e.message}</span>
          <span className="block text-xs text-muted-foreground">{`${new Date(e.lastTs ?? e.ts).toLocaleString()} · ${e.component} · ${e.kind}${e.count > 1 ? ` · ×${e.count}` : ''}`}</span>
        </span>
      </FoldHeader>
      {fold.open ? (
        <pre {...fold.panelProps} aria-label="Error details" className="mx-4 mb-3 max-h-licence-text-max overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-well p-3 type-code text-well-foreground">
          {[`version ${e.version}`, `first ${new Date(e.ts).toISOString()}`, ...Object.entries(e.context).map(([k, v]) => `${k} ${v}`), '', e.stack ?? '(no stack)'].join('\n')}
        </pre>
      ) : null}
    </li>
  );
}

function RecentErrors({ errors, onCleared }: { errors: ErrorRecord[]; onCleared: () => void }) {
  const group = useFoldGroup();
  // ticket 76: the newest few, "Show all N", and a filter once there are many (rows expand, so no virtualising).
  const list = useCappedList(errors, { cap: LIST_CAPS.errors, text: errorText });
  if (errors.length === 0) return <EmptyState compact icon={ShieldCheck} title="No errors recorded" description={`${productName()} keeps the last ${OBSERVABILITY.errors.maxRecords} for ${OBSERVABILITY.errors.retentionDays} days.`} />;
  const clear = async () => {
    await preload().obs.clearErrors().then(onCleared, (e: unknown) => toast({ title: "Couldn't clear errors", description: e instanceof Error ? e.message : String(e), tone: 'error' }));
  };
  const ids = list.shown.map((e) => e.id);
  return (
    <div className="flex flex-col gap-2">
      {list.filterable ? <ListFilter label="Filter errors" value={list.query} onChange={list.setQuery} /> : null}
      {/* ticket 251: Expand all / Collapse all once there are enough rows to be worth it. */}
      {ids.length >= FOLDS.settingsMinRows ? (
        <div className="flex justify-end">
          <FoldAllTextButton allOpen={group.allOpen(ids)} onToggle={() => group.setAll(ids, !group.allOpen(ids))} expandLabel={FOLDS.copy.expandAll} collapseLabel={FOLDS.copy.collapseAll} />
        </div>
      ) : null}
      <Card>
        <NoMatches list={list} noun="errors" />
        <ul aria-label="Recent errors">
          {list.shown.map((e) => <ErrorRow key={e.id} e={e} memory={group.memoryFor(e.id)} />)}
        </ul>
      </Card>
      <div className="flex items-center justify-between"><ShowAllButton list={list} noun="errors" /><span className="flex-1" /><Button size="sm" variant="ghost" onClick={() => void clear()}>Clear errors</Button></div>
    </div>
  );
}
