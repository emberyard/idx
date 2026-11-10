import { useEdgeFadeY } from '../lib/useEdgeFade';
import { useProjectCardsSync } from '../projects/cards';
import { hintShortcut } from '../keys/hints';
import { GLOSSARY, keysFor, SIDEBAR_LAYOUT, SIDEBAR_NAV, shortcutInfo, TIME_LEDGER } from '#config';

import { Archive, ChevronDown, Clock, Inbox, LayoutList, Settings, SquarePen } from 'lucide-react';
import type React from 'react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useArchive } from '../archive/useArchive';
import { cn } from '../lib/cn';
import { formatShortcut } from '../lib/format';
import { useNeedsYouCount } from '../store/attention';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadAllSessions } from '../store/hydrate';
import { focusedProjectId, isListedProject, projectLabel, sidebarChats, thisProjectId } from '../store/selectors';
import { IconButton, Tooltip, Truncate } from '../ui';
import { PlaceIcon } from '../shell/PlaceIcon';
import { placeNoun } from '../shell/placeMenu';
import { ChatsList } from './ChatsList';

import { OtherProjects } from './OtherProjects';
import { SidebarHold, useSidebarHold } from './stableOrder';
import { ThisProject } from './ThisProject';
import { TurnFilter, TurnReminders } from './TurnFilter';
import { TurnList } from './TurnList';
import { FrecencyEngine } from './FrecencyEngine';
import { ObserverEngine } from './ObserverEngine';
import { SupervisorEngine } from './SupervisorEngine';
import { NeedsYouRail } from './NeedsYouRail';
import { useTurnFilter } from './turnFilterStore';
import { useOpenOnlyMigration } from './openOnlyMigration';
import { useAutoUnpark } from './park';
import { useSimpler } from '../store/labs';
import { usePutAwayMigration } from '../store/putAway';
import { sectionOrder, sidebarItem, useItemShown } from './layout';
import { SectionMenu } from './SectionMenu';
import { usePrefs } from '../theme/prefs';
import { UpdateFooter } from '../shell/UpdateFooter';

function NavItem({ icon, label, keys, current, onClick, count, testId }: { icon: ReactNode; label: string; keys?: string | undefined; current: boolean; onClick: () => void; count?: number | undefined; testId?: string }) {
  return (
    <button type="button" data-testid={testId} aria-current={current || undefined} onClick={() => { onClick(); if (keys) hintShortcut(keys, label); }}
      className={cn('group flex h-control w-full items-center gap-2 rounded-md pr-2 text-left text-sm font-medium text-sidebar-foreground transition-quick', ROW_PAD,
        current ? 'bg-sidebar-row-active shadow-none' : 'hover:bg-sidebar-row-hover')}>
      <span className={ICON_SLOT}>{icon}</span>
      <span className="flex-1">{label}</span>
      {/* ticket 1176 (SB7): the count and the key hint share the age column, right aligned; the key hint takes the count's place on hover (no shift). */}
      <span className="grid text-right text-xs tabular-nums">
        {count !== undefined ? <span className="col-start-1 row-start-1 transition-quick group-hover:opacity-0 group-focus-visible:opacity-0"><span data-nav-count={count} className="font-normal text-attn-text">{count}</span></span> : null}
        {keys ? <span className="col-start-1 row-start-1 opacity-0 transition-quick group-hover:opacity-100 group-focus-visible:opacity-100"><span className="text-sidebar-muted-foreground">{formatShortcut(keys)}</span></span> : null}
      </span>
    </button>
  );
}

/**
 * ticket 1163: the Inbox row (where a window lands; it replaces the Home and Board rows). It carries the Needs you count from the one list
 * (`useNeedsYouCount`) and nothing at 0. Home and Board both open it: the page is the same one.
 */
function InboxNav({ current }: { current: boolean }) {
  const actions = useActions();
  const n = useNeedsYouCount();
  return <NavItem testId="nav-inbox" icon={<Inbox aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label={shortcutInfo('inbox.go').label} keys={keysFor('inbox.go')}
    current={current} count={n > 0 ? n : undefined} onClick={() => actions.openHome()} />;
}

/**
 * ticket 295 sidebar (design: Confluence: How it works > Sidebar navigation). Top to bottom: New chat, Inbox (ticket 1163) and Projects (ticket 456), NEEDS YOU
 * (only when a chat in any project waits; pinned at the top of the scroll area), THIS PROJECT (the one in front: pinned and recent chats, New chat), CHATS (no project, a fold;
 * ticket 564: above the projects), OPEN PROJECTS (one closed line each, a fold), then Archived, Settings and Shortcuts.
 * A project's own window (ticket 76) swaps New chat / Projects for a switcher (the project's name opens the project browser) and
 * has no Other projects: one project, one window. Rows never move under the pointer (stableOrder.ts).
 */
import { UsageStrip } from '../usage/UsageStrip';
import { UsageBar } from '../usage/UsageBar';
import { ICON_SLOT, ROW_PAD } from './geometry';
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
  const onInbox = useIdx((s) => s.view === 'home' || s.view === 'cockpit'); // ticket 1163: the Board's route lands on the Inbox
  const onNewChat = useIdx((s) => s.activeProjectId === null && s.view === 'chat');
  // ticket 737 (Simpler layout): no Your turn filter; its stored switch is kept. (ticket 1163: the Watch list is gone; a stored 'watch' switch is ignored.)
  const simpler = useSimpler();
  const showFilter = useItemShown('turnFilter') && !simpler;
  const turnFiltered = useTurnFilter((t) => t.filter !== 'all') && showFilter;
  const showChats = useItemShown('chats');
  const showOpen = useItemShown('openProjects');
  const showArchive = useItemShown('archived');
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
  const scroller = useRef<HTMLDivElement>(null);
  const scrollFade = useEdgeFadeY(scroller);
  useOpenOnlyMigration(!focused);
  // ticket 617: a parked chat that waits on you or starts working is back in its list for good.
  useAutoUnpark();
  // ticket 737: parked chats and come-back reminders are copied into Put away once (the old flags are kept).
  usePutAwayMigration();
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
            <NavItem icon={<SquarePen aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label="New chat" keys={inFront ? undefined : keysFor('chat.new')} current={onNewChat}
              onClick={() => void (inFront ? actions.newChatInProject(inFront) : actions.newChat())} />
            {/* ticket 1163: the Inbox (where the window lands, with the Needs you count) sits between New chat and Projects; it replaces Home and Board. */}
            <InboxNav current={onInbox} />
            <NavItem icon={<LayoutList aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label="Projects" keys={keysFor('projects.go')} current={onProjects} onClick={() => actions.openProjects()} />
          </div>
        )}
        {/* ticket 617: each optional part can be hidden (Settings ▸ General ▸ Sidebar, or right-click its header); the engine always runs. */}
        {showFilter ? <TurnFilter /> : <TurnReminders />}
        <ObserverEngine />
        <SupervisorEngine />
        <FrecencyEngine />
        {/* ticket 82: rows scrolled under New chat / Projects fade out instead of showing half a row under a hard edge. */}
        <div ref={scroller} onScroll={scrollFade.onScroll} data-fade={scrollFade.fade === 'none' ? undefined : scrollFade.fade}
          className="edge-fade-y min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {/* ticket 1163: Needs you is pinned here, above This project: every chat that waits, from the one list the header count and the palette also read. */}
          <NeedsYouRail />
          {turnFiltered ? <TurnList /> : null}
          <div hidden={turnFiltered}>
            {/* ticket 424: sections are told apart by a hairline and the same rhythm, never by colour. */}
            <div className="flex flex-col gap-3">
              {/* ticket 564: Chats (no project) sit above Open projects by default; ticket 617: the order is the person's (Move section up / down). */}
              {order.map((id) => (
                id === 'thisProject' ? (current ? <SectionMenu key={id} label={SIDEBAR_LAYOUT.copy.thisProjectLabel} moveId={id}><ThisProject projectId={current} header={!focused} /></SectionMenu> : null)
                : id === 'chats' ? (showChats && quickCount > 0 ? <SectionMenu key={id} label={sidebarItem('chats').label} hideId="chats" moveId={id}><ChatsList /></SectionMenu> : null)
                : focused || !showOpen ? null : <SectionMenu key={id} label={sidebarItem('openProjects').label} hideId="openProjects" moveId={id}><OtherProjects currentId={current} /></SectionMenu>
              ))}
            </div>
          </div>
        </div>
        {/* ticket 626: the usage strip (Settings ▸ General ▸ Usage strip: sidebar footer, top bar or off). */}
        <UsageStrip place="sidebar" />
        {showArchive ? <ArchivedEntry /> : null}
        <UpdateFooter />
        {/* ticket 1176 (W3): one 44 px footer row: the account's usage left, the gear (and the time ledger) right. The strip under the main area is gone. */}
        <footer className="flex h-topbar min-w-0 shrink-0 items-center gap-1 px-2">
          <UsageBar place="sidebar" />
          <span aria-hidden className="flex-1" />
          <Tooltip label="Settings" keys={keysFor('settings.open')}>
            <IconButton label="Settings" size="sm" variant="ghost-muted" data-testid="settings-button" onClick={() => actions.openSettings()}>
              <Settings />
            </IconButton>
          </Tooltip>
          {/* ticket 732: "Where did my time go", next to Settings in the quiet footer. ticket 737 (Simpler layout): gone; Diagnostics and ⌘K open it. */}
          {simpler ? null : (
            <Tooltip label={TIME_LEDGER.copy.sidebarButton}>
              <IconButton label={TIME_LEDGER.copy.sidebarButton} size="sm" variant="ghost-muted" data-testid="time-button" onClick={() => actions.openSettings('time')}><Clock /></IconButton>
            </Tooltip>
          )}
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

/** ticket 174: archived things are hidden, never deleted: this entry (always there, with the count) is where they are. */
function ArchivedEntry() {
  const actions = useActions();
  const current = useIdx((s) => s.view === 'archive');
  const store = useIdxStore();
  const entries = useArchive().data?.entries;
  const count = entries?.length ?? 0;
  useEffect(() => {
    if (!entries) return;
    const byProject: Record<string, number> = {};
    for (const e of entries) if (e.kind === 'session') byProject[e.projectId] = (byProject[e.projectId] ?? 0) + 1;
    store.setState({ archiveByProject: byProject });
  }, [entries, store]);
  if (count === 0 && !current) return null;
  return (
    <div className="px-2 pb-1">
      <button type="button" data-archived-entry aria-current={current || undefined} onClick={() => actions.openArchive()}
        className={cn('flex h-control-sm w-full items-center gap-2 rounded-md pr-2 text-left text-xs text-sidebar-muted-foreground transition-quick hover:bg-sidebar-row-hover hover:text-sidebar-foreground', ROW_PAD,
          current && 'bg-sidebar-row-active text-sidebar-foreground')}>
        <span className={ICON_SLOT}><Archive aria-hidden className="size-icon-sm" /></span>
        <span className="flex-1">{GLOSSARY.archive} <span className="tabular-nums text-sidebar-muted-foreground">({count})</span></span>
      </button>
    </div>
  );
}

/** ticket 76 a project's own window: the project's name ▾ (opens the project browser) and its New chat. */
function ProjectSwitcher({ projectId }: { projectId: string }) {
  const actions = useActions();
  const project = useIdx((s) => s.projects[projectId]);
  const name = projectLabel(project);
  return (
    <div className="flex flex-col px-2 pt-2" data-project-switcher={projectId}>
      <button type="button" aria-haspopup="dialog" aria-label={`Project: ${name}. Switch project`} onClick={() => actions.openBrowser({ kind: 'projects' })}
        className={cn('flex h-control w-full items-center gap-2 rounded-md pr-2 text-left text-sm font-medium text-sidebar-foreground transition-quick hover:bg-sidebar-row-hover', ROW_PAD)}>
        <span className={ICON_SLOT}><PlaceIcon project={project} className="size-icon text-sidebar-muted-foreground" /></span>
        <Truncate text={name} className="min-w-0 flex-1" />
        <ChevronDown aria-hidden className="size-icon-sm shrink-0 text-sidebar-muted-foreground" />
      </button>
      <NavItem icon={<SquarePen aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label={SIDEBAR_NAV.copy.newChatIn(placeNoun(project))} current={false}
        onClick={() => void actions.newChatInProject(projectId)} />
      <InboxNav current={false} />
    </div>
  );
}
