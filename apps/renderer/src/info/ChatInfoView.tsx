import { AGENT_CHOICE_LABEL, CHAT_INFO, CLI_MARK, INFO_TABS_LAYOUT, LIMIT_REACHED, type AgentChoice } from '#config';
import { plainStop } from '../lib/plainError';
import { BrandIcon } from '../ui/BrandIcon';
import { earlierLegs, type EarlierLeg } from '../chat/EarlierParts';
import { ChevronDown, Laptop } from 'lucide-react';
import { type MouseEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { resetText } from '../accounts/meta';
import { latestLimit } from '../chat/timeline';
import { useChatLimit } from '../accounts/limit';
import { cn } from '../lib/cn';
import { useActions, useIdx } from '../store/context';
import { useChatSessionId } from '../store/chatScope';
import { useFreshLimitReading } from './useFreshLimits';
import { EMPTY_MESSAGES } from '../store/store';
import { agentLine } from '../agentruns/agentName';
import { isMasterShown, useMasterOn } from '../master/useMaster';
import { Button, TextLink, Tabs, Truncate } from '../ui';
import { splitTabs, tabsToShow, useStripRoom } from '../ui/TabOverflow';
import { DropdownMenu, type MenuEntry } from '../ui/DropdownMenu';
import { menuModel } from '../ui/menuModel';
import { useChatRoster } from '../agentruns/useRoster';
import { useBackgroundFailed } from '../chat/BackgroundWork';
import { usePrefs } from '../theme/prefs';
import { ContextTab, useContextEmpty } from './ContextTab';
import { EMPTY_TABS_RULE, type InfoTab, hiddenTabs, hideInfoTab, moveInfoTab, shownTabs, showInfoTab, useInfoTab } from './infoTab';
import { OverviewTab } from './OverviewTab';
import { limitIsReached } from './shared';
import { ToolsPart, useToolsEmpty } from './ToolsTab';
import { UsageTab, useUsageEmpty } from './UsageTab';
import { useWorkEmpty, WorkTab } from './WorkTab';

/**
 * ticket 1265, ticket 1600: the chat's Details column. Above, only what needs the person; below, FIVE FLAT TABS, one open at a time
 * (remembered per window): Overview, Helpers, Context, Usage, Tools. No fold sits inside a fold anywhere in it, and a list shows at most one
 * "Show all (N)" link for its tail. Every number is reported by the CLI or the host; a CLI that reports less says so.
 */
export function ChatInfoView() {
  // ticket 1273: inside a chat group, that group's chat; else the chat in front.
  const sessionId = useChatSessionId();
  const exists = useIdx((s) => (sessionId ? s.sessions[sessionId] !== undefined : false));
  if (!sessionId || !exists) return <><TabRow /><p className="p-4 text-sm text-muted-foreground">{CHAT_INFO.noChat}</p></>;
  return <ChatInfo key={sessionId} sessionId={sessionId} />;
}

/** ticket 2034: the column's one top row: the tabs, with room at its end for the column's close button. */
function TabRow({ children }: { children?: ReactNode }) {
  return <div data-info-tabrow className="flex h-group-header shrink-0 items-center gap-1 border-b border-separator pl-2 pr-11">{children}</div>;
}

export function ChatInfo({ sessionId }: { sessionId: string }) {
  useFreshLimitReading(sessionId);
  return (
    <div data-testid="chat-info" aria-label={CHAT_INFO.label} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <InfoTabs sessionId={sessionId} />
    </div>
  );
}

// ---------------------------------------------------------------- Top line

const legAgent = (name: string): AgentChoice | null => (Object.entries(AGENT_CHOICE_LABEL).find(([, n]) => n === name)?.[0]
  ?? Object.entries(CLI_MARK.names).find(([, n]) => n === name)?.[0] ?? null) as AgentChoice | null;

/**
 * ticket 1600, ticket 1899: above the tabs stands only what is said nowhere else: a limit or a failure, with its sentence. The
 * model is in the message box and the branch in the summary card, so neither is repeated here. An earlier agent of a chat that went on in other
 * agents (ticket 1266) is listed too, each openable. With none of these there is no top line.
 */
function TopLine({ sessionId }: { sessionId: string }) {
  const actions = useActions();
  const status = useIdx((s) => s.sessions[sessionId]?.status);
  const lastError = useIdx((s) => s.sessions[sessionId]?.lastError);
  const limit = useIdx((s) => latestLimit(s.messages[sessionId] ?? EMPTY_MESSAGES));
  // The one limit rule (accounts/limit.ts): a refusal ends at its reset, on a newer reading with room, or on a later real reply.
  const { reach, now } = useChatLimit(sessionId);
  const projectId = useIdx((s) => s.sessions[sessionId]?.projectId);
  // ticket 1266: a chat that went on in other agents lists each leg, oldest first; here the newest comes first.
  const legsKey = useIdx((s) => JSON.stringify(earlierLegs(s, sessionId)));
  const legs = useMemo(() => (JSON.parse(legsKey) as EarlierLeg[]).reverse(), [legsKey]);
  // "Limit reached" is said only when the limit IS reached (the agent refused); a warning that it is near belongs to the Limits block, in amber.
  const limitTitle = limit !== null && limitIsReached(limit) ? limit.title : LIMIT_REACHED.copy.title(reach?.name ?? '', null);
  const limitResets = reach?.resetsAt ?? limit?.resetsAt;
  const c = CHAT_INFO.status;
  // ticket 2004: a waiting request is its card in the chat; it is not said again here (one home per fact).
  const view = reach !== null ? { word: c.limit, text: limitResets ? `${limitTitle} \u00b7 ${CHAT_INFO.limits.resets(resetText(limitResets, now) ?? '')}` : limitTitle, tone: 'text-attn-text' }
    : status === 'error' ? { word: c.failed, text: plainStop(lastError) || CHAT_INFO.waiting.error, tone: 'text-danger-text' }
    : null;
  if (view === null && legs.length === 0) return null;
  return (
    <section aria-label="Status" data-info-status data-state={status} className="flex flex-col gap-1.5 pb-1 pt-3">
      {view ? (
        <div className="flex flex-col type-meta">
          <span data-info-status-word className={cn('font-medium', view.tone)}>{view.word}</span>
          <p data-info-status-text className="text-muted-foreground">{/[.!?]$/.test(view.text) ? view.text : `${view.text}.`}</p>
        </div>
      ) : null}
      {legs.length > 0 ? (
        <ul className="flex flex-col">
          {legs.map((l) => {
            const mark = legAgent(l.cli);
            return (
              <li key={l.sessionId} data-agent-leg="earlier" className="flex h-7.5 min-w-0 items-center gap-2.5 type-meta text-muted-foreground">
                {mark === 'acp' ? <span aria-hidden className="inline-flex size-4 items-center justify-center type-caption">Aa</span> : mark ? <BrandIcon id={mark} size="icon" /> : <Laptop aria-hidden className="size-icon-sm" />}
                <Truncate text={agentLine(l.cli, l.model)} className="min-w-0 flex-1" />
                {projectId ? <TextLink onClick={() => void actions.openChat(projectId, l.sessionId)}>{CHAT_INFO.agents.open}</TextLink> : null}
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
 * chat shows its own Work column (the master panel), so its Helpers tab is left out here; Helpers cannot be hidden while something in it needs you.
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
  const allowed = shownTabs(layout, { masterWork, workNeedsYou });
  const hidden = hiddenTabs(layout, allowed, masterWork);
  // ticket 2006, 2049: a tab with nothing in it is not drawn, also not the one open in the last chat; Overview always stands. Until that is known
  // (the chat's rows or the Mac's answer are still coming) the open tab keeps its place and no other appears.
  const loaded = useIdx((s) => s.messagesLoad[sessionId]?.status === 'ready');
  const noWork = useWorkEmpty(sessionId);
  const empty: Partial<Record<InfoTab, boolean | null>> = { work: workNeedsYou ? false : noWork, context: useContextEmpty(sessionId), usage: useUsageEmpty(sessionId), tools: useToolsEmpty(sessionId) };
  const filled = allowed.filter((t) => !EMPTY_TABS_RULE.on || t === 'overview' || empty[t] === false || (t === stored && (empty[t] === null || !loaded)));
  const tabs = filled.length > 0 ? filled : allowed.slice(0, 1);
  const tab: InfoTab = stored !== null && tabs.includes(stored) ? stored : tabs[0]!;
  const fit = splitTabs(tabs.map((t) => ({ id: t })), tab, tabsToShow(tabs.length, strip.room, INFO_TABS_LAYOUT.tabMinPx, strip.gap, tabs.length, moreShown.current));
  moreShown.current = fit.overflow.length > 0;
  useEffect(() => { useInfoTab.getState().setDrawn(tab); return () => useInfoTab.getState().setDrawn(null); }, [tab]);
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
  // A link to another tab is a click asking for it, so a hidden one comes back.
  const goTo = (t: InfoTab): void => { showInfoTab(t); set(t); };
  const onContextMenu = (e: MouseEvent<HTMLElement>) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-info-tab]');
    if (!el) return;
    e.preventDefault();
    anchor.current = el;
    setMenu({ kind: 'tab', id: el.getAttribute('data-info-tab') as InfoTab });
  };
  return (
    <section data-info-tabs className="flex min-h-0 flex-1 flex-col">
      <div onContextMenu={onContextMenu}>
        <TabRow>
          <div ref={setStripEl} data-info-strip className="flex min-w-0 flex-1 items-center gap-1">
            <Tabs label={T.label} variant="pill" idBase="info" value={tab} onValueChange={set} className="min-w-0"
              items={fit.visible.map(({ id: t }) => ({ value: t as InfoTab, label: label(t as InfoTab), testId: `info-tab-${t}`, attrs: { 'data-info-tab': t } }))} />
            {fit.overflow.length > 0 ? (
              <Button size="sm" variant="quiet" data-strip-tail data-info-more aria-haspopup="menu" aria-label={L.moreLabel} className="shrink-0" onClick={(e) => { anchor.current = e.currentTarget; setMenu({ kind: 'more' }); }}>{L.more}<ChevronDown aria-hidden /></Button>
            ) : null}
          </div>
        </TabRow>
      </div>
      {menu ? <DropdownMenu label={menu.kind === 'tab' ? L.menuLabel(label(menu.id)) : menu.kind === 'more' ? L.moreLabel : L.showHidden(hidden.length)} entries={entries} anchorRef={anchor} open onOpenChange={(o) => { if (!o) setMenu(null); }} /> : null}
      <div data-info-scroll className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-4 pb-4">
        {hidden.length > 0 ? (
          <div className="pt-1"><Button size="sm" variant="quiet" data-info-show-hidden aria-haspopup="menu" onClick={(e) => { anchor.current = e.currentTarget; setMenu({ kind: 'hidden' }); }}>{L.showHidden(hidden.length)}</Button></div>
        ) : null}
        <TopLine sessionId={sessionId} />
        <div role="tabpanel" id={`info-panel-${tab}`} aria-labelledby={`info-tab-${tab}`} data-info-tabpanel={tab} tabIndex={0} className={cn('focus-visible:outline-2 focus-visible:outline-ring', (tab === 'usage' || tab === 'tools') && 'pt-3')}>
          {tab === 'overview' ? <OverviewTab sessionId={sessionId} projectId={session.projectId} goTo={goTo} />
            : tab === 'work' ? <WorkTab sessionId={sessionId} projectId={session.projectId} />
            : tab === 'usage' ? <UsageTab sessionId={sessionId} />
            : tab === 'tools' ? <ToolsPart sessionId={sessionId} />
            : <ContextTab sessionId={sessionId} goTo={goTo} />}
        </div>
      </div>
    </section>
  );
}
