import { useCalmScreen } from '../store/calmScreen';
import { useEdgeFadeY } from '../lib/useEdgeFade';
import { useProjectCardsSync } from '../projects/cards';
import { hintShortcut } from '../keys/hints';
import { ACTION_COPY, keysFor, PHONE_ENTRY, SIDEBAR_FOOTER, SIDEBAR_LAYOUT, SIDEBAR_NAV, shortcutInfo } from '#config';

import { Bell, ChevronDown, CircleAlert, Gauge, MessageSquarePlus, Search, Settings, Smartphone, SquarePen } from 'lucide-react';
import type React from 'react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useArchive } from '../archive/useArchive';
import { cn } from '../lib/cn';
import { formatShortcut } from '../lib/format';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { useNeedsYouList } from '../store/attention';
import { attentionBadge } from '@idx/protocol/chat-facts';
import { loadAllSessions } from '../store/hydrate';
import { focusedProjectId, isListedProject, projectLabel, sidebarChats, thisProjectId } from '../store/selectors';
import { IconButton, Row, Tooltip } from '../ui';
import { useHintSlotStore } from '../ui/Toast';
import { PlaceIcon } from '../shell/PlaceIcon';
import { placeNoun } from '../shell/placeMenu';
import { EmptyChatsOffer } from './EmptyChats';
import { ChatsList } from './ChatsList';

import { OtherProjects } from './OtherProjects';
import { SidebarHold, useSidebarHold } from './stableOrder';
import { IdleRunsFeeder } from './useIdleHide';
import { useRovingSidebar } from './roving';
import { ThisProject } from './ThisProject';
import { TurnReminders } from './TurnFilter';
import { CutOffLine } from './CutOffLine';
import { useChatWarm } from '../store/chatWarm';
import { NextUpLine } from './NextUpLine';
import { WorkGroups, WorkNeeds } from '../work/WorkColumn';
import { useWorkColumn } from '../work/columnOn';
import { ColumnSettle } from '../work/standing';
import { RowEnd } from './RowEnd';
import { AppMasterRow } from '../master/AppMasterRow';
import { useFrontChatOpensSection, useSectionOpen, useSectionOrder, useSectionShown } from './columnSections';
import { FrecencyEngine } from './FrecencyEngine';
import { NestEngine } from './NestRows';
import { ObserverEngine } from './ObserverEngine';
import { SupervisorEngine } from './SupervisorEngine';
import { RunWatchEngine } from '../runwatch/RunWatchEngine';
import { SettledSection, UserSections } from './PinnedSection';
import { useOpenOnlyMigration } from './openOnlyMigration';
import { useAutoUnpark } from './park';
import { usePutAwayArchiveMigration } from '../store/putAway';
import { usePrefs } from '../theme/prefs';
import { UpdateCentreEngine } from '../shell/UpdateCentre';
import { StatusUpdateSlot } from '../shell/StatusUpdateSlot';

function NavItem({ icon, label, keys, current, onClick, testId, roving, strong = false, hideKey = false, trailing }: { icon: ReactNode; label: string; keys?: string | undefined; current: boolean; onClick: () => void; testId?: string; roving?: boolean; /** The row that does the daily thing (New chat) reads in the full ink; the others in the quiet one. */ strong?: boolean; /** The key still opens the row's hint when it is pressed; it is just not drawn. */ hideKey?: boolean; /** ticket 1734: a button kept at the row's right edge, always shown. */ trailing?: ReactNode }) {
  // ticket 1164 (K2): the nav row is the kit `Row` (nav, 32). The key hint sits at the right edge.
  const shownKeys = hideKey ? undefined : keys;
  return (
    <Row variant="nav" size="md" title={label} leading={icon} selected={false}
      {...(trailing ? { trailing, trailingOnHover: false } : {})}
      onClick={() => { onClick(); if (keys) hintShortcut(keys, label); }}
      controlProps={{ ...(testId ? { 'data-testid': testId } : {}), ...(roving ? { 'data-roving': 'nav' } : {}), 'aria-current': current ? 'true' : undefined, className: cn(strong ? '[&_[data-row-title]]:text-sidebar-foreground' : '[&_[data-row-title]]:text-sidebar-muted-foreground', current && '[&_[data-row-title]]:text-sidebar-foreground') }}
      // ticket 1757: the key is the value of R1, the same column as every time and count.
      {...(shownKeys ? { meta: <RowEnd r1={<span data-nav-key className="font-mono type-caption text-sidebar-header-foreground">{formatShortcut(shownKeys)}</span>} /> } : {})} />
  );
}


/**
 * ticket 295 sidebar (design: Confluence: How it works > Sidebar navigation). Top to bottom: New chat, Inbox (ticket 1163) and Projects (ticket 456), NEEDS YOU
 * (only when a chat in any project waits; pinned at the top of the scroll area), THIS PROJECT (the one in front: pinned and recent chats, New chat), CHATS (no project, a fold;
 * ticket 564: above the projects), OPEN PROJECTS (one closed line each, a fold), then Archived, Settings and Shortcuts.
 * A project's own window (ticket 76) swaps New chat / Projects for a switcher (the project's name opens the project browser) and
 * has no Other projects: one project, one window. Rows never move under the pointer (stableOrder.ts).
 */
import { usePhonePaired } from '../shell/usePhonePaired';
import { RunningFooterLine } from '../runwatch/RunningOnMac';
import { FooterUpdateSlot } from '../shell/FooterUpdateSlot';
import { LimitDot, useBuildLabel, useLowestAccount } from '../usage/lowLimit';
export function Sidebar() {
  useProjectCardsSync(); // ticket 706: the hover text of a project line
  const focused = useIdx(focusedProjectId);
  const work = useWorkColumn();
  const calm = useCalmScreen(); // ticket 1877: titles-first rows (styles.css)
  const inFront = useIdx(thisProjectId);
  // ticket 564: a chat with no project (or New chat) has no project in front, but it must not rearrange the projects: the one that was in
  // front stays "This project" (open, same fold state for everyone else) until another project takes its place or it leaves the window.
  const [last, setLast] = useState<string | null>(inFront);
  if (inFront && inFront !== last) setLast(inFront);
  const stillHere = useIdx((s) => last !== null && s.windowProjectIds.includes(last) && isListedProject(s.projects[last]));
  const current = inFront ?? (stillHere ? last : null);
  const onProjects = useIdx((s) => s.view === 'projects');
  // ticket 1563: one column, two sections. The chat in front opens its folded section once (never stored); a window of one project has no sections.
  useFrontChatOpensSection();
  const onActivity = useIdx((s) => s.view === 'activity');
  const onDevices = useIdx((s) => s.view === 'settings' && s.settingsSection === 'phone');
  // ticket 1577: Settings opens in the content area beside this sidebar, so its foot icon shows as the active one (while the phone icon stands beside it, that one has the Phone page).
  const phonePaired = usePhonePaired();
  const onSettings = useIdx((s) => s.view === 'settings' && (s.settingsSection !== 'phone' || phonePaired !== false));
  const build = useBuildLabel();
  const onNewChat = useIdx((s) => s.activeProjectId === null && s.view === 'chat');
  // ticket 817: no count on Projects: it read as the number of projects below (Open / Other projects counts its own list); the Projects page counts all.
  // ticket 879: every element earns its place. An empty No project fold is not drawn; the first chat with no project brings it back, in its
  // own place. (Other projects stays: its menu and its Running in closed projects list work with no other project open.)
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  const ref = useRef<HTMLElement>(null);
  const hold = useSidebarHold(ref);
  useRovingSidebar(ref); // ticket 1183: one Tab stop, arrow keys inside
  useChatWarm(ref); // ticket 1905: the chat under the pointer is read before the click
  const scroller = useRef<HTMLDivElement>(null);
  const scrollFade = useEdgeFadeY(scroller);
  useOpenOnlyMigration(!focused);
  // ticket 617: a parked chat that waits on you or starts working is back in its list for good.
  useAutoUnpark();
  // ticket 737: parked chats and come-back reminders are copied into Put away once (the old flags are kept).
  usePutAwayArchiveMigration();
  // Every project's chats (status dots, counts, expansion): one cross-project list, shared with Home.
  useEffect(() => { if (store.getState().recentLoad.status === 'idle') void loadAllSessions(client, store); }, [client, store]);
  return (
    <SidebarHold.Provider value={hold}>
      <IdleRunsFeeder />
      <nav ref={ref} aria-label="Sidebar" data-sidebar-edge data-new-chat={onNewChat || undefined} data-projects={onProjects || undefined} data-window-role={focused ? 'project' : 'main'} data-calm={calm || undefined}
        className={cn('@container surface-grain flex h-full w-full flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground ')}>
        {focused ? <ProjectSwitcher projectId={focused} /> : (
          <div className="flex flex-col pr-2 pl-3 pt-2">
            {/* ticket 1388: New chat is always the start screen the app opens on (no project, with Recent), the same as ⌘N and the rail button; a project's own
                row starts a chat in it. */}
            {/* Design v5: three rows, one look. New chat reads in the full ink and carries its key; the project in front is where it starts (ticket 886, 1162). */}
            <NavItem roving strong testId="sidebar-new-chat" icon={<SquarePen aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label="New chat" keys={keysFor('chat.new')} current={onNewChat}
              onClick={() => { void actions.newChat(); const k = keysFor('chat.new'); if (k) hintShortcut(k, 'New chat'); }} />
            <NavItem roving testId="nav-search" icon={<Search aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label="Search" keys={keysFor('palette')} current={false}
              onClick={() => store.setState({ paletteOpen: true })} />
            {/* ticket 1563: the top is New chat and Search; the Projects page link is in the Projects section's header (⌘0 and ⌘K still open the page). Inbox and Activity are icons in the foot. */}
            <AppMasterRow />
          </div>
        )}
        {/* ticket 617: each optional part can be hidden (Settings ▸ General ▸ Sidebar, or right-click its header); the engine always runs. */}
        <TurnReminders />
        {focused || !work ? null : <ColumnSettle column={ref} lists={scroller} />}
        <ObserverEngine />
        <SupervisorEngine />
        <RunWatchEngine />
        <FrecencyEngine />
        <NestEngine />
        {/* ticket 1748: Next up is one fixed line above the scrolling lists (it never scrolls away and never changes height). */}
        {/* ticket 1903: the work column's Needs you replaces that line (Labs ▸ Work column). */}
        {focused ? null : work ? <WorkNeeds /> : <NextUpLine />}
        {focused ? null : <CutOffLine />}
        {/* ticket 82: rows scrolled under New chat / Projects fade out instead of showing half a row under a hard edge. */}
        <div ref={scroller} onScroll={scrollFade.onScroll} data-fade={scrollFade.fade === 'none' ? undefined : scrollFade.fade}
          // ticket 1757: one 24 px step per level at every width (the narrow-window 20 px override is gone; titles get their room back on the right instead); 12 px of air after the last list.
          className="scroll-overlay edge-fade-y min-h-0 flex-1 pt-0 pb-sidebar-gap-group pr-2 pl-3">
          {/* ticket 1728: a pinned chat stays in its project, first in its list; there is no separate Pinned group. */}
          {/* ticket 1903: finished results to look at, then what runs now; they scroll with the lists. */}
          {focused || !work ? null : <WorkGroups />}
          <div data-settle="lists">
            <UserSections />
            {focused ? (
              <>
                {/* A project's own window: the same sections as the main window, scoped to this one project: its chats, then Recents (chats with no project), then All chats. */}
                {current ? <ThisProject projectId={current} header={false} /> : null}
                <ChatsList labelled />
                <SettledSection />
                <EmptyChatsOffer />
              </>
            ) : (
              <ColumnSections />
            )}
          </div>
        </div>
        {/* ticket 1165: the Archived entry is gone (Projects ▸ Archived replaces it); this keeps the per-project archive counts the project menu reads. */}
        <ArchiveCounts />
        {/* ticket 1113: the update centre. The progress line sits above the footer; the round button is in the footer row, only when something is ready. */}
        <UpdateCentreEngine />
        <StatusUpdateSlot />
        {/* ticket 1792: one quiet line while background programs your chats started are running; nothing at zero. */}
        <RunningFooterLine />
        {/* A shortcut tip shows here, in the flow, never floating over the composer or the chat (ui/Toast `useHintSlot`). */}
        <div ref={useHintSlotStore.getState().set} data-hint-slot className="shrink-0 pr-2 pl-3 empty:hidden" />
        {/* The foot is one row of icons: Activity (its near-limit dot) and Settings, the phone until one is paired; at the right the update button when one is ready.
            Memory opens from Settings ▸ Tools and memory and the command search, Scheduled from the Activity page and the command search. */}
        <footer data-testid="sidebar-footer" data-sidebar-footer className="flex h-11 min-w-0 shrink-0 items-center gap-0.5 pr-2 pl-3">
          {/* ticket 1899: with the work column on, Needs you, To review and Working stand above; the Home page says the same and stays on its key and in the command search. */}
          {work && !focused ? null : <InboxIcon />}
          <ActivityIcon current={onActivity} />
          <Tooltip label={build ? SIDEBAR_FOOTER.settingsWithBuild(build) : SIDEBAR_FOOTER.settings} keys={keysFor('settings.open')}>
            <IconButton label={SIDEBAR_FOOTER.settings} size="md" variant="quiet" className="shrink min-w-6" data-testid="settings-button" aria-pressed={onSettings} onClick={() => actions.openSettings()}>
              <Settings />
            </IconButton>
          </Tooltip>
          {phonePaired === false ? <PhoneIcon current={onDevices} /> : null}
          <span className="ml-auto flex shrink-0 items-center"><FooterUpdateSlot /></span>
        </footer>
      </nav>
    </SidebarHold.Provider>
  );
}

/**
 * ticket 1563: the main window's one column under Needs you: the Chats and Projects sections in the order the person set (default Chats, Projects). Chats fills the column and
 * pages in more rows while Projects is folded or hidden; with Projects open beside it, it lists the newest few (Settings ▸ Chats shown under Chats).
 */
function ColumnSections() {
  const order = useSectionOrder();
  const chatsShown = useSectionShown('chats');
  const projectsShown = useSectionShown('projects');
  const projectsOpen = useSectionOpen('projects').open;
  const fill = !projectsShown || !projectsOpen;
  return (
    <>
      {order.map((id) => (id === 'chats'
        ? (chatsShown ? <ChatsList key={id} section fill={fill} /> : null)
        : (projectsShown ? <OtherProjects key={id} currentId={null} labelled /> : null)))}
      {/* ticket 1496 (H3): an offer only; it archives nothing until clicked. */}
      <EmptyChatsOffer />
    </>
  );
}

/** ticket 174: archived chats per project, kept fresh for the project menu's "Archived chats (N)". Renders nothing. */
function ArchiveCounts(): null {
  const store = useIdxStore();
  const entries = useArchive().data?.entries;
  useEffect(() => {
    if (!entries) return;
    const byProject: Record<string, number> = {};
    for (const e of entries) if (e.kind === 'session') byProject[e.projectId] = (byProject[e.projectId] ?? 0) + 1;
    store.setState({ archiveByProject: byProject });
  }, [entries, store]);
  return null;
}

/** ticket 76 a project's own window: the project's name ▾ (opens the project browser) and its New chat. */
function ProjectSwitcher({ projectId }: { projectId: string }) {
  const actions = useActions();
  const store = useIdxStore();
  const project = useIdx((s) => s.projects[projectId]);
  const name = projectLabel(project);
  return (
    <div className="flex flex-col px-2 pt-2" data-project-switcher={projectId}>
      <Row variant="nav" size="md" title={name} leading={<PlaceIcon project={project} className="size-icon" />} meta={<ChevronDown aria-hidden className="size-icon-sm" />}
        onClick={() => actions.openBrowser({ kind: 'projects' })} controlProps={{ 'aria-haspopup': 'dialog', 'aria-label': `Project: ${name}. Switch project` }} />
      <NavItem icon={<MessageSquarePlus aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label={SIDEBAR_NAV.copy.newChatIn(placeNoun(project))} current={false}
        onClick={() => void actions.newChatInProject(projectId)} />
      <NavItem roving testId="nav-search" icon={<Search aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label="Search" keys={keysFor('palette')} current={false}
        onClick={() => store.setState({ paletteOpen: true })} />
    </div>
  );
}

const footIcon = 'relative shrink min-w-6';

/** The Inbox: what waits on you. A foot icon with the one Needs you count as a small badge (red with the alert mark when every item is a failure). */
function InboxIcon() {
  const actions = useActions();
  const items = useNeedsYouList();
  const on = useIdx((s) => s.view === 'home');
  const failed = items.filter((i) => i.waiting.cause === 'error').length;
  const badge = attentionBadge(items.length, failed);
  const name = shortcutInfo('inbox.go').label;
  const label = badge.count > 0 ? `${name}, ${badge.title}` : name;
  return (
    <Tooltip label={label} keys={keysFor('inbox.go')}>
      <IconButton label={label} size="md" variant="quiet" className={footIcon} data-testid="nav-inbox" aria-pressed={on} onClick={() => actions.openHome()}>
        <Bell />
        {badge.count > 0 ? <span aria-hidden data-nav-count={badge.count} data-tone={badge.allFailed ? 'danger' : 'attn'} className={cn('pointer-events-none absolute right-0 top-0 min-w-4 rounded-full bg-sidebar px-0.5 text-center text-2xs tabular-nums', badge.allFailed ? 'text-danger' : 'text-attn-text')}>{badge.allFailed ? <CircleAlert aria-hidden data-glyph="error" className="inline size-3 align-[-2px] text-danger" /> : null}{badge.count}</span> : null}
      </IconButton>
    </Tooltip>
  );
}

/** The way to pair a first iPhone. Once one is paired it lives in Settings ▸ Phone like every other setting. */
function PhoneIcon({ current }: { current: boolean }) {
  const actions = useActions();
  return (
    <Tooltip label={PHONE_ENTRY.label}>
      <IconButton label={PHONE_ENTRY.label} size="md" variant="quiet" className={footIcon} data-testid="phone-entry-button" aria-pressed={current} onClick={() => actions.openSettings('phone')}>
        <Smartphone />
      </IconButton>
    </Tooltip>
  );
}

/** Activity (limits, cost, time, scheduled work). The amber dot warns of an account near its limit; its words are in the tooltip. */
function ActivityIcon({ current }: { current: boolean }) {
  const actions = useActions();
  const low = useLowestAccount();
  const name = shortcutInfo('activity.go').label;
  const label = low ? `${name}, ${SIDEBAR_FOOTER.lowest(low.label, low.window, low.left)}` : name;
  return (
    <Tooltip label={label} keys={keysFor('activity.go')}>
      <IconButton label={label} size="md" variant="quiet" className={footIcon} data-testid="nav-activity" aria-pressed={current} onClick={() => actions.openActivity()}>
        <Gauge />
        {low ? <LimitDot /> : null}
      </IconButton>
    </Tooltip>
  );
}
