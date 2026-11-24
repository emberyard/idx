import { keysFor, LAYOUT, NEEDS_YOU, SIDEBAR_NAV, TOP_BAR } from '#config';
import { TrafficInset } from '../lib/useTrafficInset';
import { usePaneStore } from '../panes/paneStore';
import { attentionBadge } from '@idx/protocol/chat-facts';
import { cn } from '../lib/cn';
import { useNarrowerThan } from '../lib/useElementWidth';
import { TILES } from '@idx/protocol/config-tiles';
import { CircleAlert, Coffee, Ellipsis, LayoutGrid, MessageSquarePlus, PanelLeft, Plus, Search, SquareTerminal } from 'lucide-react';
import { HostChip } from './HostsDialog';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useNeedsYouList } from '../store/attention';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { focusedProjectId, isQuickChat, projectLabel, selectActiveSessionId, selectPanelOpen } from '../store/selectors';
import { Button, DropdownMenu, IconButton, type MenuEntry, Tooltip, Truncate } from '../ui';
import { useShell } from './AppShell';
import { useHeaderSlot } from './headerSlot';
import { useKeepAwake } from './KeepAwakeNote';
import { PanelToggles } from './PanelToggles';
import { AttentionBell } from './AttentionBell';
import { UsageStrip } from '../usage/UsageStrip';
import { UpdatePill } from './UpdatePill';
import { LockToggle } from './WindowLock';
import { useWindowMenuEntries } from './WindowControls';

/**
 * ticket 1176 (W2): the sidebar toggle. With the sidebar docked it sits in the sidebar's own top band beside the window buttons (`SidebarBand`);
 * with the sidebar hidden it stays at the start of the header (after the traffic-light inset).
 */
export function SidebarToggle() {
  const actions = useActions();
  const { wide, rail, overlayOpen, setOverlayOpen } = useShell();
  // Needs you has one home: the sidebar (or its rail). While neither is on screen, this button stands in for it with the count.
  const docked = useIdx((s) => wide && s.sidebarOpen);
  const items = useNeedsYouList();
  const badge = attentionBadge(items.length, items.filter((i) => i.waiting.cause === 'error').length);
  const n = docked || rail ? 0 : badge.count;
  const label = n > 0 ? `${TOP_BAR.copy.toggleSidebar}. ${badge.title}` : TOP_BAR.copy.toggleSidebar;
  return (
    <Tooltip label={label} keys={keysFor('sidebar.toggle')}>
      <IconButton label={label} size="sm" variant="quiet" className="app-no-drag relative" data-badge-count={n}
        onClick={() => (wide ? actions.toggleSidebar() : setOverlayOpen(!overlayOpen))}>
        <PanelLeft />
        {/* When every waiting item is a failure, the count reads as an error (red, with the alert glyph), not as a request. */}
        {n > 0 ? <span data-testid="sidebar-toggle-badge" data-tone={badge.allFailed ? 'danger' : 'attn'} aria-hidden className={`pointer-events-none absolute -right-0.5 -top-0.5 flex min-w-4 items-center justify-center gap-0.5 rounded-full border px-1 text-2xs tabular-nums ${badge.allFailed ? 'border-danger-text/40 bg-danger-surface text-danger-text' : 'border-attn-text/40 bg-attn-surface text-attn-text'}`}>{badge.allFailed ? <CircleAlert aria-hidden className="size-icon-status" /> : null}{n}</span> : null}
      </IconButton>
    </Tooltip>
  );
}

/** ticket 1176 (W2): the docked sidebar's top band: the window buttons' inset, then the sidebar toggle and Back / Forward (28 px buttons, 4 px apart), and the bell at the right end. */
export function SidebarBand({ exiting = false }: { exiting?: boolean }) {
  return (
    <div data-testid="sidebar-band" className="app-drag flex h-topbar shrink-0 items-center gap-1 pr-2">
      <TrafficInset />
      <SidebarToggle />
      {/* A band that is sliding out must not own the Back / Forward slot: the header's own slot has taken it. */}
      <span ref={exiting ? undefined : useHeaderSlot.getState().setNavEl} data-testid={exiting ? undefined : 'topbar-nav'} className="flex shrink-0 items-center" />
      {/* Design v5: the bell is the band's right end; its list opens downward from it. A band that is sliding out leaves it to the sidebar that stays. */}
      {exiting ? null : <span className="app-no-drag ml-auto flex shrink-0 items-center"><AttentionBell /></span>}
    </div>
  );
}

/**
 * ticket 1160: the one header row (44 px). Left to right: sidebar toggle, the project name when one project is open (tabs when two or more are),
 * the page or chat title (the chat's own header draws into `topbar-chat`, see headerSlot.ts), the usage strip when placed here,
 * the more menu and the panel toggle. Search, "open a project", the tiles view, the window menu and the keep-awake note live in the
 * more menu; ⌘K and the other shortcuts are unchanged.
 */
export function TopBar() {
  const actions = useActions();
  const { wide, rail } = useShell();
  const sidebarShown = useIdx((s) => wide && s.sidebarOpen);
  // ticket 1183 (R2A2): the icon rail is a sidebar too: it holds the toggle, New chat and the Needs you count, so the bar does not repeat them.
  const sidebarHere = sidebarShown || rail;
  const store = useIdxStore();
  const focusedId = useIdx((s) => focusedProjectId(s));
  const ownName = useIdx((s) => { const id = focusedProjectId(s); return id ? projectLabel(s.projects[id]) : null; });
  // A quick chat's sandbox is named after its first prompt: no project name to show.
  // ticket 1259: on New chat (a draft, no chat yet) the project shows once, in the status row under the box; the header stays quiet.
  const crumb = useIdx((s) => { const p = s.activeProjectId ? s.projects[s.activeProjectId] : undefined; return p && !p.archived && !isQuickChat(p) && s.view === 'chat' && selectActiveSessionId(s) !== null ? p : null; });
  const view = useIdx((s) => s.view);
  const tilesOn = view === 'tiles';
  const projectCount = useIdx((s) => s.windowProjectIds.length);
  // The panel buttons belong to a chat: a new chat (no chat yet) shows none, unless a panel is already open there (so it can be closed the same way).
  const chatView = useIdx((s) => s.activeProjectId !== null && s.view === 'chat' && (selectActiveSessionId(s) !== null || selectPanelOpen(s)));
  const groupsOn = usePaneStore((s) => s.groupsOn);
  const bar = useRef<HTMLElement>(null);
  // A very narrow bar keeps every control: the labelled New chat button drops its label first.
  const compact = useNarrowerThan(bar, LAYOUT.topBarCompactMaxWidth);
  const claimed = useHeaderSlot((s) => s.claimed);
  const windowEntries = useWindowMenuEntries();
  const awake = useKeepAwake();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuAnchor = useRef<HTMLElement | null>(null);
  // ticket 1176 (H9): the hairline under the header shows only while the transcript is scrolled under it.
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = (e: Event): void => {
      const el = e.target;
      if (el instanceof HTMLElement && el.querySelector('[role="log"]')) setScrolled(el.scrollTop > 0);
    };
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => document.removeEventListener('scroll', onScroll, { capture: true });
  }, []);
  useEffect(() => { setScrolled(false); }, [view, focusedId]);

  const buildEntries = (): MenuEntry[] => [
    { kind: 'item', id: 'app-search', label: TOP_BAR.copy.search, icon: Search, keys: keysFor('palette'), onSelect: () => actions.setPaletteOpen(true) },
    // ticket 1207: with a project in front, the ⋯ menu also starts a Claude chat in a terminal (the Start card, the same as ⌥⌘T).
    ...(store.getState().activeProjectId !== null ? [{ kind: 'item', id: 'app-new-terminal-chat', label: TOP_BAR.copy.newTerminalChat, icon: SquareTerminal, keys: keysFor('claude.terminal'), onSelect: () => void actions.newTerminalChat() } satisfies MenuEntry] : []),
    { kind: 'item', id: 'app-open-project', label: TOP_BAR.copy.openProject, icon: Plus, keys: keysFor('project.quickSwitch'), onSelect: () => actions.setPaletteOpen(true, 'projects') },
    ...(projectCount > 1 || tilesOn ? [{ kind: 'item', id: 'app-tiles', label: tilesOn ? TILES.copy.toggleBack : TILES.copy.toggle, icon: LayoutGrid,
      onSelect: () => void (tilesOn ? (focusedId ? actions.openProject(focusedId) : store.setState({ view: 'chat' })) : store.setState({ view: 'tiles' })) } satisfies MenuEntry] : []),
    ...(windowEntries ? [{ kind: 'separator', id: 'app-sep-window' } satisfies MenuEntry, ...windowEntries()] : []),
    ...(awake ? [{ kind: 'separator', id: 'app-sep-awake' } satisfies MenuEntry, { kind: 'item', id: 'app-keep-awake', label: 'Keeping this Mac awake', description: awake.why, icon: Coffee, disabled: true, onSelect: () => undefined } satisfies MenuEntry] : []),
  ];
  return (
    <header ref={bar} role="banner" data-compact={compact || undefined} data-scrolled={scrolled || undefined}
      className={cn('app-drag flex h-chat-header min-w-0 shrink-0 items-center gap-1 overflow-x-clip border-b border-transparent bg-background pr-3 transition-quick data-scrolled:border-border', sidebarShown ? 'pl-4' : rail ? 'pl-5' : 'pl-0')}>
      {/* Traffic lights live over the sidebar; reserve their inset only when the sidebar is hidden. With it docked, the toggle and Back / Forward sit in the sidebar's top band (SidebarBand). */}
      {sidebarHere ? null : <TrafficInset />}
      {sidebarHere ? null : <SidebarToggle />}
      {/* ticket 456: the sidebar row is the one New chat control; this one shows only while the sidebar is hidden. In a project's own window it says which project. */}
      {sidebarShown ? null : <span ref={useHeaderSlot.getState().setNavEl} data-testid="topbar-nav" className="flex shrink-0 items-center" />}
      {/* Ticket 1183 (R3-27): with the sidebar hidden the bar is toggle, title, CLI, one status, … and the panel. New chat is in the … menu (⌘N still works). Project tabs stay so a window with several projects can switch. */}
      {/* ticket 1259 (owner issue 5): the sidebar already lists the open projects, so with it (or its rail) on screen the header names only the
          project in front, as one switcher button (⌘1–9 and the project palette switch too). The tabs show only while the sidebar is closed. */}
      {/* ticket 1207: the strip never shrinks below its "N more" button (it overflowed under the chat title when the header was full). */}
      {/* Owner (21 Nov, reference: the sidebar hidden): the header keeps the toggle, Back / Forward and the title; no project tabs squeezed into it. Projects stay one key away (⌘1–9, the palette). */}
      {!sidebarHere ? null : crumb ? (
        <Tooltip label={crumb.path} className="min-w-0 max-w-1/3 shrink">
          {/* The project is plain tertiary words, a slash and then the chat title: no icon, no box (it still opens the project switcher). */}
          <Button variant="quiet" size="sm" data-testid="topbar-project" aria-label={TOP_BAR.copy.projectCrumb(projectLabel(crumb))}
            onClick={() => actions.setPaletteOpen(true, 'projects')} className="app-no-drag min-w-0 max-w-full text-subtle-foreground hover:text-foreground">
            <Truncate text={projectLabel(crumb)} />
          </Button>
        </Tooltip>
      ) : null}
      {/* ticket 1183 (R2-04): tabs or the one-project name, never both. After either, the chat title follows. */}
      {sidebarHere && claimed && crumb ? <span aria-hidden className="type-ui shrink-0 text-subtle-foreground">/</span> : null}
      {/* Pages without a chat name themselves here; a chat draws its own header into the slot. */}
      {!claimed && TOP_BAR.viewTitle[view] ? <span data-testid="topbar-title" className="min-w-0 shrink truncate pl-1 card-title">{TOP_BAR.viewTitle[view]}</span> : null}
      <div ref={useHeaderSlot.getState().setEl} data-testid="topbar-chat" className="flex min-w-0 flex-1 items-center overflow-hidden" />
      {/* ticket 626: the usage strip when the person put it in the top bar (Settings ▸ General ▸ Usage strip). */}
      <UsageStrip place="topbar" />
      <LockToggle />
      {/* R3-27: search stays on ⌘K and in the page menu. A second icon in the bar pushed the header past 7 items. */}
      {/* Needs you lives in the sidebar group and the Inbox only; the Dock badge and the window title carry the count. */}
      {/* The sidebar footer carries the update state; with the sidebar hidden this pill keeps a ready update visible. */}
      {sidebarHere ? null : <span className="mx-1 flex"><UpdatePill compact={compact} /></span>}
      {/* ticket 1259 (header): the right zone is the four panel buttons (the one in front selected), then ⋯. They open beside a chat,
          so a page (Inbox, Projects, Activity, Settings) has none. The generic panel toggle left the bar: each button toggles its own tab,
          and ⌘J and View ▸ Toggle Right Panel still toggle the panel. */}
      {/* ticket 1273: with chats side by side each chat has its own pane buttons in its header. */}
      {chatView && !groupsOn ? <PanelToggles /> : null}
      {/* The chat's ⋯ menu draws here (SessionHeader portals into this slot), so ⋯ is always the last control. */}
      <HostChip compact={compact} />
      <span ref={useHeaderSlot.getState().setMoreEl} data-testid="topbar-more-slot" className="flex shrink-0 items-center empty:hidden" />
      {claimed ? null : (
        <DropdownMenu label="More" align="end" entries={menuOpen ? buildEntries() : []} anchorRef={menuAnchor} open={menuOpen}
          onOpenChange={(o) => { if (o) void actions.refreshWindowLocks().catch(() => {}); setMenuOpen(o); }}
          trigger={(p) => (
            <Tooltip label={TOP_BAR.copy.moreMenu}><IconButton {...p} label={TOP_BAR.copy.moreMenu} data-testid="topbar-more" size="md" variant="quiet" className="app-no-drag"><Ellipsis /></IconButton></Tooltip>
          )} />
      )}
    </header>
  );
}
