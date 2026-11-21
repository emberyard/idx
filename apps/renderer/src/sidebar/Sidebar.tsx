import { useEdgeFadeY } from '../lib/useEdgeFade';
import { useProjectCardsSync } from '../projects/cards';
import { hintShortcut } from '../keys/hints';
import { keysFor, SIDEBAR_LAYOUT, SIDEBAR_NAV, shortcutInfo } from '#config';
import { attentionBadge } from '@idx/protocol/chat-facts';

import { ChevronDown, CircleAlert, Gauge, Inbox, LayoutList, Search, Settings, SquarePen } from 'lucide-react';
import type React from 'react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useArchive } from '../archive/useArchive';
import { cn } from '../lib/cn';
import { formatShortcut } from '../lib/format';
import { useNeedsYouList } from '../store/attention';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadAllSessions } from '../store/hydrate';
import { focusedProjectId, isListedProject, projectLabel, sidebarChats, thisProjectId } from '../store/selectors';
import { Button, IconButton, Kbd, Row, Tooltip } from '../ui';
import { useHintSlotStore } from '../ui/Toast';
import { PlaceIcon } from '../shell/PlaceIcon';
import { placeNoun } from '../shell/placeMenu';
import { ChatsList } from './ChatsList';

import { OtherProjects } from './OtherProjects';
import { SidebarHold, useSidebarHold } from './stableOrder';
import { useRovingSidebar } from './roving';
import { ThisProject } from './ThisProject';
import { TurnFilter, TurnReminders } from './TurnFilter';
import { TurnList } from './TurnList';
import { FrecencyEngine } from './FrecencyEngine';
import { ObserverEngine } from './ObserverEngine';
import { SupervisorEngine } from './SupervisorEngine';
import { NeedsYouRail } from './NeedsYouRail';
import { PinnedSection, SettledSection, UserSections } from './PinnedSection';
import { ViewAllChatsRow } from './ChatListTail';
import { useTurnFilter } from './turnFilterStore';
import { useOpenOnlyMigration } from './openOnlyMigration';
import { useAutoUnpark } from './park';
import { useSimpler } from '../store/labs';
import { usePutAwayArchiveMigration } from '../store/putAway';
import { sectionOrder, sidebarItem, useItemShown } from './layout';
import { SectionMenu } from './SectionMenu';
import { usePrefs } from '../theme/prefs';
import { FooterUpdateSlot } from '../shell/FooterUpdateSlot';
import { UpdateCentreEngine } from '../shell/UpdateCentre';
import { StatusUpdateSlot } from '../shell/StatusUpdateSlot';

function NavItem({ icon, label, keys, current, onClick, count, title, testId, roving, failedDot, countTone = 'attn' }: { icon: ReactNode; label: string; keys?: string | undefined; current: boolean; onClick: () => void; count?: number | undefined; title?: string | undefined; testId?: string; roving?: boolean; failedDot?: boolean; countTone?: 'attn' | 'danger' }) {
  // ticket 1164 (K2): the nav row is the kit `Row` (nav, 32). The count and the key hint share the right edge; the hint takes the count's place on hover (no shift).
  const hasMeta = count !== undefined || !!keys;
  return (
    <Row variant="nav" size="md" title={label} leading={icon} selected={current} accent
      onClick={() => { onClick(); if (keys) hintShortcut(keys, label); }}
      controlProps={{ ...(testId ? { 'data-testid': testId } : {}), ...(roving ? { 'data-roving': 'nav' } : {}) }}
      {...(hasMeta ? { meta: (
        <span className="grid text-right text-xs tabular-nums">
          {count !== undefined ? <span className="col-start-1 row-start-1 flex justify-end gap-1.5 transition-quick group-hover/row:opacity-0 group-focus-within/row:opacity-0">{countTone === 'danger' ? <CircleAlert aria-hidden data-glyph="error" className="my-auto size-icon-sm shrink-0 text-danger" /> : failedDot ? <span aria-hidden data-failed-dot className="my-auto size-1.5 shrink-0 rounded-full bg-error" /> : null}<span data-nav-count={count} data-tone={countTone} title={title} className={`font-normal ${countTone === 'danger' ? 'text-danger' : 'text-attn-text'}`}>{count}</span></span> : null}
          {keys ? <span className="col-start-1 row-start-1 opacity-0 transition-quick group-hover/row:opacity-100 group-focus-within/row:opacity-100"><span className="text-muted-foreground">{formatShortcut(keys)}</span></span> : null}
        </span>
      ) } : {})} />
  );
}

/**
 * ticket 1163: the Inbox row (where a window lands; it replaces the Home and Board rows). It carries the Needs you count from the one list
 * (`useNeedsYouCount`) and nothing at 0. Home and Board both open it: the page is the same one.
 */
function InboxNav({ current }: { current: boolean }) {
  const actions = useActions();
  const items = useNeedsYouList();
  const failed = items.filter((i) => i.waiting.cause === 'error').length;
  const badge = attentionBadge(items.length, failed);
  return <NavItem testId="nav-inbox" roving icon={<Inbox aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label={shortcutInfo('inbox.go').label} keys={keysFor('inbox.go')}
    current={current} count={badge.count > 0 ? badge.count : undefined} title={badge.count > 0 ? badge.title : undefined} failedDot={failed > 0 && !badge.allFailed} countTone={badge.allFailed ? 'danger' : 'attn'} onClick={() => actions.openHome()} />;
}

/**
 * ticket 295 sidebar (design: Confluence: How it works > Sidebar navigation). Top to bottom: New chat, Inbox (ticket 1163) and Projects (ticket 456), NEEDS YOU
 * (only when a chat in any project waits; pinned at the top of the scroll area), THIS PROJECT (the one in front: pinned and recent chats, New chat), CHATS (no project, a fold;
 * ticket 564: above the projects), OPEN PROJECTS (one closed line each, a fold), then Archived, Settings and Shortcuts.
 * A project's own window (ticket 76) swaps New chat / Projects for a switcher (the project's name opens the project browser) and
 * has no Other projects: one project, one window. Rows never move under the pointer (stableOrder.ts).
 */
import { UsageStrip } from '../usage/UsageStrip';
import { SidebarUsage } from '../usage/SidebarUsage';
export function Sidebar() {
  useProjectCardsSync(); // ticket 706: the hover text of a project line
  const focused = useIdx(focusedProjectId);
  const inFront = useIdx(thisProjectId);
  // ticket 564: a chat with no project (or New chat) has no project in front, but it must not rearrange the projects: the one that was in
  // front stays "This project" (open, same fold state for everyone else) until another project takes its place or it leaves the window.
  const [last, setLast] = useState<string | null>(inFront);
  if (inFront && inFront !== last) setLast(inFront);
  const stillHere = useIdx((s) => last !== null && s.windowProjectIds.includes(last) && isListedProject(s.projects[last]));
  const current = inFront ?? (stillHere ? last : null);
  const onProjects = useIdx((s) => s.view === 'projects');
  const onActivity = useIdx((s) => s.view === 'activity');
  const onInbox = useIdx((s) => s.view === 'home');
  const onNewChat = useIdx((s) => s.activeProjectId === null && s.view === 'chat');
  // ticket 737 (Simpler layout): no Your turn filter; its stored switch is kept. (ticket 1163: the Watch list is gone; a stored 'watch' switch is ignored.)
  const simpler = useSimpler();
  const showFilter = useItemShown('turnFilter') && !simpler;
  const turnFiltered = useTurnFilter((t) => t.filter !== 'all') && showFilter;
  const showChats = useItemShown('chats');
  const showOpen = useItemShown('openProjects');
  const order = usePrefs((p) => sectionOrder(p));
  // ticket 817: no count on Projects: it read as the number of projects below (Open / Other projects counts its own list); the Projects page counts all.
  // ticket 879: every element earns its place. An empty No project fold is not drawn; the first chat with no project brings it back, in its
  // own place. (Other projects stays: its menu and its Running in closed projects list work with no other project open.)
  const quickCount = useIdx((s) => sidebarChats(s).length);
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  const ref = useRef<HTMLElement>(null);
  const hold = useSidebarHold(ref);
  useRovingSidebar(ref); // ticket 1183: one Tab stop, arrow keys inside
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
      <nav ref={ref} aria-label="Sidebar" data-sidebar-edge {...pointerFocus} data-new-chat={onNewChat || undefined} data-projects={onProjects || undefined} data-window-role={focused ? 'project' : 'main'}
        className={cn('@container surface-grain flex h-full w-full flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground ')}>
        {focused ? <ProjectSwitcher projectId={focused} /> : (
          <div className="flex flex-col px-2 pt-2">
            {/* ticket 886: New chat starts where you are: in the project in front, and with no project only when none is in front
                (Home, Projects, a chat with no project). ⌘N stays the key for a chat with no project, so the key is shown only when the button does that
                (⌘T follows focus and is not always a chat: ticket 469). */}
            {/* ticket 1259: New chat is the one raised, full-width button of the sidebar, its key shown at the right; the rows under it are quiet navigation. */}
            <Button variant="secondary" size="md" data-testid="sidebar-new-chat" aria-current={onNewChat ? 'true' : undefined}
              className="mb-1 w-full justify-start gap-2"
              onClick={() => { void (inFront ? actions.newChatInProject(inFront) : actions.newChat()); const k = keysFor('chat.new'); if (!inFront && k) hintShortcut(k, 'New chat'); }}>
              <SquarePen aria-hidden />
              <span className="flex-1 text-left">New chat</span>
              {/* ticket 1259 (design v3): the key always shows; ⌘N follows the project in front like this button (ticket 1162), so ticket 886's hiding no longer applies. */}
              {keysFor('chat.new') ? <Kbd keys={keysFor('chat.new')!} size="sm" /> : null}
            </Button>
            <NavItem roving testId="nav-search" icon={<Search aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label="Search" keys={keysFor('palette')} current={false}
              onClick={() => store.setState({ paletteOpen: true })} />
            {/* ticket 1163: the Inbox (where the window lands, with the Needs you count) sits between New chat and Projects; it replaces Home and Board. */}
            <InboxNav current={onInbox} />
            <NavItem roving icon={<LayoutList aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label="Projects" keys={keysFor('projects.go')} current={onProjects} onClick={() => actions.openProjects()} />
            {/* ticket 1183 (RM-28): Activity is a row with a word, not a bare gauge icon in the footer. */}
            <NavItem roving testId="activity-button" icon={<Gauge aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label="Activity" keys={keysFor('activity.go')} current={onActivity} onClick={() => actions.openActivity()} />
          </div>
        )}
        {/* ticket 617: each optional part can be hidden (Settings ▸ General ▸ Sidebar, or right-click its header); the engine always runs. */}
        {showFilter ? <TurnFilter /> : <TurnReminders />}
        <ObserverEngine />
        <SupervisorEngine />
        <FrecencyEngine />
        {/* ticket 82: rows scrolled under New chat / Projects fade out instead of showing half a row under a hard edge. */}
        <div ref={scroller} onScroll={scrollFade.onScroll} data-fade={scrollFade.fade === 'none' ? undefined : scrollFade.fade}
          // ticket 1164 (K2): under 16rem (the narrow window's sidebar) a chat nested under a project moves 16 px right instead of 24, so a title keeps its room.
          className="scroll-overlay edge-fade-y min-h-0 flex-1 px-2 py-2 @max-3xs:[--spacing-tree-indent:--spacing(4)]">
          {/* ticket 1163: Needs you is pinned here, above This project: every chat that waits, from the one list the header count and the palette also read. */}
          <NeedsYouRail />
          {/* ticket 1264: pinned chats from every project, above the project groups (a pinned chat is listed here only). */}
          {turnFiltered ? null : <PinnedSection />}
          {turnFiltered ? null : <UserSections />}
          {turnFiltered ? <TurnList /> : null}
          <div hidden={turnFiltered}>
            {/* ticket 424: sections are told apart by a hairline and the same rhythm, never by colour. Owner issue 12: 8 px between sections (was 12); each section head already carries its own row of air. */}
            <div className="flex flex-col gap-2">
              {/* ticket 564: Chats (no project) sit above Open projects by default; ticket 617: the order is the person's (Move section up / down). */}
              {order.map((id) => (
                id === 'thisProject' ? (current ? <SectionMenu key={id} label={SIDEBAR_LAYOUT.copy.thisProjectLabel} moveId={id}><ThisProject projectId={current} header={!focused} /></SectionMenu> : null)
                : id === 'chats' ? (showChats && quickCount > 0 ? <SectionMenu key={id} label={sidebarItem('chats').label} hideId="chats" moveId={id}><ChatsList /></SectionMenu> : null)
                : focused || !showOpen ? null : <SectionMenu key={id} label={sidebarItem('openProjects').label} hideId="openProjects" moveId={id}><OtherProjects currentId={current} /></SectionMenu>
              ))}
            </div>
            {/* ticket 1264: the one door to every chat (search, filters, select many), at the end of the list. */}
            <SettledSection />
            <ViewAllChatsRow />
          </div>
        </div>
        {/* ticket 626: the usage strip (Settings ▸ General ▸ Usage strip: sidebar footer, top bar or off). */}
        <UsageStrip place="sidebar" />
        {/* ticket 1165: the Archived entry is gone (Projects ▸ Archived replaces it); this keeps the per-project archive counts the project menu reads. */}
        <ArchiveCounts />
        {/* ticket 1113: the update centre. The progress line sits above the footer; the round button is in the footer row, only when something is ready. */}
        <UpdateCentreEngine />
        <StatusUpdateSlot />
        {/* Until the footer icon row lands, the slot sits here (the old update pill's place); that row renders <FooterUpdateSlot /> itself and this line goes. */}
        <div className="flex shrink-0 justify-end px-2 empty:hidden"><FooterUpdateSlot /></div>
        {/* A shortcut tip shows here, in the flow, never floating over the composer or the chat (ui/Toast `useHintSlot`). */}
        <div ref={useHintSlotStore.getState().set} data-hint-slot className="shrink-0 px-2 empty:hidden" />
        {/* ticket 1176 (W3): one 44 px footer row: the account's usage left, the gear (and the time ledger) right. The strip under the main area is gone. */}
        <footer className="flex min-h-topbar min-w-0 shrink-0 items-center gap-1 border-t border-sidebar-border py-1 pr-2 pl-2">
          <SidebarUsage />
          {/* ticket 1165: Activity moved into the nav list above (ticket 1183). The pair is pushed right with ml-auto. */}
          <span className="ml-auto flex shrink-0 items-center gap-1">
          <Tooltip label="Settings" keys={keysFor('settings.open')}>
            <IconButton label="Settings" size="sm" variant="quiet" data-testid="settings-button" onClick={() => actions.openSettings()}>
              <Settings />
            </IconButton>
          </Tooltip>
          </span>
          {/* ticket 1159: the keyboard icon is gone from the footer: the shortcuts overlay opens with its key (keys.guide) and from the palette (Keyboard shortcuts). */}
        </footer>
      </nav>
    </SidebarHold.Provider>
  );
}

/**
 * ticket 617: mark the control a pointer pressed (`data-pointer`), so its focus ring stays off (styles.css); a key press or leaving it clears the mark,
 * so keyboard focus always shows the ring. One handler for the whole sidebar instead of one per control.
 */
const pointerFocus = {
  onPointerDownCapture: (e: React.PointerEvent<HTMLElement>) => { (e.target as HTMLElement).closest('button, [role="button"], a')?.setAttribute('data-pointer', ''); },
  onKeyDownCapture: (e: React.KeyboardEvent<HTMLElement>) => { if (e.key !== 'Shift' && e.key !== 'Meta' && e.key !== 'Alt' && e.key !== 'Control') (e.target as HTMLElement).removeAttribute?.('data-pointer'); },
  // ticket 925: a blur because the whole window lost focus (⌘Tab away) keeps the mark: coming back, Chromium restores focus to the clicked row and,
  // after a keyboard app switch, drew the ring as if the row were selected by keyboard.
  onBlurCapture: (e: React.FocusEvent<HTMLElement>) => { if (document.hasFocus()) (e.target as HTMLElement).removeAttribute?.('data-pointer'); },
};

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
  const project = useIdx((s) => s.projects[projectId]);
  const name = projectLabel(project);
  return (
    <div className="flex flex-col px-2 pt-2" data-project-switcher={projectId}>
      <Row variant="nav" size="md" title={name} leading={<PlaceIcon project={project} className="size-icon" />} meta={<ChevronDown aria-hidden className="size-icon-sm" />}
        onClick={() => actions.openBrowser({ kind: 'projects' })} controlProps={{ 'aria-haspopup': 'dialog', 'aria-label': `Project: ${name}. Switch project` }} />
      <NavItem icon={<SquarePen aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label={SIDEBAR_NAV.copy.newChatIn(placeNoun(project))} current={false}
        onClick={() => void actions.newChatInProject(projectId)} />
      <InboxNav current={false} />
      <NavItem testId="activity-button" icon={<Gauge aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label="Activity" keys={keysFor('activity.go')} current={false} onClick={() => actions.openActivity()} />
    </div>
  );
}
