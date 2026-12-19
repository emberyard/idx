import { AGENT_CHOICE_LABEL, CHAT_AGENTS, CHAT_INFO, CLI_MARK, COMPOSER, INFO_TABS_LAYOUT, LIMIT_REACHED, MCP, type AgentChoice } from '#config';
import { plainStop } from '../lib/plainError';
import { CHAT_SURFACE, branchChipText } from '@idx/protocol/config-chatstd';
import { isAutoModel } from '@idx/protocol/model-names';
import { BrandIcon } from '../ui/BrandIcon';
import { earlierLegs, type EarlierLeg } from '../chat/EarlierParts';
import { latestUsage } from '../chat/usage';
import { modelLabel } from '../composer/models';
import { ChevronDown, GitBranch, Laptop } from 'lucide-react';
import { type MouseEvent, useMemo, useRef, useState } from 'react';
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
import { useFreshLimitReading } from './useFreshLimits';
import { EMPTY_MESSAGES } from '../store/store';
import { useAccountCapabilities } from '../accounts/capabilities';
import { agentOfSession, CliMark } from '../ui/CliMark';
import { agentLine } from '../agentruns/agentName';
import { runningChatAgents, useChatAgents } from '../chat/chatAgents';
import { liveStepText } from '../chat/ToolStep';
import { isMasterShown, useMasterOn } from '../master/useMaster';
import { Button, IconButton, Switch, TextLink, Tabs, Truncate } from '../ui';
import { splitTabs, tabsToShow, useStripRoom } from '../ui/TabOverflow';
import { DropdownMenu, type MenuEntry } from '../ui/DropdownMenu';
import { menuModel } from '../ui/menuModel';
import { useChatRoster } from '../agentruns/useRoster';
import { useBackgroundFailed } from '../chat/BackgroundWork';
import { usePrefs } from '../theme/prefs';
import { ContextTab } from './ContextTab';
import { type InfoTab, hiddenTabs, hideInfoTab, moveInfoTab, shownTabs, showInfoTab, useInfoTab } from './infoTab';
import { OutputsTab } from './OutputsTab';
import { OverviewTab } from './OverviewTab';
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
  useFreshLimitReading(sessionId);
  return (
    <div data-testid="chat-info" aria-label={CHAT_INFO.label} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-contain px-4.5 pb-4">
      <TopLine sessionId={sessionId} />
      <InfoTabs sessionId={sessionId} />
    </div>
  );
}

// ---------------------------------------------------------------- Top line

/** A quiet chip of the top line: state, model, branch. Only a state that needs you (amber) or failed (red) takes colour. */
const CHIP = 'inline-flex min-h-control-xs min-w-0 max-w-full items-center gap-1 rounded-md bg-overlay-hover px-1.5 type-meta';

const legAgent = (name: string): AgentChoice | null => (Object.entries(AGENT_CHOICE_LABEL).find(([, n]) => n === name)?.[0]
  ?? Object.entries(CLI_MARK.names).find(([, n]) => n === name)?.[0] ?? null) as AgentChoice | null;

/**
 * ticket 1600: the top of the column is ONE compact line: the state, the model and the branch, as quiet chips. The sentence under it shows only
 * for a state that needs you, a limit or a failure. "Runs on" and the phone switch are not here: the phone is the chat menu's Phone entry. An
 * earlier agent of a chat that went on in other agents (ticket 1266) is still listed under the line, each openable.
 */
function TopLine({ sessionId }: { sessionId: string }) {
  const actions = useActions();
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
  const session = useIdx((s) => s.sessions[sessionId]);
  const project = useIdx((s) => (session ? s.projects[session.projectId] : undefined));
  const profiles = useIdx((s) => s.profiles);
  const models = useIdx((s) => s.models);
  const { name: cliName } = useChatCli(sessionId);
  const badge = useBranchBadge(sessionId);
  const cardBranch = useIdx((s) => {
    const c = session?.projectId ? s.projectCards[session.projectId] : undefined;
    return c?.git && c.branch ? shortBranch(c.branch) : null;
  });
  // ticket 1266: a chat that went on in other agents lists each leg, oldest first; here the newest comes first.
  const legsKey = useIdx((s) => JSON.stringify(earlierLegs(s, sessionId)));
  const legs = useMemo(() => (JSON.parse(legsKey) as EarlierLeg[]).reverse(), [legsKey]);
  // ticket 1600: the CHAT'S own model. A model the chat was set to run on wins. Only a chat that lets the agent pick (Auto, default) reads the model
  // of its latest reply: a reply's model can be a helper's (the agent's reply carried only the busiest model of the turn), never the chat's own pick then.
  const picked = useIdx((s) => s.sessions[sessionId]?.model);
  const replied = useIdx((s) => latestUsage(s.messages[sessionId] ?? [])?.model ?? null);
  const nowModel = picked && !isAutoModel(picked) ? picked : replied ?? picked ?? null;
  // "Limit reached" is said only when the limit IS reached (the agent refused); a warning that it is near belongs to the Limits block, in amber.
  const limitOn = reach !== null;
  const limitTitle = limit !== null && limitIsReached(limit) ? limit.title : LIMIT_REACHED.copy.title(reach?.name ?? '', null);
  const limitResets = reach?.resetsAt ?? limit?.resetsAt;
  const c = CHAT_INFO.status;
  const view = asks > 0 ? { word: c.needsYou, text: CHAT_INFO.waiting.you(asks), tone: 'attn' as const }
    : limitOn ? { word: c.limit, text: limitResets ? `${limitTitle} \u00b7 ${CHAT_INFO.limits.resets(resetText(limitResets, now) ?? '')}` : limitTitle, tone: 'attn' as const }
    : status === 'error' ? { word: c.failed, text: plainStop(lastError) || CHAT_INFO.waiting.error, tone: 'danger' as const }
    : status === 'working' ? { word: c.working, text: step ?? c.workingNoStep, tone: 'none' as const }
    : agentsRunning > 0 ? { word: CHAT_AGENTS.copy.count(agentsRunning), text: CHAT_AGENTS.copy.countText, tone: 'none' as const }
    : { word: c.ready, text: c.readyText, tone: 'none' as const };
  if (!session) return null;
  const agent = agentOfSession(session, profiles);
  const branchText = badge ? (isOwnCopyBranch(badge) ? (cardBranch ? branchChipText(cardBranch, true) : CHAT_SURFACE.copy.suffix) : shortBranch(badge.branch)) : null;
  const modelText = withAccount(agentLine(cliName, nowModel ? modelLabel(nowModel, models) : null), accountTag(profiles.find((p) => p.id === session.profileId), profiles));
  return (
    <section aria-label="Status" data-info-status data-state={status} data-agents-running={agentsRunning > 0 ? agentsRunning : undefined} className="flex flex-col gap-1.5 pb-3 pt-1">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span data-info-status-word className={cn(CHIP, 'font-medium', view.tone === 'attn' ? 'text-attn-text' : view.tone === 'danger' ? 'text-danger-text' : 'text-foreground')}>{view.word}</span>
        <span data-agent-leg="current" data-info-model className={cn(CHIP, 'text-muted-foreground')}>
          {agent ? <CliMark session={session} agent={agent} always bare size="sm" /> : <Laptop aria-hidden className="size-icon-sm shrink-0" />}
          <Truncate text={modelText} className="min-w-0" />
        </span>
        {branchText ? (
          <span data-info-branch className={cn(CHIP, 'text-muted-foreground')} title={[badge!.branch, badge!.worktree ? CHAT_INFO.env.worktreeHelp : null, badge!.dirty ? CHAT_INFO.env.unsaved : null].filter(Boolean).join(' \u00b7 ')}>
            <GitBranch aria-hidden className="size-icon-sm shrink-0" />
            <Truncate text={branchText} className="min-w-0 font-mono" />
            {badge!.dirty ? <span aria-hidden className="shrink-0 text-subtle-foreground">{'\u00b7'} {CHAT_INFO.env.unsaved}</span> : null}
          </span>
        ) : null}
      </div>
      {view.tone !== 'none' ? <p data-info-status-text className="type-meta text-muted-foreground">{/[.!?]$/.test(view.text) ? view.text : `${view.text}.`}</p> : null}
      {legs.length > 0 ? (
        <ul className="flex flex-col">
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
      ) : null}
    </section>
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
  const [menu, setMenu] = useState<{ kind: 'tab'; id: InfoTab } | { kind: 'hidden' } | { kind: 'more' } | null>(null);
  const anchor = useRef<HTMLElement | null>(null);
  // ticket 1805: the tabs that do not fit fold into More (the same measured strip as the panel's other tab rows), never cut to "Cont".
  const [stripEl, setStripEl] = useState<HTMLDivElement | null>(null);
  const stripRef = useMemo(() => ({ current: stripEl }), [stripEl]);
  const strip = useStripRoom(stripRef);
  const moreShown = useRef(false);
  const masterWork = isMasterShown(session, masterOn);
  const workNeedsYou = counts.needs > 0 || failedJobs > 0;
  const layout = { infoTabOrder: order, infoTabHidden: hiddenIds };
  const tabs = shownTabs(layout, { masterWork, workNeedsYou });
  const hidden = hiddenTabs(layout, tabs, masterWork);
  const tab: InfoTab = stored !== null && tabs.includes(stored) ? stored : tabs[0]!;
  const fit = splitTabs(tabs.map((t) => ({ id: t })), tab, tabsToShow(tabs.length, strip.room, INFO_TABS_LAYOUT.tabMinPx, strip.gap, tabs.length, moreShown.current));
  moreShown.current = fit.overflow.length > 0;
  if (!session) return null;
  const T = CHAT_INFO.tabs;
  const L = INFO_TABS_LAYOUT.copy;
  const label = (t: InfoTab): string => T[t];
  const entries: MenuEntry[] = menu === null ? [] : menu.kind === 'more'
    ? menuModel(fit.overflow.map((o): MenuEntry => ({ kind: 'item', id: `more-${o.id}`, label: label(o.id as InfoTab), onSelect: () => set(o.id as InfoTab) })))
    : menu.kind === 'hidden'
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
        <div ref={setStripEl} data-info-strip className="flex min-w-0 items-center gap-1">
          <Tabs label={T.label} variant="underline" idBase="info" value={tab} onValueChange={set} className="min-w-0 gap-0 [&_[role=tab]]:px-1"
            items={fit.visible.map(({ id: t }) => ({ value: t as InfoTab, label: label(t as InfoTab), testId: `info-tab-${t}`, attrs: { 'data-info-tab': t } }))} />
          {fit.overflow.length > 0 ? (
            <Button size="sm" variant="quiet" data-strip-tail data-info-more aria-haspopup="menu" aria-label={L.moreLabel} className="shrink-0" onClick={(e) => { anchor.current = e.currentTarget; setMenu({ kind: 'more' }); }}>{L.more}<ChevronDown aria-hidden /></Button>
          ) : null}
        </div>
      </div>
      {hidden.length > 0 ? (
        <div className="pt-1"><Button size="sm" variant="quiet" data-info-show-hidden aria-haspopup="menu" onClick={(e) => { anchor.current = e.currentTarget; setMenu({ kind: 'hidden' }); }}>{L.showHidden(hidden.length)}</Button></div>
      ) : null}
      {menu ? <DropdownMenu label={menu.kind === 'tab' ? L.menuLabel(label(menu.id)) : menu.kind === 'more' ? L.moreLabel : L.showHidden(hidden.length)} entries={entries} anchorRef={anchor} open onOpenChange={(o) => { if (!o) setMenu(null); }} /> : null}
      <div role="tabpanel" id={`info-panel-${tab}`} aria-labelledby={`info-tab-${tab}`} data-info-tabpanel={tab} tabIndex={0} className="pt-3 focus-visible:outline-2 focus-visible:outline-ring">
        {tab === 'overview' ? <OverviewTab sessionId={sessionId} projectId={session.projectId} goTo={set} />
          : tab === 'work' ? <WorkTab sessionId={sessionId} projectId={session.projectId} />
          : tab === 'outputs' ? <OutputsTab sessionId={sessionId} />
          : tab === 'usage' ? <UsageTab sessionId={sessionId} />
          : tab === 'context' ? <ContextTab sessionId={sessionId} />
          : <ToolsTab sessionId={sessionId} />}
      </div>
    </section>
  );
}
