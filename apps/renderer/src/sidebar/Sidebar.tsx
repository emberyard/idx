import { useEdgeFadeY } from '../lib/useEdgeFade';
import { useProjectCardsSync } from '../projects/cards';
import { hintShortcut } from '../keys/hints';
import { ACTION_COPY, keysFor, NEEDS_YOU, PHONE_ENTRY, SIDEBAR_FOOTER, SIDEBAR_LAYOUT, SIDEBAR_NAV, shortcutInfo, WORDS } from '#config';

import { ArrowDown, ChevronDown, Gauge, Inbox, Search, Settings, Smartphone } from 'lucide-react';
import type React from 'react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useArchive } from '../archive/useArchive';
import { cn } from '../lib/cn';
import { formatShortcut } from '../lib/format';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { useNeedsYouList } from '../store/attention';
import { focusedProjectId, isListedProject, projectLabel, projectOfChatInFront, selectActiveSessionId, sidebarChats, thisProjectId } from '../store/selectors';
import { Button, IconButton, Row, Tooltip } from '../ui';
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
import { useChatWarm } from '../store/chatWarm';
import { RowEnd } from './RowEnd';
import { AppMasterRow } from '../master/AppMasterRow';
import { useFrontChatOpensSection, useSectionOpen, useSectionOrder, useSectionShown } from './columnSections';
import { SettledSection, UserSections } from './PinnedSection';
import { useOpenOnlyMigration } from './openOnlyMigration';
import { usePrefs } from '../theme/prefs';
import { StatusUpdateSlot } from '../shell/StatusUpdateSlot';

function NavItem({ icon, label, keys, current, onClick, testId, roving, hideKey = false, trailing }: { icon: ReactNode; label: string; keys?: string | undefined; current: boolean; onClick: () => void; testId?: string; roving?: boolean; /** The key still opens the row's hint when it is pressed; it is just not drawn. */ hideKey?: boolean; /** ticket 1734: a button kept at the row's right edge, always shown. */ trailing?: ReactNode }) {
  // ticket 1164 (K2): the nav row is the kit `Row` (nav, 32). The key hint sits at the right edge.
  const shownKeys = hideKey ? undefined : keys;
  return (
    <Row variant="nav" size="sm" title={label} leading={icon} selected={false}
      {...(trailing ? { trailing, trailingOnHover: false } : {})}
      onClick={() => { onClick(); if (keys) hintShortcut(keys, label); }}
      controlProps={{ ...(testId ? { 'data-testid': testId } : {}), ...(roving ? { 'data-roving': 'nav' } : {}), 'aria-current': current ? 'true' : undefined, className: '[&_[data-row-title]]:text-sidebar-foreground' }}
      // ticket 1757: the key is the value of R1, the same column as every time and count.
      {...(shownKeys ? { meta: <RowEnd r1={<span data-nav-key className="type-caption font-normal text-sidebar-header-foreground">{formatShortcut(shownKeys)}</span>} /> } : {})} />
  );
}


/**
 * ticket 295 sidebar (design: Confluence: How it works > Sidebar navigation). Top to bottom: New chat, THIS PROJECT (the one in front: pinned and recent chats, New chat), CHATS (no project, a fold;
 * ticket 564: above the projects), OPEN PROJECTS (one closed line each, a fold), then Archived, Settings and Shortcuts.
 * A project's own window (ticket 76) swaps New chat / Projects for a switcher (the project's name opens the project browser) and
 * has no Other projects: one project, one window. Rows never move under the pointer (stableOrder.ts).
 */
import { usePhonePaired } from '../shell/usePhonePaired';
import { FooterUpdateSlot } from '../shell/FooterUpdateSlot';
import { LimitDot, useBuildLabel, useLowestAccount } from '../usage/lowLimit';
import { NewChatIcon } from '../ui/icons';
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
  // ticket 1563: one column, two sections. The chat in front opens its folded section once (never stored); a window of one project has no sections.
  useFrontChatOpensSection();
  const onActivity = useIdx((s) => s.view === 'activity');
  const onDevices = useIdx((s) => s.view === 'settings' && s.settingsSection === 'phone');
  // ticket 1577: Settings opens in the content area beside this sidebar, so its foot icon shows as the active one (while the phone icon stands beside it, that one has the Phone page).
  const phonePaired = usePhonePaired();
  const onSettings = useIdx((s) => s.view === 'settings' && (s.settingsSection !== 'phone' || phonePaired !== false));
  const build = useBuildLabel();
  // ticket 2003: the button stays in the project of the chat in front, so it names the key that does the same there.
  const newKeys = useIdx((s) => keysFor(projectOfChatInFront(s) ? 'session.new' : 'chat.new'));
  const onNewChat = useIdx((s) => s.activeProjectId === null && s.view === 'chat');
  // ticket 817: no count on Projects: it read as the number of projects below (Open / Other projects counts its own list); the Projects page counts all.
  // ticket 879: every element earns its place. An empty No project fold is not drawn; the first chat with no project brings it back, in its
  // own place. (Other projects stays: its menu and its Running in closed projects list work with no other project open.)
  const actions = useActions();
  const store = useIdxStore();
  const ref = useRef<HTMLElement>(null);
  const hold = useSidebarHold(ref);
  useRovingSidebar(ref); // ticket 1183: one Tab stop, arrow keys inside
  useFrontChatInView(ref, hold);
  useChatWarm(ref); // ticket 1905: the chat under the pointer is read before the click
  const scroller = useRef<HTMLDivElement>(null);
  const scrollFade = useEdgeFadeY(scroller);
  const pinnedBox = useRef<HTMLDivElement>(null);
  useOpenOnlyMigration(!focused);
  // ticket 2030: Chats sits pinned at the foot while it is the second section and Projects is open; reordered or with Projects folded or hidden, the column is as before.
  const order = useSectionOrder();
  const chatsShown = useSectionShown('chats');
  const projectsShown = useSectionShown('projects');
  const projectsOpen = useSectionOpen('projects').open;
  const pinned = !focused && order[0] === 'projects' && chatsShown && projectsShown && projectsOpen;
  return (
    <SidebarHold.Provider value={hold}>
      <IdleRunsFeeder />
      <nav ref={ref} aria-label="Sidebar" data-sidebar-edge data-new-chat={onNewChat || undefined} data-projects={onProjects || undefined} data-window-role={focused ? 'project' : 'main'} data-calm
        className={cn('@container surface-grain flex h-full w-full flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground ')}>
        {focused ? <ProjectSwitcher projectId={focused} /> : (
          <div className="flex flex-col px-2">
            {/* ticket 2003: New chat opens the start screen in the project of the chat in front (No project is in its place list); ⌘N is always no project. */}
            {/* New chat and Search: one look, each with its key; the project in front is where a new chat starts (ticket 886, 1162). */}
            <NavItem roving testId="sidebar-new-chat" icon={<NewChatIcon aria-hidden className="size-3.5 shrink-0 text-sidebar-muted-foreground" />} label="New chat" keys={newKeys} current={onNewChat}
              onClick={() => { void actions.newChatHere(); if (newKeys) hintShortcut(newKeys, 'New chat'); }} />
            <NavItem roving testId="nav-search" icon={<Search aria-hidden className="size-3.5 shrink-0 text-sidebar-muted-foreground" />} label="Search" keys={keysFor('palette')} current={false}
              onClick={() => store.setState({ paletteOpen: true })} />
            {/* ticket 1563: the top is New chat and Search; the Projects page link is in the Projects section's header (⌘0 and ⌘K still open the page). Inbox and Activity are icons in the foot. */}
            <AppMasterRow />
          </div>
        )}
        {/* ticket 82: rows scrolled under New chat / Projects fade out instead of showing half a row under a hard edge. */}
        <div ref={scroller} onScroll={scrollFade.onScroll} data-fade={scrollFade.fade === 'none' ? undefined : scrollFade.fade}
          // ticket 1757: one 24 px step per level at every width (the narrow-window 20 px override is gone; titles get their room back on the right instead); 12 px of air after the last list.
          className="scroll-overlay edge-fade-y min-h-0 flex-1 scroll-py-8 px-2">
          {/* ticket 1728: a pinned chat stays in its project, first in its list; there is no separate Pinned group. */}
          <div>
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
              <ColumnSections pinnedChats={pinned} />
            )}
          </div>
        </div>
        {/* One line for both: the projects above it and the pinned chats under it. */}
        <RowsBelow scrollers={pinned ? [scroller, pinnedBox] : [scroller]} />
        {/* ticket 2030: the newest chats with no project stay under the projects, whatever the projects' length. */}
        {pinned ? <div ref={pinnedBox} data-pinned-chats className="max-h-2/5 shrink-0 overflow-y-auto px-2 pt-2 pb-1 empty:hidden"><ChatsList section /></div> : null}
        {/* ticket 1165: the Archived entry is gone (Projects ▸ Archived replaces it); this keeps the per-project archive counts the project menu reads. */}
        <ArchiveCounts />
        {/* ticket 1113: the update centre's progress line above the footer; the round button is in the footer row. */}
        <StatusUpdateSlot />
        {/* A shortcut tip shows here, in the flow, never floating over the composer or the chat (ui/Toast `useHintSlot`). */}
        <div ref={useHintSlotStore.getState().set} data-hint-slot className="shrink-0 pr-2 pl-3 empty:hidden" />
        {/* The foot is one row of icons: Activity (its near-limit dot) and Settings, the phone until one is paired; at the right the update button when one is ready.
            Memory opens from Settings ▸ Tools and memory and the command search, Scheduled from the Activity page and the command search. */}
        <footer data-testid="sidebar-footer" data-sidebar-footer className="flex h-11 min-w-0 shrink-0 items-center gap-0.5 px-2">
          {/* ticket 1931: the sidebar lists projects and chats only; what waits for you is on the Inbox page, opened from here. */}
          <InboxButton />
          <ActivityIcon current={onActivity} />
          <Tooltip label={build ? SIDEBAR_FOOTER.settingsWithBuild(build) : SIDEBAR_FOOTER.settings} keys={keysFor('settings.open')}>
            <IconButton label={SIDEBAR_FOOTER.settings} size="xs" variant="quiet" className="shrink min-w-6" data-testid="settings-button" aria-pressed={onSettings} onClick={() => actions.openSettings()}>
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
 * ticket 2049: a chat opened from elsewhere (the Inbox, Search, a key) can be far down the list: its row is brought into view, once per chat and by the
 * shortest way, so the sidebar says where you are. Never while the pointer or the keyboard is in the sidebar, and a row in view does not move.
 */
function useFrontChatInView(root: React.RefObject<HTMLElement | null>, hold: boolean): void {
  const front = useIdx((s) => (s.view === 'chat' ? selectActiveSessionId(s) : null));
  const held = useRef(hold);
  held.current = hold;
  useEffect(() => {
    if (front === null) return;
    const frame = requestAnimationFrame(() => {
      if (!held.current) root.current?.querySelector('[data-chat-row][data-selected], [data-chat-row] [data-selected], [data-quick-chat] [data-selected]')?.scrollIntoView?.({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [front, root]);
}

/**
 * ticket 1563: the main window's one column under New chat and Search: the Projects and Chats sections in the order the person set. Chats fills the column and
 * pages in more rows while Projects is folded or hidden; under an open Projects it lists the newest few, pinned at the foot (ticket 2030).
 */
function ColumnSections({ pinnedChats }: { pinnedChats: boolean }) {
  const order = useSectionOrder();
  const chatsShown = useSectionShown('chats');
  const projectsShown = useSectionShown('projects');
  const projectsOpen = useSectionOpen('projects').open;
  const fill = !projectsShown || !projectsOpen;
  return (
    <>
      {order.map((id) => (id === 'chats'
        ? (chatsShown && !pinnedChats ? <ChatsList key={id} section fill={fill} /> : null)
        : (projectsShown ? <OtherProjects key={id} currentId={null} labelled /> : null)))}
      {/* ticket 1496 (H3): an offer only; it archives nothing until clicked. */}
      <EmptyChatsOffer />
    </>
  );
}

/**
 * ticket 2030: rows that do not fit are said in one line, "4 more below · 1 needs you". A click scrolls a screen further. Chats are counted from
 * the rows themselves, so a longer name is counted as drawn; a project's line counts only when it is folded and stands for its chats.
 */
function RowsBelow({ scrollers }: { scrollers: React.RefObject<HTMLDivElement | null>[] }) {
  const [below, setBelow] = useState({ n: 0, needs: 0 });
  const boxes = useRef(scrollers);
  boxes.current = scrollers;
  const count = scrollers.length;
  useEffect(() => {
    const els = boxes.current.flatMap((r) => r.current ?? []);
    if (els.length === 0 || typeof ResizeObserver === 'undefined') return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const hidden = els.flatMap(hiddenRows);
      const n = hidden.length;
      // Waiting chats, not rows: a folded project or a folded lead says how many wait inside it.
      const needs = hidden.reduce((sum, row) => sum + Number(row.getAttribute('data-row-needs') || row.querySelector('[data-needs-count]')?.getAttribute('data-needs-count') || 0), 0);
      setBelow((was) => (was.n === n && was.needs === needs ? was : { n, needs }));
    };
    const later = () => { if (!frame) frame = requestAnimationFrame(measure); };
    later();
    const size = new ResizeObserver(later);
    const rows = new MutationObserver(later);
    for (const el of els) {
      size.observe(el);
      rows.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-row-needs', 'data-needs-count', 'data-open', 'data-expanded', 'data-stands'] });
      el.addEventListener('scroll', later, { passive: true });
    }
    return () => { size.disconnect(); rows.disconnect(); for (const el of els) el.removeEventListener('scroll', later); if (frame) cancelAnimationFrame(frame); };
  }, [count]);
  if (below.n === 0) return null;
  const [rows, needs] = WORDS.mac.below(below.n, below.needs).split(' · ');
  const onward = () => {
    const el = boxes.current.flatMap((r) => r.current ?? []).find((box) => hiddenRows(box).length > 0);
    el?.scrollBy({ top: el.clientHeight, behavior: 'smooth' });
  };
  return (
    <div className="shrink-0 px-2" data-rows-below={below.n} data-rows-below-needs={below.needs}>
      <Row variant="list" size="sm" title={needs ? `${rows} ·` : rows!} leading={<ArrowDown aria-hidden className="size-icon-status" />}
        {...(needs ? { titleEnd: <span className="sidebar-state ml-1 text-attn-text">{needs}</span> } : {})}
        onClick={onward}
        controlProps={{ className: 'pl-6 [&_[data-row-title]]:type-caption [&_[data-row-title]]:text-sidebar-subtle-foreground' }} />
    </div>
  );
}

/** The chat rows, and folded project lines, that end under a list's lower edge. */
function hiddenRows(el: HTMLElement): HTMLElement[] {
  const edge = el.getBoundingClientRect().bottom + 1;
  return [...el.querySelectorAll<HTMLElement>('[data-chat-row], [data-quick-chat], [data-project-row][data-stands] > div:first-child')]
    .map((row) => (row.parentElement?.matches('[data-project-row]') ? row.parentElement : row))
    .filter((row) => { const box = (row.matches('[data-project-row]') ? row.firstElementChild! : row).getBoundingClientRect(); return box.height > 0 && box.bottom > edge; });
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
      <NavItem icon={<NewChatIcon aria-hidden className="size-3.5 shrink-0 text-sidebar-muted-foreground" />} label={SIDEBAR_NAV.copy.newChatIn(placeNoun(project))} current={false}
        onClick={() => void actions.newChatInProject(projectId)} />
      <NavItem roving testId="nav-search" icon={<Search aria-hidden className="size-3.5 shrink-0 text-sidebar-muted-foreground" />} label="Search" keys={keysFor('palette')} current={false}
        onClick={() => store.setState({ paletteOpen: true })} />
    </div>
  );
}

const footIcon = 'relative shrink min-w-6';

/** The Inbox page (what waits for you, results to review, what runs): one quiet word with the number that waits. */
function InboxButton() {
  const actions = useActions();
  const n = useNeedsYouList().length;
  const on = useIdx((s) => s.view === 'home');
  const name = shortcutInfo('inbox.go').label;
  return (
    <Tooltip label={name} keys={keysFor('inbox.go')}>
      <Button size="sm" variant="quiet" className="shrink-0 gap-1 font-normal text-sidebar-foreground" data-testid="nav-inbox" aria-pressed={on} aria-label={n > 0 ? `${name}, ${NEEDS_YOU.count(n)}` : name} onClick={() => actions.openHome()}>
        <Inbox aria-hidden className="size-icon" />
        {name}
        {n > 0 ? <span data-nav-count={n} className="sidebar-state ml-1 rounded-full bg-overlay-selected px-1.5 tabular-nums">{n}</span> : null}
      </Button>
    </Tooltip>
  );
}

/** The way to pair a first iPhone. Once one is paired it lives in Settings ▸ Phone like every other setting. */
function PhoneIcon({ current }: { current: boolean }) {
  const actions = useActions();
  return (
    <Tooltip label={PHONE_ENTRY.label}>
      <IconButton label={PHONE_ENTRY.label} size="xs" variant="quiet" className={footIcon} data-testid="phone-entry-button" aria-pressed={current} onClick={() => actions.openSettings('phone')}>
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
      <IconButton label={label} size="xs" variant="quiet" className={footIcon} data-testid="nav-activity" aria-pressed={current} onClick={() => actions.openActivity()}>
        <Gauge />
        {low ? <LimitDot /> : null}
      </IconButton>
    </Tooltip>
  );
}
