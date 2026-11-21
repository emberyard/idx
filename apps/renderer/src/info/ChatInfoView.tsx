import { AGENT_CHOICE_LABEL, CHAT_INFO, CLI_MARK, CONTEXT_MAP, MCP, MODEL_SWITCHER, USAGE_STRIP, type AgentChoice } from '#config';
import { BrandIcon } from '../ui/BrandIcon';
import { earlierLegs, type EarlierLeg } from '../chat/EarlierParts';
import { latestUsage } from '../chat/usage';
import { modelLabel } from '../composer/models';
import { CircleAlert, FileText, FolderOpen, Gauge, Image as ImageIcon, ShieldAlert, GitBranch, Laptop, RefreshCw, Smartphone } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import type { ContextMap, McpServer } from '../host/rpc';
import { useAccountMeta, planOf, resetText, shortEmail } from '../accounts/meta';
import { ContinueWithAccount } from '../accounts/ContinueWithAccount';
import { useBranchBadge, shortBranch } from '../chat/branchBadge';
import { latestContext, latestLimit } from '../chat/timeline';
import { detailsMemory } from '../details/detailsMemory';
import { allCalls, chatFiles, editedPath } from '../details/itemKinds';
import { useChatTimeline } from '../details/useChatItems';
import { cn } from '../lib/cn';
import { formatTokens, formatUsd } from '../lib/format';
import { chatTotals } from '../chat/chatTotals';
import { kindInfo } from '../store/profiles';
import { errorMessage } from '../lib/useAsync';
import { useNow } from '../lib/useNow';
import { useActions, useClient, useIdx } from '../store/context';
import { useChatSessionId } from '../store/chatScope';
import { EMPTY_MESSAGES } from '../store/store';
import { stripAccounts } from '../usage/stripModel';
import { setUsagePanelOpen } from '../usage/usagePanel';
import { capabilitiesOf, useAccountCapabilities } from '../accounts/capabilities';
import { agentOfSession, CliMark } from '../ui/CliMark';
import { Button, Fold, IconButton, Loader, Meter, Row as KitRow, Switch, TextLink, Tooltip, Truncate, toast } from '../ui';
import { barSegments, contextView, projectRelative, type ContextView, type SliceTone, type UsedCount, usedInChat } from './infoModel';

/**
 * ticket 1265: the chat's Details. One scrolling column of plain sections (no cards), hairlines between them: where the chat runs, how full its
 * context is and with what, its account's limits, what it used, its tool servers, and the files it wrote. Every number is reported by the
 * CLI or the host; a CLI that reports less says so.
 */
export function ChatInfoView() {
  // ticket 1273: inside a chat group, that group's chat; else the chat in front.
  const sessionId = useChatSessionId();
  const exists = useIdx((s) => (sessionId ? s.sessions[sessionId] !== undefined : false));
  if (!sessionId || !exists) return <p className="p-4 text-sm text-muted-foreground">{CHAT_INFO.noChat}</p>;
  return <ChatInfo key={sessionId} sessionId={sessionId} />;
}

type CliKey = keyof typeof CONTEXT_MAP.cli;

function useChatCli(sessionId: string): { key: CliKey | null; name: string } {
  const session = useIdx((s) => s.sessions[sessionId]);
  const profiles = useIdx((s) => s.profiles);
  if (!session || session.kind === 'shell') return { key: null, name: '' };
  const key = (agentOfSession(session, profiles) ?? session.kind) as CliKey;
  return { key, name: AGENT_CHOICE_LABEL[key] ?? key };
}

export function ChatInfo({ sessionId }: { sessionId: string }) {
  return (
    <div data-testid="chat-info" aria-label={CHAT_INFO.label} className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
      {/* Owner, 21 Nov: he directs agents and manages by exception, so Details leads with what he acts on: what the chat waits for,
          the limits, the results; then what fills the context, what it used, its tool servers, and where it runs. */}
      <WaitingSection sessionId={sessionId} />
      <LimitsSection sessionId={sessionId} />
      <OutputsSection sessionId={sessionId} />
      <ContextSection sessionId={sessionId} />
      <UsedSection sessionId={sessionId} />
      <ConnectorsSection sessionId={sessionId} />
      <EnvironmentSection sessionId={sessionId} />
    </div>
  );
}

/**
 * A section: its title on one line with the number that matters at the right (folded or not), then its rows. A press on the title folds
 * the section to that one line. A hairline between sections, none around. Folds are remembered on this Mac.
 */
function Section({ id, title, summary, action, children, defaultOpen = true }: { id: string; title: string; summary?: ReactNode; action?: ReactNode; children: ReactNode; defaultOpen?: boolean }) {
  return (
    <section aria-label={title} data-info-section={id} className="px-4 py-3">
      <Fold id={`info.${id}`} defaultOpen={defaultOpen} headerClassName="font-medium" panelClassName="flex flex-col gap-1 pb-1 pl-5" className="group/sec"
        label={<span className="flex min-w-0 flex-1 items-center gap-2"><span className="shrink-0 text-foreground">{title}</span>{summary !== undefined ? <span data-info-summary className="ml-auto min-w-0 truncate tabular-nums text-muted-foreground group-data-open/sec:hidden">{summary}</span> : null}</span>}
        actions={action}>
        {children}
      </Fold>
    </section>
  );
}

/** One row: icon, words, and an optional value or control at the right. 32 px. */
function Row({ icon, children, end, title }: { icon?: ReactNode; children: ReactNode; end?: ReactNode; title?: string | undefined }) {
  return (
    <div className="flex min-h-control-sm min-w-0 items-center gap-2 text-sm" title={title}>
      {icon ? <span aria-hidden className="inline-grid size-icon shrink-0 place-items-center text-muted-foreground [&_svg]:size-icon">{icon}</span> : null}
      <div className="flex min-w-0 flex-1 items-center gap-1.5 text-foreground">{children}</div>
      {end ? <div className="flex shrink-0 items-center gap-1 text-muted-foreground tabular-nums">{end}</div> : null}
    </div>
  );
}

const Note = ({ children }: { children: ReactNode }) => <p className="py-1 text-sm text-muted-foreground">{children}</p>;

// ---------------------------------------------------------------- Waiting for

/** What this chat waits for right now: the person (questions and approvals), a usage limit with its reset, or an error. Absent when nothing waits. */
function WaitingSection({ sessionId }: { sessionId: string }) {
  const asks = useIdx((s) => s.permissions[sessionId]?.length ?? 0);
  const status = useIdx((s) => s.sessions[sessionId]?.status);
  const lastError = useIdx((s) => s.sessions[sessionId]?.lastError);
  const limit = useIdx((s) => latestLimit(s.messages[sessionId] ?? EMPTY_MESSAGES));
  const now = useNow(limit?.resetsAt ? USAGE_STRIP.tickMs : 0);
  const limitOn = limit !== null && limit.tone !== 'info' && (limit.resetsAt === undefined || limit.resetsAt > now);
  const rows: { id: string; icon: ReactNode; text: string; end?: string | undefined }[] = [
    ...(asks > 0 ? [{ id: 'you', icon: <ShieldAlert />, text: CHAT_INFO.waiting.you(asks) }] : []),
    ...(limitOn && limit ? [{ id: 'limit', icon: <Gauge />, text: limit.title, end: limit.resetsAt ? CHAT_INFO.limits.resets(resetText(limit.resetsAt, now) ?? '') : undefined }] : []),
    ...(status === 'error' ? [{ id: 'error', icon: <CircleAlert />, text: lastError ?? CHAT_INFO.waiting.error }] : []),
  ];
  if (rows.length === 0) return null;
  return (
    <Section id="waiting" title={CHAT_INFO.sections.waiting} summary={rows[0]!.text}>
      {rows.map((r) => <Row key={r.id} icon={r.icon} end={r.end}><Truncate text={r.text} /></Row>)}
    </Section>
  );
}

// ---------------------------------------------------------------- Environment

const legAgent = (name: string): AgentChoice | null => (Object.entries(AGENT_CHOICE_LABEL).find(([, n]) => n === name)?.[0]
  ?? Object.entries(CLI_MARK.names).find(([, n]) => n === name)?.[0] ?? null) as AgentChoice | null;

function EnvironmentSection({ sessionId }: { sessionId: string }) {
  const actions = useActions();
  const session = useIdx((s) => s.sessions[sessionId]);
  const project = useIdx((s) => (session ? s.projects[session.projectId] : undefined));
  const profiles = useIdx((s) => s.profiles);
  const details = useAccountMeta((s) => s.details);
  const phone = useIdx((s) => s.phone[sessionId]);
  const badge = useBranchBadge(sessionId);
  const { name: cliName } = useChatCli(sessionId);
  const phoneCap = useAccountCapabilities(session?.profileId).view('phoneAccess');
  // ticket 1266: a chat that went on in other agents lists each leg (its own chat, kept and openable), then the agent it runs on now.
  const legsKey = useIdx((s) => JSON.stringify(earlierLegs(s, sessionId)));
  const legs = useMemo(() => JSON.parse(legsKey) as EarlierLeg[], [legsKey]);
  const models = useIdx((s) => s.models);
  // The model that answers here now: the latest reply's own model, else the chat's pick.
  const nowModel = useIdx((s) => latestUsage(s.messages[sessionId] ?? [])?.model ?? s.sessions[sessionId]?.model ?? null);
  if (!session) return null;
  const account = profiles.find((p) => p.id === session.profileId);
  const d = account ? details[account.id] : undefined;
  const who = d?.email ? shortEmail(d.email) : d?.organization ?? d?.project ?? account?.label;
  const plan = planOf(d);
  const started = session.providerSessionId !== undefined;
  const phoneOn = phone?.status === 'on' || phone?.status === 'connecting';
  const agent = agentOfSession(session, profiles);
  return (
    <Section id="environment" title={CHAT_INFO.sections.environment} summary={project?.name ?? cliName}>
      <Row icon={agent ? <CliMark session={session} agent={agent} always bare size="sm" /> : <Laptop />} end={<ContinueWithAccount sessionId={sessionId} label={CHAT_INFO.env.switchAccount} />}>
        <span className="shrink-0">{cliName}</span>
        {who ? <Truncate text={[who, plan].filter(Boolean).join(' · ')} className="text-muted-foreground" /> : null}
      </Row>
      {legs.length > 0 ? (
        <div data-agents-used className="flex flex-col">
          <p className="px-2 pt-1 type-meta text-muted-foreground">{MODEL_SWITCHER.copy.agentsUsed}</p>
          {legs.map((l) => (
            <Row key={l.sessionId} icon={legAgent(l.cli) ? <BrandIcon id={legAgent(l.cli)!} size="icon" /> : <Laptop />}
              end={project ? <TextLink onClick={() => void actions.openChat(project.id, l.sessionId)}>{MODEL_SWITCHER.copy.openLeg}</TextLink> : undefined}>
              <Truncate text={[l.cli, l.model].filter(Boolean).join(' \u00B7 ')} />
            </Row>
          ))}
          <Row icon={agent ? <CliMark session={session} agent={agent} always bare size="sm" /> : <Laptop />} end={<span className="text-muted-foreground">{MODEL_SWITCHER.copy.nowLeg}</span>}>
            <Truncate text={[cliName, nowModel ? modelLabel(nowModel, models) : null].filter(Boolean).join(' · ')} />
          </Row>
        </div>
      ) : null}
      {project ? (
        <Row icon={<FolderOpen />} title={project.path}>
          <Truncate text={project.name} />
        </Row>
      ) : null}
      {badge ? (
        <Row icon={<GitBranch />} title={[badge.branch, badge.worktree ? CHAT_INFO.env.worktreeHelp : null].filter(Boolean).join(' · ')}
          end={badge.dirty || badge.worktree ? <span>{[badge.worktree ? CHAT_INFO.env.worktree : null, badge.dirty ? CHAT_INFO.env.unsaved : null].filter(Boolean).join(' · ')}</span> : undefined}>
          <Truncate text={shortBranch(badge.branch)} className="min-w-0 flex-1 font-mono text-sm" />
        </Row>
      ) : null}
      <Row icon={<Laptop />}><span className="text-muted-foreground">{CHAT_INFO.env.runsOn}</span><span>{CHAT_INFO.env.thisMac}</span></Row>
      {session.kind === 'claude' ? (
        <Row icon={<Smartphone />} title={!started ? CHAT_INFO.env.phoneNeedsStart : phoneCap.enabled ? CHAT_INFO.env.phoneHelp : phoneCap.note}
          end={<Switch aria-label={CHAT_INFO.env.phone} checked={phoneOn} disabled={!started || !phoneCap.enabled} onChange={() => void actions.setPhoneAccess(sessionId, !phoneOn)} />}>
          <span>{CHAT_INFO.env.phone}</span>
          {phone?.status === 'connecting' ? <span className="text-muted-foreground">· {MCP.statusLabels.pending}</span> : null}
        </Row>
      ) : null}
    </Section>
  );
}

// ---------------------------------------------------------------- Context

const TONE_CLASS: Readonly<Record<SliceTone, string>> = {
  'chart-1': 'bg-chart-1', 'chart-2': 'bg-chart-2', 'chart-3': 'bg-chart-3', 'chart-4': 'bg-chart-4',
  'ink-1': 'bg-foreground/70', 'ink-2': 'bg-foreground/45', 'ink-3': 'bg-foreground/30', reserve: 'bg-muted-foreground/35', free: 'bg-transparent ring-1 ring-inset ring-border',
};

function useContextMap(sessionId: string, wanted: boolean, after: unknown): { map: ContextMap | null; error: string | null; reading: boolean; reload: () => void } {
  const client = useClient();
  const [map, setMap] = useState<ContextMap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!wanted) return undefined;
    let live = true;
    setReading(true);
    client.call('session.contextMap', { sessionId }).then(
      (r) => { if (live) { setMap(r); setError(null); setReading(false); } },
      (e) => { if (live) { setError(`${CHAT_INFO.context.failed} ${errorMessage(e)}`.trim()); setReading(false); } },
    );
    return () => { live = false; };
  }, [client, sessionId, wanted, after, n]);
  return { map, error, reading, reload: () => setN((x) => x + 1) };
}

function ContextSection({ sessionId }: { sessionId: string }) {
  const { key, name } = useChatCli(sessionId);
  const level = key ? CONTEXT_MAP.cli[key]?.level ?? 'none' : 'none';
  const total = useIdx((s) => latestContext(s.messages[sessionId] ?? EMPTY_MESSAGES));
  // Read again after every new reading from a reply (the breakdown changes with each turn).
  const { map, error, reading, reload } = useContextMap(sessionId, level === 'breakdown', total);
  const view = useMemo(() => contextView(map, total, level), [map, total, level]);
  const action = level === 'breakdown' ? (
    <Tooltip label={CHAT_INFO.context.refresh}><IconButton label={CHAT_INFO.context.refresh} size="xs" variant="quiet" disabled={reading} onClick={reload}>{reading ? <Loader /> : <RefreshCw />}</IconButton></Tooltip>
  ) : undefined;
  return (
    // Owner, 21 Nov: managed by exception, so the breakdown waits behind its one-line summary (share, used of window).
    <Section id="context" title={CHAT_INFO.sections.context} action={action} defaultOpen={false}
      summary={view.usedShare && view.used !== undefined && view.max !== undefined ? CHAT_INFO.context.summary(view.usedShare, formatTokens(view.used), formatTokens(view.max)) : level === 'none' ? CHAT_INFO.summary.notReported : reading ? CHAT_INFO.context.reading : undefined}>
      <ContextBody view={view} cliName={name} error={error} />
    </Section>
  );
}

export function ContextBody({ view, cliName, error }: { view: ContextView; cliName: string; error?: string | null | undefined }) {
  if (view.level === 'none') return <Note>{CHAT_INFO.context.notReported(cliName)}</Note>;
  const segs = barSegments(view);
  return (
    <div data-testid="info-context" data-level={view.level} className="flex flex-col gap-2">
      {view.used !== undefined && view.max !== undefined ? (
        <>
          <div className="flex items-baseline justify-between gap-3 text-sm tabular-nums">
            <span className="font-medium text-foreground">{CHAT_INFO.context.used(view.usedShare ?? '')}</span>
            <span className="text-muted-foreground">{CHAT_INFO.context.ofWindow(formatTokens(view.used), formatTokens(view.max))}</span>
          </div>
          <div role="img" aria-label={`${CONTEXT_MAP.barLabel}: ${view.usedShare ?? ''}`}
            className="flex h-1.5 w-full overflow-hidden rounded-full bg-overlay-hover">
            {segs.map((s) => <span key={s.key} data-tone={s.tone} className={cn('h-full first:rounded-l-full', TONE_CLASS[s.tone])} style={{ width: `${s.percent}%` }} />)}
          </div>
        </>
      ) : null}
      {view.level === 'total' ? <Note>{view.used === undefined ? CHAT_INFO.context.noReadingYet : CHAT_INFO.context.totalOnly(cliName)}</Note> : null}
      {view.level === 'waiting' ? <Note>{CHAT_INFO.context.waiting}</Note> : null}
      {error ? <p role="alert" className="text-sm text-danger-text"><CircleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{error}</p> : null}
      {view.rows.length > 0 ? (
        <ul aria-label={CONTEXT_MAP.title} className="flex flex-col">
          {view.rows.map((r) => <Legend key={r.key} tone={r.tone} label={r.label} tokens={r.tokens} share={r.share} />)}
          {view.reserve.length > 0 ? <li aria-hidden className="h-2" /> : null}
          {view.reserve.map((r) => <Legend key={r.key} tone={r.tone} label={r.label} tokens={r.tokens} share={r.share} quiet />)}
          {view.deferredTokens ? <Legend tone="free" label={CHAT_INFO.context.deferred} tokens={view.deferredTokens} share="—" quiet title={CHAT_INFO.context.deferredHelp} /> : null}
        </ul>
      ) : null}
      {view.groups.length > 0 ? (
        <div className="flex flex-col">
          {view.groups.map((g) => (
            <Fold key={g.slice} label={<span className="flex min-w-0 flex-1 items-center justify-between gap-2"><span className="truncate">{g.label}</span><span className="tabular-nums text-muted-foreground">{g.count}</span></span>}
              headerClassName="text-sm" panelClassName="pl-6">
              <ul className="flex flex-col pb-1">
                {g.items.map((it) => <li key={it.name} className="flex h-7 items-center justify-between gap-3 text-sm text-muted-foreground"><Truncate text={it.name} /><span className="shrink-0 tabular-nums">{formatTokens(it.tokens)}</span></li>)}
                {g.count > g.items.length ? <li className="h-7 text-sm text-muted-foreground">{CHAT_INFO.context.more(g.count - g.items.length)}</li> : null}
              </ul>
            </Fold>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Legend({ tone, label, tokens, share, quiet = false, title }: { tone: SliceTone; label: string; tokens: number; share: string; quiet?: boolean; title?: string }) {
  return (
    <li data-slice-tone={tone} title={title} className="grid h-7 grid-cols-[auto_minmax(0,1fr)_auto_3.5rem] items-center gap-2 text-sm tabular-nums">
      <span aria-hidden className={cn('size-2.5 rounded-xs', TONE_CLASS[tone])} />
      <Truncate text={label} className={quiet ? 'text-muted-foreground' : 'text-foreground'} />
      <span className="text-right text-muted-foreground">{formatTokens(tokens)}</span>
      <span className="text-right text-muted-foreground">{share}</span>
    </li>
  );
}

// ---------------------------------------------------------------- Limits

function LimitsSection({ sessionId }: { sessionId: string }) {
  const profileId = useIdx((s) => s.sessions[sessionId]?.profileId);
  const profiles = useIdx((s) => s.profiles);
  const usage = useAccountMeta((s) => s.usage);
  const details = useAccountMeta((s) => s.details);
  const now = useNow(USAGE_STRIP.tickMs);
  const { name } = useChatCli(sessionId);
  // Every account of this chat's CLI, the chat's own first: limits of the others are what a switch would land on.
  const accounts = useMemo(() => {
    const mine = profiles.find((p) => p.id === profileId);
    if (!mine) return [];
    const agent = kindInfo(mine).agent;
    const same = profiles.filter((p) => kindInfo(p).agent === agent).sort((a, b) => Number(b.id === profileId) - Number(a.id === profileId));
    return stripAccounts(same, usage, details, now);
  }, [profiles, profileId, usage, details, now]);
  const own = accounts.find((a) => a.id === profileId);
  const top = own?.windows.filter((w) => w.percent !== undefined || w.reached).reduce<{ label: string; pct: number } | null>((m, w) => { const pct = w.reached ? 100 : Math.round(w.percent ?? 0); return !m || pct > m.pct ? { label: w.short, pct } : m; }, null);
  const mine = profiles.find((p) => p.id === profileId);
  const payPerUse = !!mine && capabilitiesOf(mine).billing === 'per-token';
  const listed = accounts.filter((a) => a.planWindows);
  const ownTop = top ? `${top.label} ${top.pct}%` : payPerUse ? CHAT_INFO.limits.payPerUse : undefined;
  // "Every account" only when there is more than one to see; one account shows just its own meter; no limits: how it is billed, or nothing.
  const several = listed.length > 1;
  return (
    <Section id="limits" title={CHAT_INFO.sections.limits} summary={ownTop}
      action={several ? <Tooltip label={CHAT_INFO.limits.openHelp}><Button size="sm" variant="quiet" onClick={() => setUsagePanelOpen(true)}>{CHAT_INFO.limits.open}</Button></Tooltip> : undefined}>
      <p className="text-xs font-medium text-muted-foreground">{CHAT_INFO.usage.title}</p>
      <ChatUsage sessionId={sessionId} cliName={name} />
      {!own || !own.planWindows ? (payPerUse ? <Note>{CHAT_INFO.limits.payPerUse}</Note> : null) : (
        <ul className="flex flex-col gap-3 pt-2">
          {listed.map((a) => <AccountLimits key={a.id} account={a} active={a.id === profileId} named={several} now={now} />)}
        </ul>
      )}
    </Section>
  );
}

function AccountLimits({ account, active, named, now }: { account: ReturnType<typeof stripAccounts>[number]; active: boolean; named: boolean; now: number }) {
  const windows = account.windows.filter((w) => w.percent !== undefined || w.reached);
  return (
    <li data-limits-account={account.id} data-active={active || undefined} className="flex flex-col gap-1.5">
      {named ? (
        <div className="flex min-w-0 items-baseline gap-1.5 text-sm">
          <Truncate text={account.label} className={active ? 'font-medium text-foreground' : 'text-foreground'} />
          {active ? <span className="shrink-0 text-xs text-muted-foreground">· {CHAT_INFO.limits.active}</span> : null}
        </div>
      ) : null}
      {windows.map((w) => {
        const pct = Math.round(w.percent ?? 100);
        const when = resetText(w.resetsAt, now);
        return (
          <div key={w.id} data-limit={w.id} className="flex flex-col gap-1" title={w.tooltip}>
            <div className="flex items-baseline justify-between gap-3 text-sm tabular-nums">
              <span className="text-muted-foreground">{w.label}{when ? <span> · {CHAT_INFO.limits.resets(when)}</span> : null}</span>
              <span className="text-foreground">{w.reached ? CHAT_INFO.limits.reached : `${pct}%`}</span>
            </div>
            <Meter value={pct} label={`${account.label}: ${w.label}`} />
          </div>
        );
      })}
    </li>
  );
}

/** This chat's own usage: tokens read and written and the cost, as the CLI reported them per reply (nothing estimated without saying so). */
function ChatUsage({ sessionId, cliName }: { sessionId: string; cliName: string }) {
  const now = useNow(0);
  const totals = useIdx((s) => chatTotals(s.messages[sessionId] ?? EMPTY_MESSAGES, now));
  if (totals.turns === 0) return <Note>{CHAT_INFO.usage.none}</Note>;
  const cost = totals.reported || totals.estimated ? `${formatUsd(totals.costUsd)}${totals.estimated && !totals.reported ? ` (${CHAT_INFO.usage.estimate})` : ''}` : undefined;
  const rows: [string, string, string?][] = [
    [CHAT_INFO.usage.input, formatTokens(totals.inputTokens), CHAT_INFO.usage.inputHelp],
    [CHAT_INFO.usage.output, formatTokens(totals.outputTokens), CHAT_INFO.usage.outputHelp],
    [CHAT_INFO.usage.replies, String(totals.turns)],
    ...(cost ? [[CHAT_INFO.usage.cost, cost] as [string, string]] : []),
  ];
  return (
    <dl data-testid="info-usage" aria-label={`${CHAT_INFO.usage.title} (${cliName})`} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 text-sm tabular-nums">
      {rows.map(([k, v, help]) => <div key={k} className="contents"><dt className="flex h-7 items-center text-muted-foreground">{help ? <Tooltip label={help}><span aria-description={help}>{k}</span></Tooltip> : k}</dt><dd className="flex h-7 items-center justify-end text-foreground">{v}</dd></div>)}
    </dl>
  );
}

// ---------------------------------------------------------------- Used in this chat

function UsedSection({ sessionId }: { sessionId: string }) {
  const items = useChatTimeline(sessionId);
  const used = useMemo(() => usedInChat(allCalls(items).map((c) => c.call)), [items]);
  const root = useIdx((s) => { const pid = s.sessions[sessionId]?.projectId; return pid ? s.projects[pid]?.path ?? '' : ''; });
  const empty = used.tools.length + used.servers.length + used.files.length + used.agents.length === 0;
  const sum = (rows: readonly UsedCount[]): number => rows.reduce((n, r) => n + r.count, 0);
  return (
    <Section id="used" title={CHAT_INFO.sections.used} summary={empty ? undefined : CHAT_INFO.summary.used(sum(used.tools) + used.servers.reduce((n, x) => n + x.count, 0), used.servers.length)}>
      {empty ? <Note>{CHAT_INFO.used.nothing}</Note> : (
        <div className="flex flex-col">
          {used.servers.length > 0 ? (
            <UsedFold label={CHAT_INFO.used.servers} count={used.servers.length}>
              {used.servers.map((s) => (
                <Fold key={s.name} label={<CountLabel name={s.name} count={s.count} failed={s.failed} />} headerClassName="text-sm" panelClassName="pl-6">
                  <CountList rows={s.tools} />
                </Fold>
              ))}
            </UsedFold>
          ) : null}
          {used.tools.length > 0 ? <UsedFold label={CHAT_INFO.used.tools} count={sum(used.tools)}><CountList rows={used.tools} /></UsedFold> : null}
          {used.files.length > 0 ? <UsedFold label={CHAT_INFO.used.files} count={used.files.length}><CountList rows={used.files.map((f) => ({ ...f, name: projectRelative(f.name, root) }))} /></UsedFold> : null}
          {used.agents.length > 0 ? <UsedFold label={CHAT_INFO.used.agents} count={sum(used.agents)}><CountList rows={used.agents} /></UsedFold> : null}
        </div>
      )}
    </Section>
  );
}

function UsedFold({ label, count, children }: { label: string; count: number; children: ReactNode }) {
  return <Fold label={<CountLabel name={label} count={count} />} headerClassName="text-sm" panelClassName="pl-6 pb-1">{children}</Fold>;
}
function CountLabel({ name, count, failed = 0 }: { name: string; count: number; failed?: number }) {
  return (
    <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
      <span className="min-w-0 truncate">{name}</span>
      <span className="shrink-0 tabular-nums text-muted-foreground">{failed > 0 ? <span className="mr-2">{CHAT_INFO.used.failed(failed)}</span> : null}{count}</span>
    </span>
  );
}
function CountList({ rows }: { rows: readonly UsedCount[] }) {
  return (
    <ul className="flex flex-col">
      {rows.map((r) => (
        <li key={r.name} className="flex h-7 items-center justify-between gap-3 text-sm">
          <Truncate text={r.name} className="text-muted-foreground" />
          <span className="shrink-0 tabular-nums text-muted-foreground">{r.failed > 0 ? <span className="mr-2">{CHAT_INFO.used.failed(r.failed)}</span> : null}{CHAT_INFO.used.times(r.count)}</span>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- Tool servers

function useMcpServers(sessionId: string, wanted: boolean): { servers: McpServer[] | null; running: boolean; error: string | null; reload: () => void } {
  const client = useClient();
  const [state, setState] = useState<{ servers: McpServer[] | null; running: boolean; error: string | null }>({ servers: null, running: false, error: null });
  const [n, setN] = useState(0);
  const live = useIdx((s) => s.live[sessionId] === true);
  useEffect(() => {
    if (!wanted) return undefined;
    let on = true;
    client.call('mcp.status', { sessionId }).then(
      (r) => { if (on) setState({ servers: r.sessionId === sessionId ? r.servers : null, running: r.sessionId === sessionId, error: null }); },
      (e) => { if (on) setState({ servers: null, running: false, error: `${CHAT_INFO.connectors.failed} ${errorMessage(e)}`.trim() }); },
    );
    return () => { on = false; };
  }, [client, sessionId, wanted, live, n]);
  return { ...state, reload: () => setN((x) => x + 1) };
}

const STATUS_DOT: Readonly<Record<string, string>> = { connected: 'bg-transparent', failed: 'bg-danger', 'needs-auth': 'bg-attn', pending: 'bg-muted-foreground', disabled: 'bg-transparent ring-1 ring-inset ring-border' };

function ConnectorsSection({ sessionId }: { sessionId: string }) {
  const { key, name } = useChatCli(sessionId);
  const claude = key === 'claude';
  const { servers, running, error, reload } = useMcpServers(sessionId, claude);
  // ticket 1274: a chat that is not running still lists the servers it used (the section above counts them), instead of "start the chat".
  const items = useChatTimeline(sessionId);
  const usedServers = useMemo(() => usedInChat(allCalls(items).map((c) => c.call)).servers, [items]);
  // The chat used servers the host does not list (not running, or running with none loaded): name the ones it used, never "none" under a count of 2.
  const hostNone = running && servers !== null && servers.length === 0;
  const idleUsed = claude && !error && (!running || hostNone) && usedServers.length > 0;
  return (
    <Section id="connectors" title={CHAT_INFO.sections.connectors}
      summary={!claude ? CHAT_INFO.summary.notReported : idleUsed ? String(usedServers.length) : servers ? (servers.filter((x) => x.status === 'failed' || x.status === 'needs-auth').length > 0 ? CHAT_INFO.summary.toFix(servers.filter((x) => x.status === 'failed' || x.status === 'needs-auth').length) : String(servers.length)) : undefined}>
      {!claude ? <Note>{CHAT_INFO.connectors.notReported(name)}</Note>
        : error ? <p role="alert" className="py-1 text-sm text-danger-text"><CircleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{error}</p>
        : idleUsed ? (
          <>
            <ul data-testid="info-servers-used" className="flex flex-col">
              {usedServers.map((x) => <li key={x.name} className="flex h-7 items-center text-sm text-foreground"><Truncate text={x.name} /></li>)}
            </ul>
            {running ? null : <Note>{CHAT_INFO.connectors.usedNotRunning(usedServers.length)}</Note>}
          </>
        )
        : !running ? <Note>{CHAT_INFO.connectors.notRunning}</Note>
        : servers && servers.length === 0 ? <Note>{CHAT_INFO.connectors.none}</Note>
        : servers ? <ServerList sessionId={sessionId} servers={servers} onChanged={reload} /> : null}
    </Section>
  );
}

export function ServerList({ sessionId, servers, onChanged }: { sessionId: string; servers: readonly McpServer[]; onChanged: () => void }) {
  const client = useClient();
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  // Servers that need you first, then the rest in the CLI's order.
  const sorted = useMemo(() => [...servers].sort((a, b) => Number(b.status === 'needs-auth' || b.status === 'failed') - Number(a.status === 'needs-auth' || a.status === 'failed')), [servers]);
  const shown = all ? sorted : sorted.slice(0, CHAT_INFO.listMax);
  const reconnect = async (s: McpServer) => {
    setBusy(s.name);
    try { await client.call('mcp.reconnect', { sessionId, name: s.name }); onChanged(); } catch (e) { toast({ title: MCP.copy.reconnectFailed(s.name), description: errorMessage(e), tone: 'error' }); } finally { setBusy(null); }
  };
  return (
    <div className="flex flex-col">
      <ul className="flex flex-col">
        {shown.map((s) => (
          <li key={s.name} data-server={s.name} data-status={s.status} className="flex h-control-sm items-center gap-2 text-sm" title={MCP.statusHelp[s.status] ?? s.error}>
            <span aria-hidden className={cn('size-2 shrink-0 rounded-full', STATUS_DOT[s.status] ?? 'bg-muted-foreground')} />
            <Truncate text={s.name} className="min-w-0 flex-1 text-foreground" />
            {s.status === 'needs-auth' ? (
              <Button size="sm" variant="quiet" onClick={() => toast({ title: CHAT_INFO.connectors.signIn, description: CHAT_INFO.connectors.signInHow, tone: 'neutral' })}>{CHAT_INFO.connectors.signIn}</Button>
            ) : s.status === 'failed' ? (
              <Button size="sm" variant="quiet" disabled={busy === s.name} onClick={() => void reconnect(s)}>{CHAT_INFO.connectors.reconnect}</Button>
            ) : (
              <span className="shrink-0 text-muted-foreground tabular-nums">{s.status === 'connected' ? s.toolCount : MCP.statusLabels[s.status] ?? s.status}</span>
            )}
          </li>
        ))}
      </ul>
      {sorted.length > CHAT_INFO.listMax ? (
        <div><Button size="sm" variant="quiet" onClick={() => setAll((a) => !a)}>
          {all ? CHAT_INFO.connectors.showLess : CHAT_INFO.connectors.showMore(sorted.length - CHAT_INFO.listMax)}
        </Button></div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- Outputs

const RESULT_FILE = /\.(html?|md|pdf|png|jpe?g|gif|webp|svg|csv)$/i;
const IMAGE_FILE = /\.(png|jpe?g|gif|webp|svg)$/i;

function OutputsSection({ sessionId }: { sessionId: string }) {
  const actions = useActions();
  const items = useChatTimeline(sessionId);
  const root = useIdx((s) => { const pid = s.sessions[sessionId]?.projectId; return pid ? s.projects[pid]?.path ?? '' : ''; });
  const all = useMemo(() => chatFiles(items, root), [items, root]);
  // Results he opens (reports, pictures, documents) first; the other files the chat edited are one fold away.
  const files = useMemo(() => all.filter((p) => RESULT_FILE.test(p)), [all]);
  const others = useMemo(() => all.filter((p) => !RESULT_FILE.test(p)), [all]);
  const written = useMemo(() => new Set(allCalls(items).filter((c) => c.call.name === 'Write').map((c) => editedPath(c.call))), [items]);
  const [more, setMore] = useState(false);
  const shown = more ? files : files.slice(0, CHAT_INFO.listMax);
  const open = (path: string) => { detailsMemory.open(sessionId, { kind: 'file', id: path }); actions.openPanel('details'); };
  return (
    <Section id="outputs" title={CHAT_INFO.sections.outputs} summary={all.length > 0 ? CHAT_INFO.outputs.summary(files.length, others.length) : undefined}>
      {all.length === 0 ? <Note>{CHAT_INFO.outputs.none}</Note> : (
        <div className="flex flex-col">
          <ul className="flex flex-col">
            {shown.map((p) => {
              const rel = projectRelative(p, root);
              const slash = rel.lastIndexOf('/');
              return (
                <li key={p}>
                  <KitRow title={slash >= 0 ? rel.slice(slash + 1) : rel} {...(slash > 0 ? { description: rel.slice(0, slash) } : {})} leading={IMAGE_FILE.test(p) ? <ImageIcon /> : <FileText />}
                    meta={written.has(p) ? CHAT_INFO.outputs.written : CHAT_INFO.outputs.edited} onClick={() => open(p)}
                    controlProps={{ 'aria-label': CHAT_INFO.outputs.open(rel), 'data-output': rel } as never} />
                </li>
              );
            })}
          </ul>
          {files.length === 0 ? <Note>{CHAT_INFO.outputs.noResults}</Note> : null}
          {others.length > 0 ? (
            <Fold label={<span className="flex min-w-0 flex-1 items-center justify-between gap-2"><span className="truncate">{CHAT_INFO.outputs.changed}</span><span className="tabular-nums text-muted-foreground">{others.length}</span></span>} panelClassName="pl-6">
              <ul className="flex flex-col">
                {others.map((p) => <li key={p}><KitRow title={projectRelative(p, root)} leading={<FileText />} meta={written.has(p) ? CHAT_INFO.outputs.written : CHAT_INFO.outputs.edited} onClick={() => open(p)} /></li>)}
              </ul>
            </Fold>
          ) : null}
          {files.length > CHAT_INFO.listMax ? (
            <div><Button size="sm" variant="quiet" onClick={() => setMore((a) => !a)}>
              {more ? CHAT_INFO.connectors.showLess : CHAT_INFO.connectors.showMore(files.length - CHAT_INFO.listMax)}
            </Button></div>
          ) : null}
        </div>
      )}
    </Section>
  );
}
