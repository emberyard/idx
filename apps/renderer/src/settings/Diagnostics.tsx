import { FileArchive, FolderOpen, RefreshCw, ShieldCheck } from 'lucide-react';
import { ApprovalsLog, BypassLog } from './ApprovalSettings';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { type ReactNode, useState } from 'react';
import { ACCOUNTS, APPROVALS, FOLDS, GEMINI_CLI, geminiVersionStatus, LIST_CAPS, MODELS, HEALTH, OBSERVABILITY, PERF, REAL_SMOKE, SIMPLER, TIME_LEDGER, UNITS, USAGE_LEDGER } from '#config';
import { SYNC_CHECK } from '@idx/protocol/config-sync-check';
import { useLab, useSimpler } from '../store/labs';
import { LogHealth } from './LogHealth';
import { groupPrefix, sumPrefix, type MetricsWeek } from '@idx/protocol/observability';
import { preload, type MainDiagnostics } from '../host/preload';
import type { GeminiCheck, ShellEnvStatus } from '../host/rpc';
import { formatBytes, formatDuration, formatTokens, formatUsd } from '../lib/format';
import { SUPERVISOR } from '@idx/protocol/config-supervisor';
import { productName } from '../lib/productName';
import { useAsync } from '../lib/useAsync';
import { openReport } from '../obs/obs';
import { useActions, useClient, useIdx } from '../store/context';
import { modelLabel } from '../composer/models';
import type { ModelInfo } from '../host/rpc';
import { cn } from '../lib/cn';
import { AsyncBoundary, Badge, Button, EmptyState, FOLD_HEADER, FoldAllTextButton, FoldChevron, type FoldMemory, SkeletonList, Switch, toast, useFold, useFoldGroup } from '../ui';
import { Card, Row, Section } from './parts';
import { UsageMeter } from '../accounts/parts';
import { RunningNow } from './RunningNow';
import { SupervisorCard } from './SupervisorCard';
import { SyncCheckCard } from './SyncCheckCard';
import { HistoryCards } from './DiagnosticsHistory';
import { autoLabel, limitWhy, useAccountMeta, useAccountMetaFeed } from '../accounts/meta';
import { ListFilter, NoMatches, ShowAllButton, useCappedList } from '../ui/ListControls';

const errorText = (e: ErrorRecord): string => `${e.message} ${e.component} ${e.kind}`;

type ErrorRecord = MainDiagnostics['errors'][number];

const settle = <T,>(p: Promise<T>): Promise<T | null> => p.catch(() => null);

/**
 * ticket 67 Settings ▸ Diagnostics: versions, host health, budgets vs measured timings, disk use, "Your week" (aggregate
 * counts only) and the recent error records. Everything here is local; nothing is sent anywhere.
 */
/** ticket 737 (Simpler layout): the one door to "Where did my time go" in Settings (⌘K is the other); the sidebar clock and Settings ▸ Time are gone. */
function TimeCard() {
  const actions = useActions();
  return (
    <Card>
      <Row label={SIMPLER.copy.timeCardTitle} description={SIMPLER.copy.timeCardBody}>
        <Button size="sm" variant="outline" data-testid="time-open" onClick={() => actions.openSettings('time')}>{SIMPLER.copy.timeCardOpen}</Button>
      </Row>
    </Card>
  );
}

/** ticket 520: the Sync check list; the whole section is absent while Labs ▸ Sync check is Off. */
function SyncCheckSection() {
  const lab = useLab(SYNC_CHECK.labId);
  return lab.state === 'off' ? null : <Section title={SYNC_CHECK.copy.title}><SyncCheckCard /></Section>;
}

export function Diagnostics() {
  const client = useClient();
  const simpler = useSimpler();
  const data = useAsync(async () => {
    const [main, host, claude, gemini, week, shellEnv] = await Promise.all([
      preload().obs.diagnostics(),
      settle(client.call('diagnostics.info', {})),
      settle(client.call('claude.check', {})),
      settle(client.call('gemini.check', {})),
      settle(client.call('metrics.week', {})),
      settle(client.call('shellEnv.status', {})),
    ]);
    return { main, host, claude, gemini, week, shellEnv };
  }, [client]);
  const healthOn = useLab(HEALTH.labId).allows();
  const d = data.data;
  return (
    <div className="flex flex-col gap-6">
      {simpler ? <TimeCard /> : null}
      <div className="flex flex-wrap items-center gap-2">
        <p className="flex flex-1 items-center gap-1.5 text-xs text-muted-foreground"><ShieldCheck aria-hidden className="size-icon" />Stays on this Mac. No chats, prompts or file contents are recorded.</p>
        <Button size="sm" variant="outline" onClick={data.retry}><RefreshCw aria-hidden />Refresh</Button>
        <Button size="sm" variant="outline" onClick={() => void preload().obs.revealLogs()}><FolderOpen aria-hidden />Show logs</Button>
        <Button size="sm" onClick={openReport}><FileArchive aria-hidden />Report an issue…</Button>
      </div>
      <AsyncBoundary status={data.status} error={data.error} isEmpty={false} onRetry={data.retry} errorTitle="Diagnostics didn't load" empty={null}
        skeleton={<SkeletonList rows={4} label="Loading diagnostics" />}>
        {d ? (
          <>
            <Section title="Your week"><YourWeek week={d.week} errorsThisWeek={d.main.errorsThisWeek} /></Section>
            <Section title="Versions">
              <Card>
                <Row label={d.main.app.name} compact><Value>{d.main.app.version}{d.main.app.packaged ? '' : ' (not packaged)'}</Value></Row>
                <Row label="Background service" compact><Value>{d.host ? `${d.host.hostVersion} · protocol ${d.host.protocol} · Node ${d.host.nodeVersion}` : 'Not reachable'}</Value></Row>
                <Row label="Electron" compact><Value>{`${d.main.runtime.electron} · Chromium ${d.main.runtime.chrome} · Node ${d.main.runtime.node}`}</Value></Row>
                <Row label="Claude Code" description={d.claude?.path} compact><Value>{d.claude?.found ? d.claude.version ?? 'found' : 'Not found'}</Value></Row>
                <GeminiCliRow gemini={d.gemini} />
                {Object.entries(d.host?.sdk ?? {}).map(([name, v]) => <Row key={name} label={name} compact><Value>{v}</Value></Row>)}
                <Row label="macOS" compact><Value>{`${d.main.os.release} · ${d.main.os.arch}`}</Value></Row>
              </Card>
            </Section>
            <Section title="Health">
              <Card>
                <Row label="Background service" description={d.main.host.lastDown ? `Last stopped ${new Date(d.main.host.lastDown.ts).toLocaleString()}: ${d.main.host.lastDown.reason}` : undefined} compact>
                  <Value>{d.host ? `up ${formatDuration(d.host.uptimeMs)} · ${formatBytes(d.host.memory.rssBytes)} · pid ${d.host.pid}` : 'Not reachable'}</Value>
                </Row>
                <Row label="Restarts since launch" compact><Value>{String(d.main.host.restarts)}</Value></Row>
                <Row label="Chats" compact><Value>{d.host ? `${d.host.sessions.live} running · ${d.host.sessions.working} working · ${d.host.sessions.total} total` : '—'}</Value></Row>
                <Row label="Tools PATH" description={d.shellEnv?.path} compact>
                  <Value>{d.shellEnv ? shellEnvSummary(d.shellEnv) : 'Not resolved'}</Value>
                </Row>
                <Row label="Terminals open" compact><Value>{d.host ? String(d.host.terminals) : '—'}</Value></Row>
                <Row label="App process" compact><Value>{`up ${formatDuration(d.main.main.uptimeMs)} · ${formatBytes(d.main.main.rssBytes)}`}</Value></Row>
                <Row label="Crash reports kept" description={`In ${OBSERVABILITY.crashes.dir}/ inside the data folder; never uploaded.`} compact><Value>{String(d.main.crashDumps)}</Value></Row>
              </Card>
            </Section>
            {healthOn ? <Section title={HEALTH.copy.section}><LogHealth /></Section> : null}
            <Section title="Running now"><RunningNow /></Section>
            <Section title={SUPERVISOR.copy.section}><SupervisorCard /></Section>
            <Section title={BYPASS_HELD.copy.logTitle}><BypassLog /></Section>
            <Section title={APPROVALS.section}><ApprovalsLog /></Section>
            <Section title={REAL_SMOKE.copy.section}><RealCliCheck /></Section>
            <Section title="Account usage"><AccountUsage /></Section>
            <Section title="Performance"><Performance week={d.week} startupMs={d.main.startupMs} /></Section>
            <Section title={USAGE_LEDGER.strings.title}><UsageLedgerCard /></Section>
            <Section title={TIME_LEDGER.copy.title}><TimeLedgerCard /></Section>
            <HistoryCards />
            <SyncCheckSection />
            <Section title="Disk">
              <Card>
                <Row label="Data folder" description={d.main.dataDir} compact><Value>{formatBytes(d.main.disk.totalBytes)}</Value></Row>
                {d.main.disk.parts.filter((p) => p.bytes > 0).map((p) => <Row key={p.label} label={p.label} compact><Value>{formatBytes(p.bytes)}</Value></Row>)}
              </Card>
            </Section>
            <Section title={`Recent errors (${d.main.errors.length})`}>
              <RecentErrors errors={d.main.errors} onCleared={data.retry} />
            </Section>
          </>
        ) : null}
      </AsyncBoundary>
    </div>
  );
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

/**
 * ticket 78: each account's last usage as Claude reported it (rate limit events; nothing is polled), with the plan the
 * CLI reports. Accounts that never reported any are left out.
 */
function AccountUsage() {
  const client = useClient();
  useAccountMetaFeed(client);
  const profiles = useIdx((s) => s.profiles);
  const usage = useAccountMeta((s) => s.usage);
  const details = useAccountMeta((s) => s.details);
  const rows = profiles.filter((p) => usage[p.id]?.windows.some((w) => w.percent !== undefined) || usage[p.id]?.last !== undefined);
  if (rows.length === 0) return <p className="text-xs text-muted-foreground">No account has reported usage yet. Claude reports it with its replies.</p>;
  return (
    <Card>
      {rows.map((p) => {
        const last = usage[p.id]!.last;
        return (
          <Row key={p.id} label={p.label}
            description={<><span>{`${autoLabel(p, details[p.id])} · reported ${new Date(usage[p.id]!.updatedAt).toLocaleString()}`}</span>
              <span className="block" data-testid="last-rate-event" data-account={p.id}>
                {ACCOUNTS.copy.lastEventTitle}: {last ? ACCOUNTS.copy.lastEvent(last.status, last.type, last.percent, last.resetsAt !== undefined ? new Date(last.resetsAt).toLocaleString() : null,
                  [last.overageStatus ? `extra usage ${last.overageStatus}` : null, last.isUsingOverage ? 'using extra usage' : null].filter(Boolean).join(', ') || null) : ACCOUNTS.copy.lastEventNone}
              </span>
              <span className="block" data-testid="limit-why" data-account={p.id}>{limitWhy(usage[p.id], Date.now()) ?? ACCOUNTS.copy.limitWhyNone}</span></>}>
            <UsageMeter usage={usage[p.id]} className="w-1/2 min-w-48 shrink-0" />
          </Row>
        );
      })}
    </Card>
  );
}

/**
 * Ticket 496: the usage ledger's switch, size, Export and Reset. Local only; the rows hold counts, ids and names. Reset asks
 * once, inline (no native dialog).
 */
function UsageLedgerCard() {
  const client = useClient();
  const C = USAGE_LEDGER.strings;
  const status = useAsync(() => client.call('usage.status', {}), [client]);
  const [confirming, setConfirming] = useState(false);
  const fail = (title: string) => (err: unknown) => { toast({ title, description: err instanceof Error ? err.message : String(err), tone: 'error' }); };
  const st = status.data;
  return (
    <Card>
      <Row label={C.switchLabel} description={st ? (st.enabled ? C.switchOn : C.switchOff) : C.blurb} compact>
        <Switch aria-label={C.switchLabel} checked={st?.enabled ?? true} disabled={status.status !== 'ready'}
          onChange={(e) => { void client.call('settings.set', { usageTracking: e.target.checked }).then(status.retry, fail("Setting wasn't saved")); }} />
      </Row>
      <Row label="Saved" description={C.blurb} compact>
        <span className="flex items-center gap-2">
          <Value>{st ? (st.rows === 0 ? C.none : `${C.count(st.rows)}${st.since ? ` · ${C.since(st.since)}` : ''}`) : '—'}</Value>
          <Button size="sm" variant="outline" disabled={!st || st.rows === 0}
            onClick={() => { void client.call('usage.export', {}).then((r) => { toast({ title: C.exported(r.path) }); }, fail(C.exportFailed)); }}>{C.exportLabel}</Button>
          {confirming ? (
            <>
              <span className="text-xs text-muted-foreground">{C.resetConfirm}</span>
              <Button size="sm" variant="destructive" onClick={() => { setConfirming(false); void client.call('usage.reset', {}).then(() => { toast({ title: C.resetDone }); status.retry(); }, fail("Couldn't reset")); }}>Delete</Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>Cancel</Button>
            </>
          ) : <Button size="sm" variant="ghost" disabled={!st || st.rows === 0} onClick={() => setConfirming(true)}>{C.resetLabel}</Button>}
        </span>
      </Row>
    </Card>
  );
}

/** Ticket 709: the daily real-CLI check: the switch (Off by default) and the last run, one row per CLI. */
function RealCliCheck() {
  const client = useClient();
  const C = REAL_SMOKE.copy;
  const status = useAsync(() => client.call('smoke.last', {}), [client]);
  const st = status.data;
  const last = st?.runs[0];
  const label: Record<string, string> = { pass: C.pass, fail: C.fail, 'signed-out': C.signedOut, timeout: C.timeout, missing: C.missing };
  return (
    <Card>
      <Row label={C.switchLabel} description={st ? (st.enabled ? C.switchOn : C.switchOff) : undefined} compact>
        <Switch aria-label={C.switchLabel} checked={st?.enabled ?? false} disabled={status.status !== 'ready'}
          onChange={(e) => { void client.call('settings.set', { dailyRealCliCheck: e.target.checked }).then(status.retry, (err: unknown) => { toast({ title: "Setting wasn't saved", description: err instanceof Error ? err.message : String(err), tone: 'error' }); }); }} />
      </Row>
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
      ) : <Row label={C.none} description={C.handCommand} compact><span /></Row>}
    </Card>
  );
}

/**
 * ticket 732: the time ledger's size, Export (JSON, CSV) and Reset, next to the usage ledger whose switch it shares. Reset asks once,
 * inline (no native dialog). The view itself is Settings ▸ Time.
 */
export function TimeLedgerCard() {
  const client = useClient();
  const actions = useActions();
  const C = TIME_LEDGER.copy;
  const status = useAsync(() => client.call('time.status', {}), [client]);
  const [confirming, setConfirming] = useState(false);
  const fail = (title: string) => (err: unknown) => { toast({ title, description: err instanceof Error ? err.message : String(err), tone: 'error' }); };
  const st = status.data;
  const exp = (format: 'json' | 'csv') => { void client.call('time.export', { format }).then((r) => { toast({ title: C.exported(r.path) }); }, fail(C.exportFailed)); };
  return (
    <Card>
      <Row label={C.title} description={`${C.blurb} ${C.switchNote}`} compact>
        <Button size="sm" variant="outline" data-testid="time-open" onClick={() => actions.openSettings('time')}>{C.open}</Button>
      </Row>
      <Row label="Saved" compact>
        <span className="flex flex-wrap items-center justify-end gap-2" data-testid="time-ledger-card">
          <Value>{st ? (st.rows === 0 ? C.none : `${C.count(st.rows)}${st.since ? ` · ${C.since(st.since)}` : ''}`) : '—'}</Value>
          <Button size="sm" variant="outline" disabled={!st || st.rows === 0} onClick={() => exp('json')}>{C.exportJson}</Button>
          <Button size="sm" variant="outline" disabled={!st || st.rows === 0} onClick={() => exp('csv')}>{C.exportCsv}</Button>
          {confirming ? (
            <>
              <span className="text-xs text-muted-foreground">{C.resetConfirm}</span>
              <Button size="sm" variant="destructive" onClick={() => { setConfirming(false); void client.call('time.reset', {}).then(() => { toast({ title: C.resetDone }); status.retry(); }, fail("Couldn't reset")); }}>Delete</Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>Cancel</Button>
            </>
          ) : <Button size="sm" variant="ghost" disabled={!st || st.rows === 0} aria-label={C.resetAria} onClick={() => setConfirming(true)}>{C.resetLabel}</Button>}
        </span>
      </Row>
    </Card>
  );
}

const Value = ({ children }: { children: ReactNode }) => <span className="shrink-0 text-right font-mono text-xs tabular-nums text-muted-foreground">{children}</span>;

/** Budgets (PERF.budgets) next to the latest and average measured values. */
function Performance({ week, startupMs }: { week: MetricsWeek | null; startupMs: number | null }) {
  const t = week?.timings ?? {};
  const rows: Array<{ id: string; label: string; budget: number | null; last: number | null; avg: number | null; n: number }> = [
    { id: 'startup', label: 'Startup → usable', budget: PERF.budgets.interactiveMs, last: t.startup?.lastMs ?? startupMs, avg: t.startup?.avgMs ?? null, n: t.startup?.count ?? 0 },
    { id: 'chatSwitch', label: 'Chat switch', budget: PERF.budgets.chatSwitchMs, last: t.chatSwitch?.lastMs ?? null, avg: t.chatSwitch?.avgMs ?? null, n: t.chatSwitch?.count ?? 0 },
    { id: 'firstToken', label: 'First token (send → first words)', budget: null, last: t.firstToken?.lastMs ?? null, avg: t.firstToken?.avgMs ?? null, n: t.firstToken?.count ?? 0 },
  ];
  return (
    <Card>
      {rows.map((r) => {
        const over = r.budget !== null && r.last !== null && r.last > r.budget;
        return (
          <Row key={r.id} label={r.label} description={`${r.budget === null ? 'No budget (depends on the model)' : `Budget ${r.budget} ms`}${r.n ? ` · ${r.n} measured this week, average ${r.avg} ms` : ''}`} compact>
            <span className="flex items-center gap-2">
              {r.last === null ? <Value>not measured yet</Value> : <Value>{`${r.last} ms`}</Value>}
              {r.budget !== null && r.last !== null ? <Badge tone={over ? 'warning' : 'success'}>{over ? 'Over' : 'OK'}</Badge> : null}
            </span>
          </Row>
        );
      })}
    </Card>
  );
}

/** Seven days of aggregate counts (never content): what you did, what it cost, Claude vs Gemini. */
/** A local `YYYY-MM-DD` day key as a short weekday ("Mon"). */
const weekday = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short' });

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

function YourWeek({ week, errorsThisWeek }: { week: MetricsWeek | null; errorsThisWeek: number }) {
  const knownModels = useIdx((s) => s.models);
  if (!week) return <EmptyState compact icon={RefreshCw} title="Usage isn't available" description="The background service didn't answer. Try Refresh." />;
  const prompts = groupPrefix(week, 'prompts.');
  const chats = groupPrefix(week, 'chats.started.');
  const tools = Object.entries(groupPrefix(week, 'tools.')).sort((a, b) => b[1] - a[1]).slice(0, OBSERVABILITY.metrics.topToolsShown);
  const cost = groupPrefix(week, 'cost.');
  const tokensIn = groupPrefix(week, 'tokens.in.');
  const tokensOut = groupPrefix(week, 'tokens.out.');
  const models = usageByModel(week, knownModels);
  // Recorded errors this calendar week (main counts every kept record) plus chats that failed.
  const errorCount = errorsThisWeek + sumPrefix(week, 'errors.');
  const perDay = week.days.map((d) => ({ day: d.day, n: Object.entries(d.values).filter(([k]) => k.startsWith('prompts.')).reduce((s, [, v]) => s + v, 0) }));
  const peak = Math.max(1, ...perDay.map((d) => d.n));
  const stat = (label: string, value: string, hint?: string) => (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-lg border border-border bg-card px-3 py-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-lg font-semibold tabular-nums">{value}</span>
      {hint ? <span className="line-clamp-2 text-2xs text-subtle-foreground" title={hint}>{hint}</span> : null}
    </div>
  );
  const split = (m: Record<string, number>) => Object.entries(m).map(([k, v]) => `${k} ${v}`).join(' · ');
  return (
    <div className="flex flex-col gap-3" data-testid="your-week">
      <div className="grid grid-cols-2 gap-2 @lg:grid-cols-4">
        {stat('Prompts', String(sumPrefix(week, 'prompts.')), split(prompts) || undefined)}
        {stat('Chats started', String(sumPrefix(week, 'chats.started.')), split(chats) || undefined)}
        {stat('Turns', String(sumPrefix(week, 'turns.')))}
        {stat('Project switches', String(sumPrefix(week, 'projectSwitches')))}
        {stat('Approvals', String(sumPrefix(week, 'approvals')), `${sumPrefix(week, 'denials')} denied`)}
        {stat('Errors', String(errorCount))}
        {stat('Tokens', formatTokens(Object.values(tokensIn).reduce((a, b) => a + b, 0) + Object.values(tokensOut).reduce((a, b) => a + b, 0)))}
        {stat('Cost (estimate)', formatUsd(Object.values(cost).reduce((a, b) => a + b, 0)), 'API-equivalent, not a bill')}
      </div>
      {/* Each day is a quiet track with its fill and a weekday under it, so empty days read as "0", not as a broken rule. */}
      <div className="flex flex-col gap-1">
        <div aria-label="Prompts per day" role="img" className="flex h-row-slim items-end gap-1">
          {perDay.map((d) => (
            <div key={d.day} title={`${d.day}: ${d.n} prompts`} className="flex h-full flex-1 flex-col items-center justify-end gap-0.5">
              <span className="text-2xs tabular-nums text-subtle-foreground">{d.n}</span>
              <div className="flex w-full flex-1 items-end rounded-sm bg-muted">
                <div className="w-full rounded-sm bg-subtle-foreground" style={{ height: `${d.n > 0 ? Math.max(OBSERVABILITY.metrics.barMinPercent, (d.n / peak) * 100) : 0}%` }} />
              </div>
            </div>
          ))}
        </div>
        <div aria-hidden className="flex gap-1 text-2xs text-subtle-foreground">
          {perDay.map((d) => <span key={d.day} className="flex-1 text-center">{weekday(d.day)}</span>)}
        </div>
      </div>
      {tools.length > 0 || models.length > 0 ? (
        <Card>
          {tools.length > 0 ? <Row label="Top tools" compact><Value>{tools.map(([n, v]) => `${n} ${v}`).join(' · ')}</Value></Row> : null}
          {models.map((m) => (
            <Row key={m.name} label={`Model: ${m.name}`} compact>
              <Value>{`${formatTokens(m.tokensIn)} in · ${formatTokens(m.tokensOut)} out · ${formatUsd(m.cost)}`}</Value>
            </Row>
          ))}
        </Card>
      ) : null}
    </div>
  );
}

/** One recent error: the one fold primitive (ticket 251), its state kept by the list so Expand all can reach it. */
function ErrorRow({ e, memory }: { e: ErrorRecord; memory: FoldMemory }) {
  const fold = useFold(e.id, false, { memory });
  return (
    <li className="border-b border-border last:border-b-0">
      <button {...fold.buttonProps} className={cn(FOLD_HEADER, 'items-start px-4 py-2 hover:bg-sidebar-row-hover')}>
        <FoldChevron open={fold.open} className="mt-0.5" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">{e.message}</span>
          <span className="block text-2xs text-muted-foreground">{`${new Date(e.lastTs ?? e.ts).toLocaleString()} · ${e.component} · ${e.kind}${e.count > 1 ? ` · ×${e.count}` : ''}`}</span>
        </span>
      </button>
      {fold.open ? (
        <pre {...fold.panelProps} aria-label="Error details" className="mx-4 mb-3 max-h-licence-text-max overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-well p-3 font-mono text-2xs text-well-foreground">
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
