import { keysFor, LAYOUT, NEEDS_YOU, SIDEBAR_NAV, TOP_BAR } from '#config';
import { TrafficInset } from '../lib/useTrafficInset';
import { usePaneStore } from '../panes/paneStore';
import { cn } from '../lib/cn';
import { useNarrowerThan } from '../lib/useElementWidth';
import { TILES } from '@idx/protocol/config-tiles';
import { Coffee, LayoutGrid, PanelLeft, Plus, Search, SquareTerminal } from 'lucide-react';
import { useHostUi } from '../host/hostSession';
import { HostChip } from './HostsDialog';
import { useRef, useState } from 'react';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { focusedProjectId, selectActiveSessionId, selectPanelOpen } from '../store/selectors';
import { DropdownMenu, IconButton, type MenuEntry, Tooltip } from '../ui';
import { useShell } from './AppShell';
import { sidebarWidthFor } from './layout';
import { useWindowSize } from '../lib/useWindowSize';

import { HistoryButtons } from '../chat/HistoryButtons';
import { useHeaderSlot } from './headerSlot';
import { useKeepAwake } from './KeepAwakeNote';
import { PanelToggles, usePanelMenu } from './PanelToggles';
import { UpdatePill } from './UpdatePill';
import { LockToggle } from './WindowLock';
import { useWindowMenuEntries } from './WindowControls';
import { MoreIcon } from '../ui/icons';

/** ticket 1581: the sidebar toggle. Drawn once, by `WindowChrome`, whatever the sidebar does. ticket 1950: no count; the Inbox button and the Dock carry it. */
export function SidebarToggle() {
  const actions = useActions();
  const { wide, overlayOpen, setOverlayOpen } = useShell();
  return (
    <Tooltip label={TOP_BAR.copy.toggleSidebar} keys={keysFor('sidebar.toggle')}>
      <IconButton label={TOP_BAR.copy.toggleSidebar} size="sm" variant="quiet" className="app-no-drag" onClick={() => (wide ? actions.toggleSidebar() : setOverlayOpen(!overlayOpen))}>
        <PanelLeft />
      </IconButton>
    </Tooltip>
  );
}

/**
 * ticket 1581: the one place of the sidebar button. The window shell draws this once, over the window's top-left corner: the room for the native
 * window buttons, the sidebar button, then Back / Forward. It is not part of the sidebar and not part of the header, so opening or closing the
 * sidebar never moves it; only the panel under it changes. It never animates. Pointer events pass through it except on the buttons.
 */
export function WindowChrome() {
  const { wide } = useShell();
  const winW = useWindowSize().width;
  const docked = useIdx((s) => wide && s.sidebarOpen);
  const sidebarPx = useIdx((s) => sidebarWidthFor(s.sizes.sidebar, winW));
  // ticket 2029: one chat's header draws Back / Forward into the slot below; with chats in columns no header can, so the shell does.
  const groupsOn = usePaneStore((s) => s.groupsOn);
  const chatView = useIdx((s) => s.view === 'chat');
  return (
    <div data-testid="window-chrome" data-window-chrome style={docked ? { width: sidebarPx } : undefined} className="traffic-row pointer-events-none absolute left-0 top-0 layer-popup flex items-center gap-1 pr-2">
      <TrafficInset />
      <span className="pointer-events-auto app-no-drag flex items-center"><SidebarToggle /></span>
      <span ref={useHeaderSlot.getState().setNavEl} data-testid="topbar-nav" className="pointer-events-auto app-no-drag ml-auto flex shrink-0 items-center gap-1">
        {docked && groupsOn && chatView ? <HistoryButtons /> : null}
      </span>
    </div>
  );
}

/**
 * The rows about the window and the app that no chat owns: search and Go to project while the sidebar is away, a new chat in a terminal, the
 * tiles view, the window's place and lock, and the keep-awake note. The header's ⋯ draws them; with chats in columns there is no window header
 * row, so the focused column's All actions does.
 */
export function useAppEntries(): () => MenuEntry[] {
  const actions = useActions();
  const store = useIdxStore();
  const { wide, rail } = useShell();
  const sidebarShown = useIdx((s) => wide && s.sidebarOpen);
  const sidebarHere = sidebarShown || rail;
  const focusedId = useIdx((s) => focusedProjectId(s));
  const tilesOn = useIdx((s) => s.view === 'tiles');
  const projectCount = useIdx((s) => s.windowProjectIds.length);
  const windowEntries = useWindowMenuEntries();
  const awake = useKeepAwake();
  return () => [
    // ticket 1899: Search and the projects are rows of the sidebar; this menu has them only while it is not on screen (its icon rail has the projects).
    ...(sidebarShown ? [] : [{ kind: 'item', id: 'app-search', label: TOP_BAR.copy.search, icon: Search, keys: keysFor('palette'), onSelect: () => actions.setPaletteOpen(true) } satisfies MenuEntry]),
    // ticket 1207: with a project in front, the ⋯ menu also starts a Claude chat in a terminal (the Start card, the same as ⌥⌘T).
    ...(store.getState().activeProjectId !== null ? [{ kind: 'item', id: 'app-new-terminal-chat', label: TOP_BAR.copy.newTerminalChat, icon: SquareTerminal, keys: keysFor('claude.terminal'), onSelect: () => void actions.newTerminalChat() } satisfies MenuEntry] : []),
    ...(sidebarHere ? [] : [{ kind: 'item', id: 'app-open-project', label: TOP_BAR.copy.openProject, icon: Plus, keys: keysFor('project.quickSwitch'), onSelect: () => actions.setPaletteOpen(true, 'projects') } satisfies MenuEntry]),
    ...(projectCount > 1 || tilesOn ? [{ kind: 'item', id: 'app-tiles', label: tilesOn ? TILES.copy.toggleBack : TILES.copy.toggle, icon: LayoutGrid,
      onSelect: () => void (tilesOn ? (focusedId ? actions.openProject(focusedId) : store.setState({ view: 'chat' })) : store.setState({ view: 'tiles' })) } satisfies MenuEntry] : []),
    ...(windowEntries ? [{ kind: 'separator', id: 'app-sep-window' } satisfies MenuEntry, ...windowEntries()] : []),
    ...(awake ? [{ kind: 'separator', id: 'app-sep-awake' } satisfies MenuEntry, { kind: 'item', id: 'app-keep-awake', label: 'Keeping this Mac awake', description: awake.why, icon: Coffee, keepOpen: true, onSelect: () => undefined } satisfies MenuEntry] : []),
  ];
}

/**
 * ticket 2044: a page with a title row of its own (Usage, Projects) starts at the top of the sheet, as Settings does: no empty header stands over it.
 * Only while that header would hold nothing but its menu: with the sidebar away, a locked window or another machine it is drawn as everywhere. The
 * menu's rows are then in the page's own menu (`useAppEntries`).
 */
export function useNoTopBar(): boolean {
  const { wide } = useShell();
  const docked = useIdx((s) => wide && s.sidebarOpen);
  const own = useIdx((s) => s.view === 'activity' || s.view === 'projects');
  const locked = useIdx((s) => s.dedicatedProjectId !== null);
  const remote = useHostUi((s) => s.remote);
  return own && docked && !locked && !remote;
}

/**
 * ticket 1160 / ticket 2029: the sheet's one header. It spans the whole sheet, so its buttons never move when a panel or the Details column
 * opens. The chat's own header draws into `topbar-chat` (headerSlot.ts): state, title over project and branch. Then Chat | Terminal, the four
 * panel buttons and the chat menu. With chats in columns each column has this header itself, and the window's row is drawn only while it
 * has something of its own to hold (no sidebar to carry the window buttons, a locked window, another machine).
 */
export function TopBar() {
  const actions = useActions();
  const { wide, rail } = useShell();
  const sidebarShown = useIdx((s) => wide && s.sidebarOpen);
  // ticket 1183 (R2A2): the icon rail is a sidebar too: it holds the toggle, New chat and the Inbox button, so the bar does not repeat them.
  const sidebarHere = sidebarShown || rail;
  // ticket 1581: the title keeps its place. With the sidebar closed the header leaves the width the sidebar had (never less than the chrome), so the title sits where it sat.
  const winW = useWindowSize().width;
  const sidebarPx = useIdx((s) => sidebarWidthFor(s.sizes.sidebar, winW));
  const headerInset = sidebarShown ? '1rem' : rail ? `calc(max(var(--chrome-w) - ${LAYOUT.sidebar.railWidth}px, 0rem) + 1.25rem)` : wide ? `calc(max(${sidebarPx}px, var(--chrome-w)) + 0.5rem)` : 'var(--chrome-w)';
  const view = useIdx((s) => s.view);
  const tilesOn = view === 'tiles';
  const frontProject = useIdx((s) => s.activeProjectId !== null);
  const remote = useHostUi((s) => s.remote);
  const locked = useIdx((s) => s.dedicatedProjectId !== null);
  const projectCount = useIdx((s) => s.windowProjectIds.length);
  // The panel buttons belong to a chat: a new chat (no chat yet) shows none, unless a panel is already open there (so it can be closed the same way).
  const chatView = useIdx((s) => s.activeProjectId !== null && s.view === 'chat' && (selectActiveSessionId(s) !== null || selectPanelOpen(s)));
  const groupsOn = usePaneStore((s) => s.groupsOn);
  const bar = useRef<HTMLElement>(null);
  // A very narrow bar keeps every control: the update pill and the machine chip drop their words first.
  const compact = useNarrowerThan(bar, LAYOUT.topBarCompactMaxWidth);
  const claimed = useHeaderSlot((s) => s.claimed);
  const appEntries = useAppEntries();
  const windowEntries = useWindowMenuEntries();
  const awake = useKeepAwake();
  const [menuOpen, setMenuOpen] = useState(false);
  const panelMenu = usePanelMenu();
  const menuAnchor = useRef<HTMLElement | null>(null);
  const bare = useNoTopBar();
  const buildEntries = (): MenuEntry[] => [
    // ticket 2018: a new chat has no chat menu, so this one carries the Panels rows beside its panel buttons.
    ...(chatView && !groupsOn ? panelMenu.entries() : []),
    ...appEntries(),
  ];
  // A menu with nothing in it is not drawn.
  // ticket 2035: nor on the Inbox: its rows are in the command search, the menu bar and a project's own menu.
  const hasMenu = view !== 'home' && (!sidebarShown || frontProject || projectCount > 1 || tilesOn || windowEntries !== null || awake !== null);
  if (groupsOn && view === 'chat' && sidebarShown && !locked && !remote) return null;
  // The window is still dragged by the strip over the page's title.
  if (bare) return <div aria-hidden data-testid="topbar-strip" className="app-drag absolute inset-x-0 top-0 h-4" />;
  return (
    <header ref={bar} role="banner" data-compact={compact || undefined}
      style={{ paddingLeft: headerInset }}
      className="app-drag relative flex h-sheet-header min-w-0 shrink-0 items-center gap-2 overflow-x-clip border-b border-separator bg-background pr-2">
      {/* ticket 1581: the window buttons' room, the sidebar button and Back / Forward are the window chrome (drawn once by the shell); this row only leaves them room. */}
      {/* Pages without a chat name themselves here; a chat draws its own header into the slot. */}
      {!claimed && TOP_BAR.viewTitle[view] ? <span data-testid="topbar-title" data-flip-deep="left" className="min-w-0 shrink truncate card-title">{TOP_BAR.viewTitle[view]}</span> : null}
      <div ref={useHeaderSlot.getState().setEl} data-testid="topbar-chat" data-flip-deep="left" className="flex min-w-0 flex-1 items-center self-stretch overflow-hidden" />
      <LockToggle />
      {/* R3-27: search stays on ⌘K and in the page menu. A second icon in the bar pushed the header past 7 items. */}
      {/* Needs you lives on the Inbox button and page only; the Dock badge carries the count. */}
      {/* The sidebar footer carries the update state; with the sidebar hidden this pill keeps a ready update visible. */}
      {sidebarHere ? null : <span className="mx-1 flex"><UpdatePill compact={compact} /></span>}
      {/* ticket 1771: the right group, left to right: what the chat draws (turn tag, Chat | Terminal), the panel buttons, ⋯. */}
      <div data-testid="header-right" className={cn('flex shrink-0 items-center gap-2', view === 'home' && 'not-has-[>:not(:empty)]:hidden')}>
        <span ref={useHeaderSlot.getState().setTrailEl} data-testid="topbar-trail" className="flex shrink-0 items-center gap-2 empty:hidden" />
        {chatView && !groupsOn ? <PanelToggles /> : null}
        {/* ticket 1899: "This Mac" says nothing while everything runs on it; the chip names another machine. The chat's ⋯ menu and the command search open the list. */}
        {remote && !(chatView && !groupsOn) ? <HostChip compact={compact} /> : null}
        <span ref={useHeaderSlot.getState().setMoreEl} data-testid="topbar-more-slot" className="flex shrink-0 items-center empty:hidden" />
        {claimed || !hasMenu ? null : (
          <DropdownMenu label="More" align="end" entries={menuOpen ? buildEntries() : []} anchorRef={menuAnchor} open={menuOpen}
            onOpenChange={(o) => { if (o) void actions.refreshWindowLocks().catch(() => {}); setMenuOpen(o); }}
            trigger={(p) => (
              <Tooltip label={TOP_BAR.copy.moreMenu}><IconButton {...p} label={TOP_BAR.copy.moreMenu} data-testid="topbar-more" size="sm" variant="quiet" className="app-no-drag"><MoreIcon /></IconButton></Tooltip>
            )} />
        )}
      </div>
    </header>
  );
}
