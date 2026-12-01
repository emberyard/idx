import { AGENT_CHOICE_LABEL, AGENT_RUNS, BACKGROUND_WORK, agentAccountName, CHAT_AGENTS, CHAT_INFO, CLI_MARK, COMPOSER, CONTEXT_MAP, LIMIT_REACHED, LIMIT_VIEW, LIMITS_TABLE, MCP, USAGE_STRIP, type AgentChoice } from '#config';
import { plainStop } from '../lib/plainError';
import { CHAT_SURFACE, branchChipText } from '@idx/protocol/config-chatstd';
import { BrandIcon } from '../ui/BrandIcon';
import { earlierLegs, type EarlierLeg } from '../chat/EarlierParts';
import { latestUsage } from '../chat/usage';
import { modelLabel } from '../composer/models';
import { CircleAlert, Copy, FileText, FolderOpen, Gauge, Image as ImageIcon, ShieldAlert, GitBranch, Laptop, RefreshCw, Smartphone } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import type { ContextMap, McpServer, Profile } from '../host/rpc';
import { useAccountMeta, planOf, resetText, shortEmail } from '../accounts/meta';
import { contextLevel, limitBarOf, limitHoverText, limitView, type LimitWindowView } from '@idx/protocol/limit-view';
import { leftBar, limitsHint, limitsRow, limitsTable, type LimitsAccountInput } from '@idx/protocol/limit-table';
import { brandIconForAccountKind } from '@idx/protocol/brand-icons';
import { accountTag, agentNameOf, withAccount } from '../accounts/shortName';
import { ContinueWithAccount } from '../accounts/ContinueWithAccount';
import { useBranchBadge, shortBranch, isOwnCopyBranch } from '../chat/branchBadge';
import { copyText } from '../lib/clipboard';
import { contextUpdating, latestContext, latestLimit } from '../chat/timeline';
import { useChatLimit } from '../accounts/limit';
import { detailsMemory } from '../details/detailsMemory';
import { allCalls, chatFiles, editedPath } from '../details/itemKinds';
import { useChatTimeline } from '../details/useChatItems';
import { cn } from '../lib/cn';
import { formatTokens, formatUsd } from '../lib/format';
import { chatTotals } from '../chat/chatTotals';
import { kindInfo } from '../store/profiles';
import { errorMessage } from '../lib/useAsync';
import { useNow } from '../lib/useNow';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { useChatSessionId } from '../store/chatScope';
import { EMPTY_MESSAGES } from '../store/store';
import { setUsagePanelOpen } from '../usage/usagePanel';
import { capabilitiesOf, useAccountCapabilities } from '../accounts/capabilities';
import { agentOfSession, CliMark } from '../ui/CliMark';
import { agentLine } from '../agentruns/agentName';
import { useBackgroundCount } from '../chat/backgroundCount';
import { useBackgroundFailed } from '../chat/BackgroundWork';
import { BackgroundList } from '../chat/BackgroundCalm';
import { showAllAgents } from '../agentruns/agentsMemory';
import { runningChatAgents, useChatAgents } from '../chat/chatAgents';
import { liveStepText } from '../chat/ToolStep';
import { Button, contextFillTone, contextTextTone, Fold, IconButton, LimitRow, limitTextTone, Loader, Meter, Row as KitRow, Switch, TextLink, Tooltip, Truncate, toast } from '../ui';
import { barSegments, contextBuckets, contextView, estimatedContext, projectRelative, type ContextView, type SliceTone, type UsedCount, usedInChat } from './infoModel';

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
    <div data-testid="chat-info" aria-label={CHAT_INFO.label} className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4.5 pb-4">
      {/* v5 (owner, 21 Nov): one sheet, no boxes. He directs agents and manages by exception, so Details leads with what the chat is doing or waits for,
          then the limits, the results, the agents, and the context in one line. Everything else waits under More. */}
      {/* This chat first: what it runs on, its own limit, its context in one line, the work behind it, its files. Every other account is one fold. */}
      <StatusBlock sessionId={sessionId} />
      <AgentsBlock sessionId={sessionId} />
      <LimitsBlock sessionId={sessionId} />
      <ContextBlock sessionId={sessionId} />
      <BackgroundBlock sessionId={sessionId} />
      <OutputsBlock sessionId={sessionId} />
      <MoreBlock sessionId={sessionId} />
    </div>
  );
}

/** The label of a block: 12 px, sentence case, secondary ink. */
const BLOCK_LABEL = 'type-caption text-muted-foreground';

/** A block of Details: a 6% hairline above it, a capitals label in tertiary ink (with an optional quiet action at the end), then its content. */
function Block({ id, title, label, action, children }: { id: string; title: string; /** The region's name when the heading carries a figure. */ label?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={label ?? title} data-info-block={id} className="border-t border-separator py-3.5">
      <div className="mb-2.5 flex min-h-4 items-center justify-between gap-2">
        <div role="heading" aria-level={3} className={BLOCK_LABEL}>{title}</div>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * A section of the More fold: its title on one line with the number that matters at the right (folded or not), then its rows. A press on the title folds
 * the section to that one line. Folds are remembered on this Mac.
 */
function Section({ id, title, summary, action, children, defaultOpen = true }: { id: string; title: string; summary?: ReactNode; action?: ReactNode; children: ReactNode; defaultOpen?: boolean }) {
  return (
    <section aria-label={title} data-info-section={id} className="py-1.5">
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

// ---------------------------------------------------------------- Status

/** The agent refused (a blocked limit), as opposed to a notice that the limit is near. An older notice with no status counts by its tone. */
const limitIsReached = (n: { limitStatus?: string | undefined; tone?: string | undefined }): boolean => (n.limitStatus !== undefined ? n.limitStatus === 'rejected' : n.tone === 'error');

/** The first block of Details, no label: what the chat is doing or waits for, one word in secondary ink and one plain sentence in primary ink. Colour only for a state that needs you or failed. */
function StatusBlock({ sessionId }: { sessionId: string }) {
  const asks = useIdx((s) => s.permissions[sessionId]?.length ?? 0);
  const status = useIdx((s) => s.sessions[sessionId]?.status);
  const lastError = useIdx((s) => s.sessions[sessionId]?.lastError);
  const limit = useIdx((s) => latestLimit(s.messages[sessionId] ?? EMPTY_MESSAGES));
  // The one limit rule (accounts/limit.ts): a refusal ends at its reset, on a newer reading with room, or on a later real reply.
  const { reach, now } = useChatLimit(sessionId);
  const items = useChatTimeline(sessionId);
  // ticket 1399: agents and jobs this chat started on its own; while any runs, an idle chat never reads Ready.
  const ownAgents = useChatAgents(sessionId);
  const agentsRunning = useMemo(() => runningChatAgents(ownAgents).length, [ownAgents]);
  const step = useMemo(() => {
    const work = items.findLast((it) => it.kind === 'work' && it.live);
    const call = work && work.kind === 'work' ? work.entries.findLast((e) => e.kind === 'tool' && e.call.output === null) : undefined;
    if (!call || call.kind !== 'tool') return null;
    const said = (call.call.input as { description?: unknown } | null)?.description;
    return typeof said === 'string' && said.trim() !== '' ? said.trim() : liveStepText(call.call);
  }, [items]);
  // "Limit reached" is said only when the limit IS reached (the agent refused); a warning that it is near belongs to the Limits block, in amber.
  const limitOn = reach !== null;
  const limitTitle = limit !== null && limitIsReached(limit) ? limit.title : LIMIT_REACHED.copy.title(reach?.name ?? '', null);
  const limitResets = reach?.resetsAt ?? limit?.resetsAt;
  const c = CHAT_INFO.status;
  const view = asks > 0 ? { word: c.needsYou, text: CHAT_INFO.waiting.you(asks), tone: 'attn' as const, calm: false }
    : limitOn ? { word: c.limit, text: limitResets ? `${limitTitle} \u00b7 ${CHAT_INFO.limits.resets(resetText(limitResets, now) ?? '')}` : limitTitle, tone: 'attn' as const, calm: false }
    : status === 'error' ? { word: c.failed, text: plainStop(lastError) || CHAT_INFO.waiting.error, tone: 'danger' as const, calm: false }
    : status === 'working' ? { word: c.working, text: step ?? c.workingNoStep, tone: 'none' as const, calm: true }
    : agentsRunning > 0 ? { word: CHAT_AGENTS.copy.count(agentsRunning), text: CHAT_AGENTS.copy.countText, tone: 'none' as const, calm: false }
    : { word: c.ready, text: c.readyText, tone: 'none' as const, calm: true };
  return (
    <section aria-label="Status" data-info-status data-state={status} data-agents-running={agentsRunning > 0 ? agentsRunning : undefined} className="pb-3.5 pt-1">
      <p data-info-status-word className={cn('type-ui font-medium', view.tone === 'attn' ? 'text-attn-text' : view.tone === 'danger' ? 'text-danger-text' : 'text-foreground')}>{view.word}</p>
      <p className="type-meta text-muted-foreground">{/[.!?]$/.test(view.text) ? view.text : `${view.text}.`}{view.calm ? ` ${c.nothingNeeded}` : ''}</p>
    </section>
  );
}

// ---------------------------------------------------------------- Environment

const legAgent = (name: string): AgentChoice | null => (Object.entries(AGENT_CHOICE_LABEL).find(([, n]) => n === name)?.[0]
  ?? Object.entries(CLI_MARK.names).find(([, n]) => n === name)?.[0] ?? null) as AgentChoice | null;

function EnvironmentSection({ sessionId }: { sessionId: string }) {
  const actions = useActions();
  const session = useIdx((s) => s.sessions[sessionId]);
  const project = useIdx((s) => (session ? s.projects[session.projectId] : undefined));
  const phone = useIdx((s) => s.phone[sessionId]);
  const badge = useBranchBadge(sessionId);
  const cardBranch = useIdx((s) => {
    const id = session?.projectId;
    const c = id ? s.projectCards[id] : undefined;
    return c?.git && c.branch ? shortBranch(c.branch) : null;
  });
  const { name: cliName } = useChatCli(sessionId);
  const phoneCap = useAccountCapabilities(session?.profileId).view('phoneAccess');
  if (!session) return null;
  const ownCopy = !!badge && isOwnCopyBranch(badge);
  const started = session.providerSessionId !== undefined;
  const phoneOn = phone?.status === 'on' || phone?.status === 'connecting';
  return (
    <Section id="environment" title={CHAT_INFO.sections.environment} summary={project?.name ?? cliName}>
      {project ? (
        <Row icon={<FolderOpen />} title={project.path}>
          <Truncate text={project.name} />
        </Row>
      ) : null}
      {badge ? (
        ownCopy ? (
          <Row icon={<GitBranch />} title={CHAT_INFO.env.worktreeHelp}
            end={badge.dirty ? <span>{CHAT_INFO.env.unsaved}</span> : undefined}>
            <span>{cardBranch ? branchChipText(cardBranch, true) : CHAT_SURFACE.copy.suffix}</span>
            {cardBranch ? <IconButton label={COMPOSER.copyBranch} size="xs" variant="quiet" onClick={() => void copyText(cardBranch, 'Branch')}><Copy /></IconButton> : null}
          </Row>
        ) : (
          <Row icon={<GitBranch />} title={[badge.branch, badge.worktree ? CHAT_INFO.env.worktreeHelp : null].filter(Boolean).join(' · ')}
            end={badge.dirty || badge.worktree ? <span>{[badge.worktree ? CHAT_INFO.env.worktree : null, badge.dirty ? CHAT_INFO.env.unsaved : null].filter(Boolean).join(' · ')}</span> : undefined}>
            <Truncate text={shortBranch(badge.branch)} className="min-w-0 flex-1 font-mono text-sm" />
          </Row>
        )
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

// ---------------------------------------------------------------- Agents


/** The agents of this chat: the one it runs on now, then each earlier one (its own chat, kept and openable). */
function AgentsBlock({ sessionId }: { sessionId: string }) {
  const actions = useActions();
  const session = useIdx((s) => s.sessions[sessionId]);
  const project = useIdx((s) => (session ? s.projects[session.projectId] : undefined));
  const profiles = useIdx((s) => s.profiles);
  const models = useIdx((s) => s.models);
  const { name: cliName } = useChatCli(sessionId);
  // ticket 1266: a chat that went on in other agents lists each leg, oldest first; here the newest comes first.
  const legsKey = useIdx((s) => JSON.stringify(earlierLegs(s, sessionId)));
  const legs = useMemo(() => (JSON.parse(legsKey) as EarlierLeg[]).reverse(), [legsKey]);
  // The model that answers here now: the latest reply's own model, else the chat's pick.
  const nowModel = useIdx((s) => latestUsage(s.messages[sessionId] ?? [])?.model ?? s.sessions[sessionId]?.model ?? null);
  if (!session) return null;
  const agent = agentOfSession(session, profiles);
  return (
    <Block id="agents" title={CHAT_INFO.sections.agents}>
      <ul className="flex flex-col">
        <li data-agent-leg="current" className="flex h-7.5 min-w-0 items-center gap-2.5 type-meta text-muted-foreground">
          {agent ? <CliMark session={session} agent={agent} always bare size="sm" /> : <Laptop aria-hidden className="size-icon-sm" />}
          {/* ticket 1402: an agent with several accounts names the account this chat runs on ("Claude Opus 5.5 · Dubmate"). */}
          <Truncate text={withAccount(agentLine(cliName, nowModel ? modelLabel(nowModel, models) : null), accountTag(profiles.find((p) => p.id === session.profileId), profiles))} className="min-w-0 flex-1" />
          <span className="shrink-0 text-subtle-foreground">{CHAT_INFO.agents.current}</span>
        </li>
        {legs.map((l) => {
          const mark = legAgent(l.cli);
          return (
          <li key={l.sessionId} data-agent-leg="earlier" className="flex h-7.5 min-w-0 items-center gap-2.5 type-meta text-muted-foreground">
            {mark === 'acp' ? <span aria-hidden className="inline-flex size-4 items-center justify-center type-caption">Aa</span> : mark ? <BrandIcon id={mark} size="icon" /> : <Laptop aria-hidden className="size-icon-sm" />}
            <Truncate text={agentLine(l.cli, l.model)} className="min-w-0 flex-1" />
            {project ? <TextLink onClick={() => void actions.openChat(project.id, l.sessionId)}>{CHAT_INFO.agents.open}</TextLink> : null}
          </li>
          );
        })}
      </ul>
    </Block>
  );
}

/** The work behind this chat: the one count the thread block and the sidebar row say, and Open all (the Agents panel lists every run). */
function BackgroundBlock({ sessionId }: { sessionId: string }) {
  const actions = useActions();
  const c = useBackgroundCount(sessionId);
  const failedN = useBackgroundFailed(sessionId);
  if (c.running + c.finished + failedN === 0) return null;
  const names = [...c.runningNames, ...c.finishedNames];
  return (
    <Block id="background" title={BACKGROUND_WORK.title}
      action={<Button size="sm" variant="quiet" data-agent-runs-open-all onClick={() => showAllAgents(actions, sessionId)}>{AGENT_RUNS.details.openAll}</Button>}>
      <Tooltip label={BACKGROUND_WORK.rowTip(c.runningNames, c.finishedNames)}>
        <p data-info-background data-running={c.running} data-finished={c.finished} aria-description={names.join(', ')} className="type-meta text-muted-foreground">{BACKGROUND_WORK.counts(c.running, c.finished)}</p>
      </Tooltip>
      <BackgroundList sessionId={sessionId} />
    </Block>
  );
}

// ---------------------------------------------------------------- More

/** Everything else Details held before v5, folded under one block: the usage of this chat, the context breakdown, what was used, tool servers, and where it runs. */
function MoreBlock({ sessionId }: { sessionId: string }) {
  return (
    <section aria-label={CHAT_INFO.sections.more} data-info-block="more" className="border-t border-separator pt-1.5">
      <Fold id="info.more" defaultOpen={false} headerClassName={BLOCK_LABEL} panelClassName="pb-1"
        label={<span>{CHAT_INFO.sections.more}</span>}>
        <UsageSection sessionId={sessionId} />
        <ContextKindsSection sessionId={sessionId} />
        <ContextSection sessionId={sessionId} />
        <UsedSection sessionId={sessionId} />
        <ConnectorsSection sessionId={sessionId} />
        <EnvironmentSection sessionId={sessionId} />
      </Fold>
    </section>
  );
}

function UsageSection({ sessionId }: { sessionId: string }) {
  const { name } = useChatCli(sessionId);
  return (
    <Section id="usage" title={CHAT_INFO.sections.usage} defaultOpen={false}>
      <p className="text-xs font-medium text-muted-foreground">{CHAT_INFO.usage.title}</p>
      <ChatUsage sessionId={sessionId} cliName={name} />
    </Section>
  );
}

// ---------------------------------------------------------------- Context (one line)

const BUCKET_TONE: Readonly<Record<string, string>> = { yours: 'bg-context-messages', replies: 'bg-chart-2', results: 'bg-context-tools', messages: 'bg-context-messages', memory: 'bg-context-memory', servers: 'bg-context-servers', tools: 'bg-context-tools', other: 'bg-context-other', free: 'bg-overlay-hover' };

/** How full the window is and with what: "N% used", ONE stacked bar, then a row per bucket (a colour square, its plain name, tokens and share) and the space left. An agent that reports only a total gets the bar and the percentage, nothing more. */
function ContextBlock({ sessionId }: { sessionId: string }) {
  const { key, name } = useChatCli(sessionId);
  const level = key ? CONTEXT_MAP.cli[key]?.level ?? 'none' : 'none';
  const total = useIdx((s) => latestContext(s.messages[sessionId] ?? EMPTY_MESSAGES));
  const updating = useIdx((s) => contextUpdating(s.messages[sessionId] ?? EMPTY_MESSAGES));
  // Read again after every new reading from a reply (the breakdown changes with each turn). While the figure is updating after a compaction,
  // the live breakdown is not shown either: every place shows the same one figure, or says it is updating.
  const { map: liveMap } = useContextMap(sessionId, level === 'breakdown', total);
  const map = updating ? null : liveMap;
  const store = useIdxStore();
  // The estimate is worked out when a new reading arrives, not on every streamed token.
  const view = useMemo(() => {
    const reported = contextView(map, total, level);
    return estimatedContext(reported, store.getState().messages[sessionId] ?? EMPTY_MESSAGES) ?? reported;
  }, [map, total, level, store, sessionId]);
  const buckets = useMemo(() => contextBuckets(view), [view]);
  const known = view.usedShare !== undefined && view.used !== undefined && view.max !== undefined;
  // The context meter fills up: ink, amber when close to full, red when almost full, with one phrase (never the plan-limit words).
  const step = contextLevel(known ? view.usedPercent ?? (view.used! / view.max!) * 100 : undefined);
  const alarm = step.level === 'near' || step.level === 'full';
  return (
    <Block id="context" label={CHAT_INFO.sections.context} title={known ? `${CHAT_INFO.sections.context} \u00b7 ${CHAT_INFO.context.used(view.usedShare!)}` : CHAT_INFO.sections.context}
      action={known ? <span data-context-window className="font-mono text-caption tabular-nums text-muted-foreground">{CHAT_INFO.context.ofWindow(formatTokens(view.used!), formatTokens(view.max!))}</span> : undefined}>
      {known ? (
        <div data-testid="info-context" data-level={view.level} className="flex flex-col gap-2.5">
          <div role="img" aria-label={`${CONTEXT_MAP.barLabel}: ${view.usedShare!}${step.word ? `, ${step.word}` : ''}`} data-context-level={step.level} className="flex h-1 w-full overflow-hidden rounded-full bg-overlay-hover">
            {/* Close to full or more: one fill in the step's colour (the kinds are under More); below it, the kinds side by side. */}
            {alarm ? <span data-bucket="used" className={cn('h-full rounded-full', contextFillTone(step.level))} style={{ width: `${Math.min(100, view.usedPercent ?? 0)}%` }} />
              : (buckets.length > 0 ? buckets.filter((b) => b.id !== 'free') : [{ id: 'other', percent: view.usedPercent ?? 0 }]).map((b) => <span key={b.id} data-bucket={b.id} className={cn('h-full', BUCKET_TONE[b.id])} style={{ width: `${b.percent}%` }} />)}
          </div>
          {step.word ? <p data-context-step={step.level} className={cn('type-caption font-medium', contextTextTone(step.level))}>{step.word}</p> : null}
          {view.level === 'estimate' ? <p data-context-estimate className="type-meta text-subtle-foreground">{CHAT_INFO.context.estimate}</p> : null}
        </div>
      ) : <p data-testid="info-context-empty" className="type-meta text-subtle-foreground">{level === 'none' ? CHAT_INFO.context.notReported(name) : updating ? CHAT_INFO.context.updating : CHAT_INFO.context.noReadingYet}</p>}
    </Block>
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

/** Under More: what fills the window, by kind (the Context block above is one line and one bar). */
function ContextKindsSection({ sessionId }: { sessionId: string }) {
  const { key } = useChatCli(sessionId);
  const level = key ? CONTEXT_MAP.cli[key]?.level ?? 'none' : 'none';
  const total = useIdx((s) => latestContext(s.messages[sessionId] ?? EMPTY_MESSAGES));
  // After a compaction every place shows the one figure or says it is updating: no stale breakdown here either.
  const updating = useIdx((s) => contextUpdating(s.messages[sessionId] ?? EMPTY_MESSAGES));
  const { map: liveMap } = useContextMap(sessionId, level === 'breakdown', total);
  const map = updating ? null : liveMap;
  const store = useIdxStore();
  const view = useMemo(() => {
    const reported = contextView(map, total, level);
    return estimatedContext(reported, store.getState().messages[sessionId] ?? EMPTY_MESSAGES) ?? reported;
  }, [map, total, level, store, sessionId]);
  const buckets = useMemo(() => contextBuckets(view), [view]);
  if (buckets.length === 0) return null;
  return (
    <Section id="context-kinds" title={CHAT_INFO.context.byKind} defaultOpen={false}>
      <ul aria-label={CONTEXT_MAP.title} className="flex flex-col gap-1.5">
        {buckets.map((b) => (
          <li key={b.id} data-bucket-row={b.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto_3rem] items-center gap-2 type-meta tabular-nums">
            <span aria-hidden className={cn('size-2 rounded-xs', BUCKET_TONE[b.id], b.id === 'free' && 'ring-1 ring-inset ring-border bg-transparent')} />
            <Truncate text={b.label} className={b.id === 'free' ? 'text-muted-foreground' : 'text-foreground'} />
            <span className="text-right font-mono text-caption text-muted-foreground">{formatTokens(b.tokens)}</span>
            <span className="text-right font-mono text-caption text-muted-foreground">{b.share}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** Under More: the things inside the big rows (which tool servers, which memory files), for whoever wants them. The rows themselves are in the Context block. */
function ContextSection({ sessionId }: { sessionId: string }) {
  const { key } = useChatCli(sessionId);
  const level = key ? CONTEXT_MAP.cli[key]?.level ?? 'none' : 'none';
  const total = useIdx((s) => latestContext(s.messages[sessionId] ?? EMPTY_MESSAGES));
  const updating = useIdx((s) => contextUpdating(s.messages[sessionId] ?? EMPTY_MESSAGES));
  const { map: liveMap, error, reading, reload } = useContextMap(sessionId, level === 'breakdown', total);
  const map = updating ? null : liveMap;
  const view = useMemo(() => contextView(map, total, level), [map, total, level]);
  if (view.groups.length === 0) return null;
  const action = (
    <Tooltip label={CHAT_INFO.context.refresh}><IconButton label={CHAT_INFO.context.refresh} size="xs" variant="quiet" disabled={reading} onClick={reload}>{reading ? <Loader /> : <RefreshCw />}</IconButton></Tooltip>
  );
  return (
    <Section id="context" title={CHAT_INFO.context.breakdown} action={action} defaultOpen={false}>
      {error ? <p role="alert" className="text-sm text-danger-text"><CircleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{error}</p> : null}
      <ContextGroups view={view} />
    </Section>
  );
}

/** The big rows that can be opened (tool servers, memory files, helpers, skills) with what is in each. */
function ContextGroups({ view }: { view: ContextView }) {
  if (view.groups.length === 0) return null;
  return (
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
      <ContextGroups view={view} />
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

/** The columns of the limits table: mark, name, left, resets in. Each row is a grid of those four. */
const TABLE_ROW = '[&>[role=row]]:grid [&>[role=row]]:grid-cols-[1.25rem_minmax(0,1fr)_3.5rem_4rem] [&>[role=row]]:items-center [&>[role=row]]:gap-x-2';

/** The provider mark of an account row: the one CLI mark in its own colours (an ACP agent keeps its two letters). */
function AccountMark({ profile }: { profile: Profile }) {
  const agent = kindInfo(profile).agent;
  if (agent === 'acp') return <span aria-hidden className="inline-grid size-icon-sm shrink-0 place-items-center type-caption">{(profile.config?.acpMark || 'Aa').slice(0, 2)}</span>;
  const choice = brandIconForAccountKind(profile.kind ?? profile.provider) as AgentChoice | null;
  return choice ? <CliMark agent={choice} always surface="panel" bare /> : <span aria-hidden className="size-icon-sm shrink-0" />;
}

/**
 * ticket 1562: the account this chat uses has ONE bar (it fills with what is LEFT, the same thing the words say) and the line "This chat \u00b7 resets
 * in 2d 5h". Under it one sentence, only when a rule fires (another account has a lot left and resets soon). Then a plain table of every other
 * connected account: mark, name, what is left, time to reset, most left first; no bars. An account whose tool reports nothing says "Not reported".
 * Every figure comes from the one limit view, so the table, the bar and the message-box figure cannot disagree.
 */
function LimitsBlock({ sessionId }: { sessionId: string }) {
  const profileId = useIdx((s) => s.sessions[sessionId]?.profileId);
  const chatModel = useIdx((s) => latestUsage(s.messages[sessionId] ?? [])?.model ?? s.sessions[sessionId]?.model ?? null);
  const profiles = useIdx((s) => s.profiles);
  const usage = useAccountMeta((s) => s.usage);
  const now = useNow(USAGE_STRIP.tickMs);
  // A notice from the agent with no reading behind it (an agent that reports no figures) still says the limit is near.
  const near = useIdx((s) => latestLimit(s.messages[sessionId] ?? EMPTY_MESSAGES));
  const nearNotice = near !== null && near.tone !== 'info' && !limitIsReached(near) && (near.resetsAt === undefined || near.resetsAt > now) ? near.title : null;
  const several = (p: Profile): boolean => profiles.filter((x) => kindInfo(x).agent === kindInfo(p).agent).length > 1;
  // An agent with several accounts is named in full ("Claude \u00b7 Work"), never by the account alone.
  const nameOf = (p: Profile): string => {
    const tag = accountTag(p, profiles) ?? agentNameOf(p);
    return several(p) && tag !== agentNameOf(p) ? agentAccountName(agentNameOf(p), tag, ' \u00b7 ') : tag;
  };
  // Every connected account is listed. One that is switched off, or whose agent is not on this Mac, is skipped unless it still holds a reading.
  const inputs = useMemo(() => profiles.filter((p) => p.off !== true && (p.available !== false || usage[p.id] !== undefined)).map((p): LimitsAccountInput => {
    const planWindows = capabilitiesOf(p).usageStyle === 'plan-windows';
    return { id: p.id, name: nameOf(p), agent: kindInfo(p).agent, perUse: capabilitiesOf(p).billing === 'per-token',
      view: planWindows ? limitView(usage[p.id], now, p.id === profileId ? { model: chatModel } : {}) : undefined };
  }), [profiles, usage, now, profileId, chatModel]); // eslint-disable-line react-hooks/exhaustive-deps
  const ownProfile = profiles.find((p) => p.id === profileId);
  const own = inputs.find((i) => i.id === profileId);
  const ownRow = own ? limitsRow(own, now) : undefined;
  const table = useMemo(() => limitsTable(inputs, profileId, now), [inputs, profileId, now]);
  const hint = useMemo(() => limitsHint(table, now), [table, now]);
  const win = own?.view?.tightest;
  const noticeLine = nearNotice ? nearNotice.replace(/ \u00b7 \d+% used\.?$/, '').replace(/[.!?]?$/, '.') : null;
  if (!ownProfile && table.length === 0 && !noticeLine) return null;
  const T = LIMITS_TABLE.copy;
  const figured = ownRow !== undefined && ownRow.left !== undefined && win !== undefined;
  const bar = figured ? leftBar(limitBarOf(win)) : undefined;
  const low = ownRow?.low === true;
  const spent = ownRow?.left === 0;
  // The account's other windows (5-hour, per-model) stay one click away under its bar, as before; the bar is the tightest.
  const ownOthers = own?.view?.windows.filter((w) => w.id !== win?.id) ?? [];
  const otherWindow = (w: LimitWindowView, who: string) => (
    <li key={w.id} data-limit-other={w.id}>
      <LimitRow className="type-caption font-normal" label={`${who} ${w.name}`} bar={limitBarOf(w)} hover={limitHoverText(w, now)} name={<span className="text-subtle-foreground">{w.name}</span>}
        meta={[w.reset ? LIMIT_VIEW.copy.resets(w.reset) : null, w.age ?? null].filter(Boolean).join(' \u00b7 ') || undefined}
        attrs={{ figure: { 'data-limit-other-value': true } }} />
    </li>
  );
  /** Hover of a table row: every window of that account, the tightest first, so nothing is hidden for good. */
  const rowHover = (id: string): string | undefined => {
    const v = inputs.find((i) => i.id === id)?.view;
    if (!v || v.windows.length === 0) return undefined;
    const first = v.tightest ? [v.tightest, ...v.windows.filter((w) => w.id !== v.tightest!.id)] : v.windows;
    return first.map((w) => limitHoverText(w, now)).join('\n\n');
  };
  return (
    <Block id="limits" title={CHAT_INFO.sections.limits}>
      <div className="flex flex-col gap-3">
        {ownProfile && figured && bar && ownRow ? (
          <div data-limits-account={ownProfile.id} data-active className="flex min-w-0 items-start gap-2.5">
            <span className="mt-0.5 shrink-0"><AccountMark profile={ownProfile} /></span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <LimitRow className="type-meta" label={`${ownRow.name} ${win!.name}`} bar={bar} hover={limitHoverText(win!, now)}
                meta={[ownRow.resetIn ? T.thisChatResets(ownRow.resetIn) : T.thisChat, win!.age ?? null].filter(Boolean).join(' \u00b7 ')}
                name={<Truncate text={ownRow.name} full={`${agentNameOf(ownProfile)} \u00b7 ${ownProfile.label}`} className="min-w-0 font-medium text-foreground" />}
                attrs={{ figure: { 'data-limit-value': true, 'data-low': low || undefined, 'data-spent': spent || undefined, 'data-stale': win!.stale || undefined }, meter: { 'data-limit-bar': true, 'data-low': low || undefined }, meta: { 'data-limit-window': true } }} />
              {ownOthers.length > 0 ? (
                <Fold id={`info.limits.more.${ownProfile.id}`} defaultOpen={false} headerClassName="type-caption font-normal text-subtle-foreground"
                  label={<span data-limit-more>{LIMIT_VIEW.copy.more(ownOthers.length)}</span>}>
                  <ul className="flex flex-col gap-2 pt-1">{ownOthers.map((w) => otherWindow(w, ownRow.name))}</ul>
                </Fold>
              ) : null}
              {/* Offered only where it helps: on the chat's own account when that plan is low or used up; one wording. */}
              {low || spent ? <p data-limit-switch className="type-caption font-normal"><ContinueWithAccount sessionId={sessionId} label={CHAT_INFO.limits.switchAccount} link /></p> : null}
            </div>
          </div>
        ) : noticeLine ? (
          <p data-limit-near className={cn('type-caption font-normal', limitTextTone('near'))}>{noticeLine}</p>
        ) : ownProfile && ownRow ? (
          <p data-limits-quiet className="type-caption font-normal text-subtle-foreground">{`${ownRow.name}: ${ownRow.note ?? T.notReported}`}</p>
        ) : null}
        {hint ? <p data-limits-hint className="type-meta text-foreground">{hint}</p> : null}
        {table.length > 0 ? (
          // A plain table (ARIA grid of rows, no boxes, no bars): mark, name, what is left, time to reset.
          <div role="table" data-limits-table aria-label={T.otherAccounts} className={cn('flex flex-col gap-1.5 type-meta', TABLE_ROW)}>
            <div role="row" className="type-caption text-muted-foreground">
              <span aria-hidden />
              <span role="columnheader">{T.otherAccounts}</span>
              <span role="columnheader" className="text-right">{T.headLeft}</span>
              <span role="columnheader" className="text-right">{T.headResets}</span>
            </div>
            {table.map((r) => {
              const p = profiles.find((x) => x.id === r.id)!;
              const tone = r.left === undefined ? undefined : r.reached || r.left === 0 ? limitTextTone('reached') : r.low ? limitTextTone('near') : undefined;
              return (
                <div key={r.id} role="row" data-limits-row={r.id} data-low={r.low || undefined} data-reported={r.left !== undefined}>
                  <span role="cell"><AccountMark profile={p} /></span>
                  <span role="cell" className="min-w-0"><Tooltip label={rowHover(r.id) ?? `${agentNameOf(p)} \u00b7 ${p.label}`}><span className="block min-w-0"><Truncate text={r.name} full={`${agentNameOf(p)} \u00b7 ${p.label}`} className="min-w-0 text-foreground" /></span></Tooltip></span>
                  {r.left === undefined ? (
                    <span role="cell" data-limits-note className="col-span-2 text-right text-subtle-foreground">{r.note}</span>
                  ) : (
                    <>
                      <span role="cell" data-limits-left className={cn('text-right tabular-nums font-medium', tone ?? 'text-foreground')}>{`${r.left}%`}</span>
                      <span role="cell" data-limits-reset className="text-right tabular-nums text-muted-foreground">
                        {r.resetIn ? <Tooltip label={rowHover(r.id) ?? T.chipHover(r.name, r.window ?? '', r.left, r.resetDate)}><span aria-description={r.resetDate}>{r.resetIn}</span></Tooltip> : '\u2013'}
                      </span>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    </Block>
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

function OutputsBlock({ sessionId }: { sessionId: string }) {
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
  const row = (p: string, icon: ReactNode, title: string, label: string) => (
    <li key={p}>
      <Button variant="quiet" size="sm" data-output={title} aria-label={CHAT_INFO.outputs.open(title)} onClick={() => open(p)}
        className="type-meta w-full justify-start gap-2.5 font-normal text-muted-foreground hover:text-foreground">
        <span aria-hidden className="inline-grid size-icon-sm shrink-0 place-items-center text-subtle-foreground [&_svg]:size-icon-sm">{icon}</span>
        <Truncate text={title} className="min-w-0 flex-1 text-left" />
        <span className="shrink-0 text-subtle-foreground">{label}</span>
      </Button>
    </li>
  );
  return (
    <Block id="outputs" title={CHAT_INFO.sections.outputs}>
      {all.length === 0 ? <p className="type-meta text-subtle-foreground">{CHAT_INFO.outputs.none}</p> : (
        <div className="flex flex-col">
          <ul className="flex flex-col">
            {shown.map((p) => {
              const rel = projectRelative(p, root);
              return row(p, IMAGE_FILE.test(p) ? <ImageIcon /> : <FileText />, rel.slice(rel.lastIndexOf('/') + 1), written.has(p) ? CHAT_INFO.outputs.written : CHAT_INFO.outputs.edited);
            })}
          </ul>
          {files.length === 0 ? <p className="type-meta text-subtle-foreground">{CHAT_INFO.outputs.noResults}</p> : null}
          {others.length > 0 ? (
            <Fold label={<span className="type-meta flex min-w-0 flex-1 items-center justify-between gap-2 text-muted-foreground"><span className="truncate">{CHAT_INFO.outputs.changed}</span><span className="tabular-nums text-subtle-foreground">{others.length}</span></span>} panelClassName="pl-6">
              <ul className="flex flex-col">
                {others.map((p) => row(p, <FileText />, projectRelative(p, root), written.has(p) ? CHAT_INFO.outputs.written : CHAT_INFO.outputs.edited))}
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
    </Block>
  );
}
