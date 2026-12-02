import { AGENT_CHOICE_LABEL, CHAT_AGENTS, CHAT_INFO, CLI_MARK, COMPOSER, INFO_TABS_LAYOUT, LIMIT_REACHED, MCP, type AgentChoice } from '#config';
import { plainStop } from '../lib/plainError';
import { CHAT_SURFACE, branchChipText } from '@idx/protocol/config-chatstd';
import { isAutoModel } from '@idx/protocol/model-names';
import { BrandIcon } from '../ui/BrandIcon';
import { earlierLegs, type EarlierLeg } from '../chat/EarlierParts';
import { latestUsage } from '../chat/usage';
import { modelLabel } from '../composer/models';
import { Copy, GitBranch, Laptop, Smartphone } from 'lucide-react';
import { type MouseEvent, type ReactNode, useMemo, useRef, useState } from 'react';
import { resetText } from '../accounts/meta';
import { accountTag, withAccount } from '../accounts/shortName';
import { useBranchBadge, shortBranch, isOwnCopyBranch } from '../chat/branchBadge';
import { copyText } from '../lib/clipboard';
import { latestLimit } from '../chat/timeline';
import { useChatLimit } from '../accounts/limit';
import { useChatTimeline } from '../details/useChatItems';
import { cn } from '../lib/cn';
import { useActions, useIdx } from '../store/context';
import { useChatSessionId } from '../store/chatScope';
import { EMPTY_MESSAGES } from '../store/store';
import { useAccountCapabilities } from '../accounts/capabilities';
import { agentOfSession, CliMark } from '../ui/CliMark';
import { agentLine } from '../agentruns/agentName';
import { runningChatAgents, useChatAgents } from '../chat/chatAgents';
import { liveStepText } from '../chat/ToolStep';
import { isMasterShown, useMasterOn } from '../master/useMaster';
import { Button, IconButton, Switch, TextLink, Tabs, Truncate } from '../ui';
import { DropdownMenu, type MenuEntry } from '../ui/DropdownMenu';
import { menuModel } from '../ui/menuModel';
import { useChatRoster } from '../agentruns/useRoster';
import { useBackgroundFailed } from '../chat/BackgroundWork';
import { usePrefs } from '../theme/prefs';
import { ContextTab } from './ContextTab';
import { type InfoTab, hiddenTabs, hideInfoTab, moveInfoTab, shownTabs, showInfoTab, useInfoTab } from './infoTab';
import { OutputsTab } from './OutputsTab';
import { limitIsReached, useChatCli } from './shared';
import { ToolsTab } from './ToolsTab';
import { UsageTab } from './UsageTab';
import { WorkTab } from './WorkTab';

/**
 * ticket 1265, ticket 1600: the chat's Details column. Above, what the chat is doing and what it runs on; below, FIVE FLAT TABS, one open at a time
 * (remembered per window): Work, Outputs, Usage, Context, Tools. No fold sits inside a fold anywhere in it, and a list shows at most one
 * "Show all (N)" link for its tail. Every number is reported by the CLI or the host; a CLI that reports less says so.
 */
export function ChatInfoView() {
  // ticket 1273: inside a chat group, that group's chat; else the chat in front.
  const sessionId = useChatSessionId();
  const exists = useIdx((s) => (sessionId ? s.sessions[sessionId] !== undefined : false));
  if (!sessionId || !exists) return <p className="p-4 text-sm text-muted-foreground">{CHAT_INFO.noChat}</p>;
  return <ChatInfo key={sessionId} sessionId={sessionId} />;
}

export function ChatInfo({ sessionId }: { sessionId: string }) {
  return (
    <div data-testid="chat-info" aria-label={CHAT_INFO.label} className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4.5 pb-4">
      <StatusBlock sessionId={sessionId} />
      <AgentsBlock sessionId={sessionId} />
      <InfoTabs sessionId={sessionId} />
    </div>
  );
}

/** The label of a block: 12 px, sentence case, secondary ink. */
const BLOCK_LABEL = 'type-caption text-muted-foreground';

/** A block of Details: a 6% hairline above it, a label in secondary ink, then its content. */
function Block({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-label={title} data-info-block={id} className="border-t border-separator py-3.5">
      <div className="mb-2.5 flex min-h-4 items-center justify-between gap-2">
        <div role="heading" aria-level={3} className={BLOCK_LABEL}>{title}</div>
      </div>
      {children}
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

// ---------------------------------------------------------------- Status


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

const legAgent = (name: string): AgentChoice | null => (Object.entries(AGENT_CHOICE_LABEL).find(([, n]) => n === name)?.[0]
  ?? Object.entries(CLI_MARK.names).find(([, n]) => n === name)?.[0] ?? null) as AgentChoice | null;

/** The folder's branch and the phone switch, as two flat rows under the agents. (The project folder and "This Mac" say nothing the window does not already.) */
function EnvironmentRows({ sessionId }: { sessionId: string }) {
  const actions = useActions();
  const session = useIdx((s) => s.sessions[sessionId]);
  const phone = useIdx((s) => s.phone[sessionId]);
  const badge = useBranchBadge(sessionId);
  const cardBranch = useIdx((s) => {
    const id = session?.projectId;
    const c = id ? s.projectCards[id] : undefined;
    return c?.git && c.branch ? shortBranch(c.branch) : null;
  });
  const phoneCap = useAccountCapabilities(session?.profileId).view('phoneAccess');
  if (!session) return null;
  const ownCopy = !!badge && isOwnCopyBranch(badge);
  const started = session.providerSessionId !== undefined;
  const phoneOn = phone?.status === 'on' || phone?.status === 'connecting';
  return (
    <>
      {badge ? (
        ownCopy ? (
          <Row icon={<GitBranch />} title={CHAT_INFO.env.worktreeHelp}
            end={badge.dirty ? <span>{CHAT_INFO.env.unsaved}</span> : undefined}>
            <span>{cardBranch ? branchChipText(cardBranch, true) : CHAT_SURFACE.copy.suffix}</span>
            {cardBranch ? <IconButton label={COMPOSER.copyBranch} size="xs" variant="quiet" onClick={() => void copyText(cardBranch, 'Branch')}><Copy /></IconButton> : null}
          </Row>
        ) : (
          <Row icon={<GitBranch />} title={[badge.branch, badge.worktree ? CHAT_INFO.env.worktreeHelp : null].filter(Boolean).join(' \u00b7 ')}
            end={badge.dirty || badge.worktree ? <span>{[badge.worktree ? CHAT_INFO.env.worktree : null, badge.dirty ? CHAT_INFO.env.unsaved : null].filter(Boolean).join(' \u00b7 ')}</span> : undefined}>
            <Truncate text={shortBranch(badge.branch)} className="min-w-0 flex-1 font-mono text-sm" />
          </Row>
        )
      ) : null}
      {session.kind === 'claude' ? (
        <Row icon={<Smartphone />} title={!started ? CHAT_INFO.env.phoneNeedsStart : phoneCap.enabled ? CHAT_INFO.env.phoneHelp : phoneCap.note}
          end={<Switch aria-label={CHAT_INFO.env.phone} checked={phoneOn} disabled={!started || !phoneCap.enabled} onChange={() => void actions.setPhoneAccess(sessionId, !phoneOn)} />}>
          <span>{CHAT_INFO.env.phone}</span>
          {phone?.status === 'connecting' ? <span className="text-muted-foreground">{'\u00b7'} {MCP.statusLabels.pending}</span> : null}
        </Row>
      ) : null}
    </>
  );
}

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
  // ticket 1600: the CHAT'S own model. A model the chat was set to run on wins. Only a chat that lets the agent pick (Auto, default) reads the model
  // of its latest reply: a reply's model can be a helper's (the agent's reply carried only the busiest model of the turn), never the chat's own pick then.
  const picked = useIdx((s) => s.sessions[sessionId]?.model);
  const replied = useIdx((s) => latestUsage(s.messages[sessionId] ?? [])?.model ?? null);
  const nowModel = picked && !isAutoModel(picked) ? picked : replied ?? picked ?? null;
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
      <EnvironmentRows sessionId={sessionId} />
    </Block>
  );
}


// ---------------------------------------------------------------- Tabs

/**
 * The five tabs, in the person's order (right-click a tab: Move left, Move right, Hide this tab; "Show hidden tabs" brings one back). A master
 * chat shows its own Work column (the master panel), so its Work tab is left out here; Work cannot be hidden while something in it needs you.
 */
function InfoTabs({ sessionId }: { sessionId: string }) {
  const session = useIdx((s) => s.sessions[sessionId]);
  const masterOn = useMasterOn();
  const stored = useInfoTab((s) => s.tab);
  const set = useInfoTab((s) => s.set);
  const order = usePrefs((p) => p.infoTabOrder);
  const hiddenIds = usePrefs((p) => p.infoTabHidden);
  const { counts } = useChatRoster(sessionId);
  const failedJobs = useBackgroundFailed(sessionId);
  const [menu, setMenu] = useState<{ kind: 'tab'; id: InfoTab } | { kind: 'hidden' } | null>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const masterWork = isMasterShown(session, masterOn);
  const workNeedsYou = counts.needs > 0 || failedJobs > 0;
  const layout = { infoTabOrder: order, infoTabHidden: hiddenIds };
  const tabs = shownTabs(layout, { masterWork, workNeedsYou });
  const hidden = hiddenTabs(layout, tabs, masterWork);
  const tab: InfoTab = stored !== null && tabs.includes(stored) ? stored : tabs[0]!;
  if (!session) return null;
  const T = CHAT_INFO.tabs;
  const L = INFO_TABS_LAYOUT.copy;
  const label = (t: InfoTab): string => T[t];
  const entries: MenuEntry[] = menu === null ? [] : menu.kind === 'hidden'
    ? menuModel(hidden.map((t): MenuEntry => ({ kind: 'item', id: `show-${t}`, label: L.showOne(label(t)), onSelect: () => { showInfoTab(t); set(t); } })))
    : (() => {
      const at = tabs.indexOf(menu.id);
      const lockedWork = menu.id === 'work' && workNeedsYou;
      const id = menu.id;
      return menuModel([
        { kind: 'item', id: 'left', label: L.moveLeft, disabled: at <= 0, onSelect: () => moveInfoTab(id, -1, tabs) },
        { kind: 'item', id: 'right', label: L.moveRight, disabled: at < 0 || at >= tabs.length - 1, onSelect: () => moveInfoTab(id, 1, tabs) },
        { kind: 'item', id: 'hide', label: L.hide, disabled: lockedWork || tabs.length <= 1, onSelect: () => hideInfoTab(id) },
      ]);
    })();
  const onContextMenu = (e: MouseEvent<HTMLElement>) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-info-tab]');
    if (!el) return;
    e.preventDefault();
    anchor.current = el;
    setMenu({ kind: 'tab', id: el.getAttribute('data-info-tab') as InfoTab });
  };
  return (
    <section data-info-tabs className="border-t border-separator pt-1.5">
      <div onContextMenu={onContextMenu}>
        <Tabs label={T.label} variant="underline" idBase="info" value={tab} onValueChange={set} className="gap-0 [&_[role=tab]]:px-1.5 [&_[role=tab]]:text-[length:var(--idx-text-meta)]"
          items={tabs.map((t) => ({ value: t, label: label(t), testId: `info-tab-${t}`, attrs: { 'data-info-tab': t } }))} />
      </div>
      {hidden.length > 0 ? (
        <div className="pt-1"><Button size="sm" variant="quiet" data-info-show-hidden aria-haspopup="menu" onClick={(e) => { anchor.current = e.currentTarget; setMenu({ kind: 'hidden' }); }}>{L.showHidden(hidden.length)}</Button></div>
      ) : null}
      {menu ? <DropdownMenu label={menu.kind === 'tab' ? L.menuLabel(label(menu.id)) : L.showHidden(hidden.length)} entries={entries} anchorRef={anchor} open onOpenChange={(o) => { if (!o) setMenu(null); }} /> : null}
      <div role="tabpanel" id={`info-panel-${tab}`} aria-labelledby={`info-tab-${tab}`} data-info-tabpanel={tab} tabIndex={0} className="pt-3 focus-visible:outline-2 focus-visible:outline-ring">
        {tab === 'work' ? <WorkTab sessionId={sessionId} projectId={session.projectId} />
          : tab === 'outputs' ? <OutputsTab sessionId={sessionId} />
          : tab === 'usage' ? <UsageTab sessionId={sessionId} />
          : tab === 'context' ? <ContextTab sessionId={sessionId} />
          : <ToolsTab sessionId={sessionId} />}
      </div>
    </section>
  );
}
