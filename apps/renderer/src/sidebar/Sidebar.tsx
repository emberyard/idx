import { useEdgeFadeY } from '../lib/useEdgeFade';
import { useProjectCardsSync } from '../projects/cards';
import { hintShortcut } from '../keys/hints';
import { APP_MEMORY, keysFor, PHONE_ENTRY, SIDEBAR_FOOTER, SIDEBAR_LAYOUT, SIDEBAR_NAV, shortcutInfo } from '#config';

import { Bell, BookOpen, ChevronDown, Gauge, CircleAlert, LayoutList, Plus, Search, Settings, Smartphone, SquarePen } from 'lucide-react';
import { PhonePairSheet } from '../settings/PhonePairSheet';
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
import { useRovingSidebar } from './roving';
import { ThisProject } from './ThisProject';
import { TurnFilter, TurnReminders } from './TurnFilter';
import { TurnList } from './TurnList';
import { FrecencyEngine } from './FrecencyEngine';
import { NestEngine } from './NestRows';
import { ObserverEngine } from './ObserverEngine';
import { SupervisorEngine } from './SupervisorEngine';
import { PinnedSection, SettledSection, UserSections } from './PinnedSection';
import { useTurnFilter } from './turnFilterStore';
import { useOpenOnlyMigration } from './openOnlyMigration';
import { useAutoUnpark } from './park';
import { useSimpler } from '../store/labs';
import { usePutAwayArchiveMigration } from '../store/putAway';
import { useItemShown } from './layout';
import { usePrefs } from '../theme/prefs';
import { UpdateCentreEngine } from '../shell/UpdateCentre';
import { StatusUpdateSlot } from '../shell/StatusUpdateSlot';

function NavItem({ icon, label, keys, current, onClick, count, title, testId, roving, failedDot, countTone = 'attn', strong = false, hideKey = false, aside }: { icon: ReactNode; label: string; keys?: string | undefined; current: boolean; onClick: () => void; count?: number | undefined; title?: string | undefined; testId?: string; roving?: boolean; failedDot?: boolean; countTone?: 'attn' | 'danger'; /** The row that does the daily thing (New chat) reads in the full ink; the others in the quiet one. */ strong?: boolean; /** The key still opens the row's hint when it is pressed; it is just not drawn. */ hideKey?: boolean; /** A quiet mark at the row's end when there is no count (Activity's near-limit dot). */ aside?: ReactNode }) {
  // ticket 1164 (K2): the nav row is the kit `Row` (nav, 32). The count and the key hint share the right edge; the hint takes the count's place on hover (no shift).
  const shownKeys = hideKey ? undefined : keys;
  const hasMeta = count !== undefined || !!shownKeys || !!aside;
  return (
    <Row variant="nav" size="md" title={label} leading={icon} selected={false}
      onClick={() => { onClick(); if (keys) hintShortcut(keys, label); }}
      controlProps={{ ...(testId ? { 'data-testid': testId } : {}), ...(roving ? { 'data-roving': 'nav' } : {}), 'aria-current': current ? 'true' : undefined, className: cn(strong ? '[&_[data-row-title]]:text-sidebar-foreground' : '[&_[data-row-title]]:text-sidebar-muted-foreground', current && '[&_[data-row-title]]:text-sidebar-foreground') }}
      {...(hasMeta ? { meta: (
        <span className="grid text-right text-xs tabular-nums">
          {count === undefined && !shownKeys && aside ? <span className="col-start-1 row-start-1 flex justify-end">{aside}</span> : null}
          {count === undefined && shownKeys ? <span data-nav-key className="col-start-1 row-start-1 font-mono type-caption text-sidebar-header-foreground">{formatShortcut(shownKeys)}</span> : null}
          {count !== undefined ? <span data-reveal-rest="" className="col-start-1 row-start-1 flex justify-end gap-1.5 transition-quick">{countTone === 'danger' ? <CircleAlert aria-hidden data-glyph="error" className="my-auto size-icon-sm shrink-0 text-danger" /> : failedDot ? <span aria-hidden data-failed-dot className="my-auto size-1.5 shrink-0 rounded-full bg-error" /> : null}<Tooltip bare label={title ?? ''}><span data-nav-count={count} data-tone={countTone} aria-description={title} className={`font-normal ${countTone === 'danger' ? 'text-danger' : 'text-attn-text'}`}>{count}</span></Tooltip></span> : null}
          {count !== undefined && shownKeys ? <span data-reveal="" className="col-start-1 row-start-1 transition-quick"><span className="text-muted-foreground">{formatShortcut(shownKeys)}</span></span> : null}
        </span>
      ) } : {})} />
  );
}


/**
 * ticket 295 sidebar (design: Confluence: How it works > Sidebar navigation). Top to bottom: New chat, Inbox (ticket 1163) and Projects (ticket 456), NEEDS YOU
 * (only when a chat in any project waits; pinned at the top of the scroll area), THIS PROJECT (the one in front: pinned and recent chats, New chat), CHATS (no project, a fold;
 * ticket 564: above the projects), OPEN PROJECTS (one closed line each, a fold), then Archived, Settings and Shortcuts.
 * A project's own window (ticket 76) swaps New chat / Projects for a switcher (the project's name opens the project browser) and
 * has no Other projects: one project, one window. Rows never move under the pointer (stableOrder.ts).
 */
import { FooterUpdateSlot } from '../shell/FooterUpdateSlot';
import { LimitDot, useBuildLabel, useLowestAccount } from '../usage/lowLimit';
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
  const onMemory = useIdx((s) => s.view === 'memory');
  const [phoneSheet, setPhoneSheet] = useState(false);
  const build = useBuildLabel();
  const onNewChat = useIdx((s) => s.activeProjectId === null && s.view === 'chat');
  // ticket 737 (Simpler layout): no Your turn filter; its stored switch is kept. (ticket 1163: the Watch list is gone; a stored 'watch' switch is ignored.)
  const simpler = useSimpler();
  const showFilter = useItemShown('turnFilter') && !simpler;
  const turnFiltered = useTurnFilter((t) => t.filter !== 'all') && showFilter;
  // ticket 817: no count on Projects: it read as the number of projects below (Open / Other projects counts its own list); the Projects page counts all.
  // ticket 879: every element earns its place. An empty No project fold is not drawn; the first chat with no project brings it back, in its
  // own place. (Other projects stays: its menu and its Running in closed projects list work with no other project open.)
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
          <div className="flex flex-col pr-2 pl-3 pt-2">
            {/* ticket 1388: New chat is always the start screen the app opens on (no project, with Recent), the same as ⌘N and the rail button; a project's own
                row starts a chat in it. */}
            {/* Design v5: three rows, one look. New chat reads in the full ink and carries its key; the project in front is where it starts (ticket 886, 1162). */}
            <NavItem roving strong testId="sidebar-new-chat" icon={<Plus aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label="New chat" keys={keysFor('chat.new')} current={onNewChat}
              onClick={() => { void actions.newChat(); const k = keysFor('chat.new'); if (k) hintShortcut(k, 'New chat'); }} />
            <InboxRow />
            <NavItem roving testId="nav-search" icon={<Search aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label="Search" keys={keysFor('palette')} current={false}
              onClick={() => store.setState({ paletteOpen: true })} />
            {/* Owner pick (26 Nov, redesign 2): every page the app opens on has a worded row: Inbox (with the one Needs you count), Projects and Activity.
                Their keys stay (⌘⇧I, ⌘0, ⌘⇧Y) and are not drawn on Projects and Activity, so only New chat and Search carry one. */}
            <NavItem roving testId="nav-projects" icon={<LayoutList aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label={shortcutInfo('projects.go').label}
              keys={keysFor('projects.go')} hideKey current={onProjects} onClick={() => actions.openProjects()} />
            <ActivityRow current={onActivity} />
          </div>
        )}
        {/* ticket 617: each optional part can be hidden (Settings ▸ General ▸ Sidebar, or right-click its header); the engine always runs. */}
        {showFilter ? <TurnFilter /> : <TurnReminders />}
        <ObserverEngine />
        <SupervisorEngine />
        <FrecencyEngine />
        <NestEngine />
        {/* ticket 82: rows scrolled under New chat / Projects fade out instead of showing half a row under a hard edge. */}
        <div ref={scroller} onScroll={scrollFade.onScroll} data-fade={scrollFade.fade === 'none' ? undefined : scrollFade.fade}
          // ticket 1164 (K2): under 16rem (the narrow window's sidebar) a chat nested under a project moves 16 px right instead of 24, so a title keeps its room.
          className="scroll-overlay edge-fade-y min-h-0 flex-1 pt-0 pb-2 pr-2 pl-3 [--spacing-tree-indent:--spacing(5)]">
          {/* ticket 1264: pinned chats from every project, above the project groups (a pinned chat is listed here only). */}
          {turnFiltered ? null : <PinnedSection />}
          {turnFiltered ? null : <UserSections />}
          {turnFiltered ? <TurnList /> : null}
          <div hidden={turnFiltered}>
            {focused ? (
              <>
                {/* A project's own window: the same sections as the main window, scoped to this one project: its chats, then Recents (chats with no project), then All chats. */}
                {current ? <ThisProject projectId={current} header={false} /> : null}
                <ChatsList labelled />
                <SettledSection />
                <EmptyChatsOffer />
              </>
            ) : (
              <>
                {/* Design v5: Projects (every open project is one row: its chevron and name; the one with the chat on screen is open), then Recents (chats with no project), then the one muted "All chats · N" row. */}
                <OtherProjects currentId={null} labelled />
                <ChatsList labelled />
                {/* ticket 1496 (H3): an offer only; it archives nothing until clicked. */}
                <EmptyChatsOffer />
              </>
            )}
          </div>
        </div>
        {/* ticket 1165: the Archived entry is gone (Projects ▸ Archived replaces it); this keeps the per-project archive counts the project menu reads. */}
        <ArchiveCounts />
        {/* ticket 1113: the update centre. The progress line sits above the footer; the round button is in the footer row, only when something is ready. */}
        <UpdateCentreEngine />
        <StatusUpdateSlot />
        {/* A shortcut tip shows here, in the flow, never floating over the composer or the chat (ui/Toast `useHintSlot`). */}
        <div ref={useHintSlotStore.getState().set} data-hint-slot className="shrink-0 pr-2 pl-3 empty:hidden" />
        {/* The footer holds only what has no worded place above: Memory, Settings and the phone, and at the right the update button when one is ready.
            Activity is a row at the top (its near-limit dot moved with it); Scheduled opens from the Activity page and ⌘K. */}
        <footer data-testid="sidebar-footer" className="flex h-11 min-w-0 shrink-0 items-center gap-0.5 pr-2 pl-3.5">
          <Tooltip label={APP_MEMORY.copy.pageTitle}>
            <IconButton label={APP_MEMORY.copy.pageTitle} size="md" variant="quiet" data-testid="memory-button" aria-pressed={onMemory} onClick={() => actions.openMemory()}>
              <BookOpen />
            </IconButton>
          </Tooltip>
          <Tooltip label={build ? SIDEBAR_FOOTER.settingsWithBuild(build) : SIDEBAR_FOOTER.settings} keys={keysFor('settings.open')}>
            <IconButton label={SIDEBAR_FOOTER.settings} size="md" variant="quiet" data-testid="settings-button" onClick={() => actions.openSettings()}>
              <Settings />
            </IconButton>
          </Tooltip>
          {/* ticket 1362: the one way in from the main app to use this app from the iPhone: a pairing sheet (QR, one line, the state). */}
          <Tooltip label={PHONE_ENTRY.label}>
            <IconButton label={PHONE_ENTRY.label} size="md" variant="quiet" data-testid="phone-entry-button" aria-pressed={phoneSheet} onClick={() => setPhoneSheet(true)}>
              <Smartphone />
            </IconButton>
          </Tooltip>
          <span className="ml-auto flex shrink-0 items-center"><FooterUpdateSlot /></span>
        </footer>
        <PhonePairSheet open={phoneSheet} onOpenChange={setPhoneSheet} />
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
  const store = useIdxStore();
  const project = useIdx((s) => s.projects[projectId]);
  const name = projectLabel(project);
  return (
    <div className="flex flex-col px-2 pt-2" data-project-switcher={projectId}>
      <Row variant="nav" size="md" title={name} leading={<PlaceIcon project={project} className="size-icon" />} meta={<ChevronDown aria-hidden className="size-icon-sm" />}
        onClick={() => actions.openBrowser({ kind: 'projects' })} controlProps={{ 'aria-haspopup': 'dialog', 'aria-label': `Project: ${name}. Switch project` }} />
      <NavItem icon={<SquarePen aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label={SIDEBAR_NAV.copy.newChatIn(placeNoun(project))} current={false}
        onClick={() => void actions.newChatInProject(projectId)} />
      <NavItem roving testId="nav-search" icon={<Search aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label="Search" keys={keysFor('palette')} current={false}
        onClick={() => store.setState({ paletteOpen: true })} />
    </div>
  );
}

/** Activity (limits, cost, time, scheduled work). The dot that warned of an account near its limit on the old footer icon sits at the row's end, named in words. */
function ActivityRow({ current }: { current: boolean }) {
  const actions = useActions();
  const low = useLowestAccount();
  const label = shortcutInfo('activity.go').label;
  return (
    <NavItem roving testId="nav-activity" icon={<Gauge aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label={label}
      keys={keysFor('activity.go')} hideKey current={current} onClick={() => actions.openActivity()}
      aside={low ? <LimitDot inline label={SIDEBAR_FOOTER.lowest(low.label, low.window, low.left)} /> : undefined} />
  );
}

/** The Inbox: what waits on you, a worded row with the one Needs you count (red with the alert mark when every item is a failure). */
function InboxRow() {
  const actions = useActions();
  const items = useNeedsYouList();
  const on = useIdx((s) => s.view === 'home');
  const badge = attentionBadge(items.length, items.filter((i) => i.waiting.cause === 'error').length);
  return (
    <NavItem roving testId="nav-inbox" icon={<Bell aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label={SIDEBAR_NAV.copy.inbox}
      keys={keysFor('inbox.go')} current={on} count={badge.count > 0 ? badge.count : undefined} countTone={badge.allFailed ? 'danger' : 'attn'}
      title={badge.title} onClick={() => actions.openHome()} />
  );
}
