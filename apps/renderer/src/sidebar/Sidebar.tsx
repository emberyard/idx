import { useEdgeFadeY } from '../lib/useEdgeFade';
import { useProjectCardsSync } from '../projects/cards';
import { openShortcutsGuide } from '../keys/guideStore';
import { hintShortcut } from '../keys/hints';
import { GLOSSARY, keysFor, NIGHTLY_MARKER, nightlyStatusLine, SHORTCUT_LEARNING, SIDEBAR_LAYOUT, SIDEBAR_NAV, TIME_LEDGER } from '#config';

import { Archive, ChevronDown, Clock, House, Keyboard, LayoutGrid, LayoutList, Settings, SquarePen } from 'lucide-react';
import { HOME_PAGE } from '@idx/protocol/config-home';
import { COCKPIT } from '@idx/protocol/config-cockpit';
import type React from 'react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useArchive } from '../archive/useArchive';
import { cn } from '../lib/cn';
import { nightlyFlavor } from '../lib/devMarker';
import { formatShortcut } from '../lib/format';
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
import { WindowsTip } from './WindowsTip';
import { TurnFilter, TurnReminders } from './TurnFilter';
import { TurnList } from './TurnList';
import { FrecencyEngine } from './FrecencyEngine';
import { ObserverEngine } from './ObserverEngine';
import { SupervisorEngine } from './SupervisorEngine';
import { WatchList } from './WatchList';
import { useTurnFilter } from './turnFilterStore';
import { useOpenOnlyMigration } from './openOnlyMigration';
import { useAutoUnpark } from './park';
import { useSimpler } from '../store/labs';
import { usePutAwayMigration } from '../store/putAway';
import { sectionOrder, sidebarItem, useItemShown } from './layout';
import { SectionMenu } from './SectionMenu';
import { usePrefs } from '../theme/prefs';
import { UpdateFooter } from '../shell/UpdateFooter';

function NavItem({ icon, label, keys, current, onClick, count }: { icon: ReactNode; label: string; keys?: string | undefined; current: boolean; onClick: () => void; count?: number }) {
  return (
    <button type="button" aria-current={current || undefined} onClick={() => { onClick(); if (keys) hintShortcut(keys, label); }}
      className={cn('group flex h-row-slim w-full items-center gap-2 rounded-md px-2.5 text-left text-sm font-medium text-sidebar-foreground transition-quick',
        current ? 'bg-sidebar-row-active shadow-none' : 'hover:bg-sidebar-row-hover')}>
      {icon}
      <span className="flex-1">{label}{count !== undefined ? <span className="ml-1.5 font-normal tabular-nums text-sidebar-subtle-foreground">{' '}{count}</span> : null}</span>
      <span className="hidden text-xs text-sidebar-muted-foreground group-hover:inline group-focus-visible:inline">{keys ? formatShortcut(keys) : null}</span>
    </button>
  );
}

/**
 * ticket 295 sidebar (design: Confluence: How it works > Sidebar navigation). Top to bottom: New chat, Home (ticket 727) and Projects (ticket 456), NEEDS YOU
 * (only when a chat in any project waits), THIS PROJECT (the one in front: pinned and recent chats, New chat), CHATS (no project, a fold;
 * ticket 564: above the projects), OPEN PROJECTS (one closed line each, a fold), then Archived, Settings and Shortcuts.
 * A project's own window (ticket 76) swaps New chat / Projects for a switcher (the project's name opens the project browser) and
 * has no Other projects: one project, one window. Rows never move under the pointer (stableOrder.ts).
 */
import { UsageStrip } from '../usage/UsageStrip';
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
  const onHome = useIdx((s) => s.view === 'home'); // ticket 727
  const onBoard = useIdx((s) => s.view === 'cockpit');
  const onNewChat = useIdx((s) => s.activeProjectId === null && s.view === 'chat');
  // ticket 737 (Simpler layout): no Your turn filter and no Watch list (Stuck and Failing are Needs you reasons); their stored switches are kept.
  const simpler = useSimpler();
  const showFilter = useItemShown('turnFilter') && !simpler;
  const turnFiltered = useTurnFilter((t) => t.filter !== 'all') && showFilter;
  const showWatch = useItemShown('watch') && !simpler;
  const showChats = useItemShown('chats');
  const showOpen = useItemShown('openProjects');
  const showArchive = useItemShown('archived');
  const order = usePrefs((p) => sectionOrder(p));
  // ticket 817: no count on Projects: it read as the number of projects below (Open / Other projects counts its own list); the Projects page counts all.
  // ticket 879: every element earns its place. An empty No project fold is not drawn; the first chat with no project brings it back, in its
  // own place. (Other projects stays: its menu and its Running in closed projects list work with no other project open.)
  const quickCount = useIdx((s) => sidebarChats(s).length);
  // ticket 925: the windows tip waits until there are two projects to spread over windows; on a first run it was the one card in an empty sidebar.
  const manyProjects = useIdx((s) => Object.values(s.projects).filter(isListedProject).length >= 2);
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
      <nav ref={ref} aria-label="Sidebar" {...pointerFocus} data-new-chat={onNewChat || undefined} data-projects={onProjects || undefined} data-window-role={focused ? 'project' : 'main'}
        className={cn('@container surface-grain flex h-full w-full flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground')}>
        {focused ? <ProjectSwitcher projectId={focused} /> : (
          <div className="flex flex-col gap-0.5 px-2 pt-2">
            {/* ticket 886: New chat starts where you are: in the project in front, and with no project only when none is in front
                (Home, Projects, a chat with no project). ⌘N stays the key for a chat with no project, so the key is shown only when the button does that
                (⌘T follows focus and is not always a chat: ticket 469). */}
            <NavItem icon={<SquarePen aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label="New chat" keys={inFront ? undefined : keysFor('chat.new')} current={onNewChat}
              onClick={() => void (inFront ? actions.newChatInProject(inFront) : actions.newChat())} />
            {/* ticket 727: Home (where the window lands) sits between New chat and Projects. */}
            <NavItem icon={<House aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label={HOME_PAGE.copy.navLabel} current={onHome} onClick={() => actions.openHome()} />
            <NavItem icon={<LayoutGrid aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label={COCKPIT.nav} current={onBoard} onClick={() => actions.openCockpit()} />
            <NavItem icon={<LayoutList aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label="Projects" keys={keysFor('projects.go')} current={onProjects} onClick={() => actions.openProjects()} />
          </div>
        )}
        {/* ticket 617: each optional part can be hidden (Settings ▸ General ▸ Sidebar, or right-click its header); the engine always runs. */}
        {showFilter ? <TurnFilter /> : <TurnReminders />}
        <ObserverEngine />
        <SupervisorEngine />
        <FrecencyEngine />
        {showWatch ? <SectionMenu label={sidebarItem('watch').label} hideId="watch"><WatchList /></SectionMenu> : null}
        {/* The Board is the only triage list. The sidebar does not repeat Needs you. */}
        {/* ticket 82: rows scrolled under New chat / Projects fade out instead of showing half a row under a hard edge. */}
        <div ref={scroller} onScroll={scrollFade.onScroll} data-fade={scrollFade.fade === 'none' ? undefined : scrollFade.fade}
          className="edge-fade-y min-h-0 flex-1 overflow-y-auto px-2 py-2">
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
        {manyProjects ? <WindowsTip /> : null}
        {/* ticket 626: the usage strip (Settings ▸ General ▸ Usage strip: sidebar footer, top bar or off). */}
        <UsageStrip place="sidebar" />
        {showArchive ? <ArchivedEntry /> : null}
        <UpdateFooter />
        <footer className="flex h-control min-w-0 items-center gap-1 px-2 pb-2">
          {nightlyFlavor() ? <span role="status" data-testid="nightly-badge" title={nightlyStatusLine()} aria-label={nightlyStatusLine()} className="px-1 text-xs text-muted-foreground">{NIGHTLY_MARKER.word}</span> : null}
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
          {/* ticket 183: the guide is always one click away. Footer next to Settings: rarely used, so out of the way of the daily controls and no risk of a misclick. */}
          <Tooltip label="All keyboard shortcuts" keys={keysFor('shortcuts.guide')}>
            <IconButton label={SHORTCUT_LEARNING.copy.shortcutsButton} size="sm" variant="ghost-muted" data-testid="shortcuts-button" onClick={() => openShortcutsGuide()}>
              <Keyboard />
            </IconButton>
          </Tooltip>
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
        className={cn('flex h-control-sm w-full items-center gap-2 rounded-md px-2.5 text-left text-xs text-sidebar-muted-foreground transition-quick hover:bg-sidebar-row-hover hover:text-sidebar-foreground',
          current && 'bg-sidebar-row-active text-sidebar-foreground')}>
        <Archive aria-hidden className="size-icon-sm shrink-0" />
        <span className="flex-1">{GLOSSARY.archive} <span className="tabular-nums text-sidebar-subtle-foreground">({count})</span></span>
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
    <div className="flex flex-col gap-0.5 px-2 pt-2" data-project-switcher={projectId}>
      <button type="button" aria-haspopup="dialog" aria-label={`Project: ${name}. Switch project`} onClick={() => actions.openBrowser({ kind: 'projects' })}
        className="flex h-row-slim w-full items-center gap-2 rounded-md px-2.5 text-left text-sm font-medium text-sidebar-foreground transition-quick hover:bg-sidebar-row-hover">
        <PlaceIcon project={project} className="size-icon shrink-0 text-sidebar-muted-foreground" />
        <Truncate text={name} className="min-w-0 flex-1" />
        <ChevronDown aria-hidden className="size-icon-sm shrink-0 text-sidebar-muted-foreground" />
      </button>
      <NavItem icon={<SquarePen aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label={SIDEBAR_NAV.copy.newChatIn(placeNoun(project))} current={false}
        onClick={() => void actions.newChatInProject(projectId)} />
      <NavItem icon={<LayoutGrid aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label={COCKPIT.nav} current={false}
        onClick={() => actions.openCockpit()} />
    </div>
  );
}
