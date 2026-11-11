import { GLOSSARY, keysFor, LAYOUT, NEEDS_YOU, SIDEBAR_NAV, shortcutInfo, TOP_BAR } from '#config';
import { cn } from '../lib/cn';
import { useNarrowerThan } from '../lib/useElementWidth';
import { TILES } from '@idx/protocol/config-tiles';
import { ChevronRight, Coffee, Ellipsis, LayoutGrid, MessageSquarePlus, PanelLeft, PanelRight, Plus, Search } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useNeedsYouCount } from '../store/attention';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { focusedProjectId, isQuickChat, projectLabel } from '../store/selectors';
import { Button, DropdownMenu, IconButton, type MenuEntry, StatusGlyph, Tooltip, Truncate, useEnterMotion } from '../ui';
import { selectPanelFolded } from '../panel/PanelRail';
import { useShell } from './AppShell';
import { useHeaderSlot } from './headerSlot';
import { useKeepAwake } from './KeepAwakeNote';
import { PlaceIcon } from './PlaceIcon';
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
  const { wide, overlayOpen, setOverlayOpen } = useShell();
  return (
    <Tooltip label="Toggle sidebar" keys={keysFor('sidebar.toggle')}>
      <IconButton label="Toggle sidebar" size="sm" variant="quiet" className="app-no-drag"
        onClick={() => (wide ? actions.toggleSidebar() : setOverlayOpen(!overlayOpen))}>
        <PanelLeft />
      </IconButton>
    </Tooltip>
  );
}

/** ticket 1176 (W2): the docked sidebar's top band: the window buttons' inset, then the sidebar toggle and Back / Forward (28 px buttons, 4 px apart). */
export function SidebarBand({ exiting = false }: { exiting?: boolean }) {
  return (
    <div className="app-drag flex h-topbar shrink-0 items-center gap-1 pr-2">
      <div aria-hidden className="w-traffic-inset shrink-0" />
      <SidebarToggle />
      {/* A band that is sliding out must not own the Back / Forward slot: the header's own slot has taken it. */}
      <span ref={exiting ? undefined : useHeaderSlot.getState().setNavEl} data-testid={exiting ? undefined : 'topbar-nav'} className="flex shrink-0 items-center" />
    </div>
  );
}

/**
 * ticket 1160: the one header row (44 px). Left to right: sidebar toggle, the project (tabs when two or more are open, else its name),
 * the page or chat title (the chat's own header draws into `topbar-chat`, see headerSlot.ts), the usage strip when placed here,
 * the more menu and the panel toggle. Search, "open a project", the tiles view, the window menu and the keep-awake note live in the
 * more menu; ⌘K and the other shortcuts are unchanged.
 */
export function TopBar({ strip }: { strip: ReactNode }) {
  const actions = useActions();
  const { wide } = useShell();
  const sidebarShown = useIdx((s) => wide && s.sidebarOpen);
  const store = useIdxStore();
  const focusedId = useIdx((s) => focusedProjectId(s));
  const ownName = useIdx((s) => { const id = focusedProjectId(s); return id ? projectLabel(s.projects[id]) : null; });
  // A quick chat's sandbox is named after its first prompt: no project name to show.
  const crumb = useIdx((s) => { const p = s.activeProjectId ? s.projects[s.activeProjectId] : undefined; return p && !p.archived && !isQuickChat(p) && s.view === 'chat' ? p : null; });
  const view = useIdx((s) => s.view);
  const tilesOn = view === 'tiles';
  const projectCount = useIdx((s) => s.windowProjectIds.length);
  // ticket 1181 (1b-10): the toggle shows when the panel is open (the selected fill), not only in its tooltip.
  const panelShown = useIdx((s) => s.rightPanel.open && !selectPanelFolded(s));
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
    { kind: 'item', id: 'app-open-project', label: TOP_BAR.copy.openProject, icon: Plus, keys: keysFor('project.quickSwitch'), onSelect: () => actions.setPaletteOpen(true, 'projects') },
    ...(projectCount > 1 || tilesOn ? [{ kind: 'item', id: 'app-tiles', label: tilesOn ? TILES.copy.toggleBack : TILES.copy.toggle, icon: LayoutGrid,
      onSelect: () => void (tilesOn ? (focusedId ? actions.openProject(focusedId) : store.setState({ view: 'chat' })) : store.setState({ view: 'tiles' })) } satisfies MenuEntry] : []),
    ...(windowEntries ? [{ kind: 'separator', id: 'app-sep-window' } satisfies MenuEntry, ...windowEntries()] : []),
    ...(awake ? [{ kind: 'separator', id: 'app-sep-awake' } satisfies MenuEntry, { kind: 'item', id: 'app-keep-awake', label: 'Keeping this Mac awake', description: awake.why, icon: Coffee, disabled: true, onSelect: () => undefined } satisfies MenuEntry] : []),
  ];
  // The chat's menu appends these rows while it draws into this bar (one more menu, not two).
  const latest = useRef(buildEntries);
  latest.current = buildEntries;
  const setAppEntries = useHeaderSlot((s) => s.setAppEntries);
  useEffect(() => { setAppEntries(() => latest.current()); return () => setAppEntries(null); }, [setAppEntries]);

  return (
    <header ref={bar} role="banner" data-compact={compact || undefined} data-scrolled={scrolled || undefined}
      className={cn('app-drag flex h-topbar shrink-0 items-center gap-1 border-b border-transparent bg-background pr-3 transition-quick data-scrolled:border-border', sidebarShown ? 'pl-4' : 'pl-0')}>
      {/* Traffic lights live over the sidebar; reserve their inset only when the sidebar is hidden. With it docked, the toggle and Back / Forward sit in the sidebar's top band (SidebarBand). */}
      {sidebarShown ? null : <div aria-hidden className="w-traffic-inset shrink-0" />}
      {sidebarShown ? null : <SidebarToggle />}
      {/* ticket 456: the sidebar row is the one New chat control; this one shows only while the sidebar is hidden. In a project's own window it says which project. */}
      {sidebarShown ? null : <span className="mr-2 flex"><HeaderNewChat ownName={ownName} compact={compact} /></span>}
      {sidebarShown ? null : <span ref={useHeaderSlot.getState().setNavEl} data-testid="topbar-nav" className="flex shrink-0 items-center" />}
      {/* Two or more open projects: the tab strip. One project: its name (a click opens the project switcher). */}
      {strip ? <div className="min-w-0 max-w-1/2 shrink">{strip}</div> : crumb ? (
        <Tooltip label={crumb.path} className="min-w-0 max-w-1/3 shrink">
          <Button variant="quiet" size="sm" data-testid="topbar-project" aria-label={TOP_BAR.copy.projectCrumb(projectLabel(crumb))}
            onClick={() => actions.setPaletteOpen(true, 'projects')} className="app-no-drag min-w-0 max-w-full">
            <PlaceIcon project={crumb} className="size-icon-sm shrink-0" />
            <Truncate text={projectLabel(crumb)} />
          </Button>
        </Tooltip>
      ) : null}
      {/* ticket 1176 (H8): one separator, in the tab mode too. */}
      {/* ticket 1183 (R2-04, RM-31): tabs OR a breadcrumb, never both fighting. After tabs the chat title follows an 8 px gap and a hairline (no floating chevron); the chevron is only the one-project breadcrumb. */}
      {claimed && crumb ? (strip ? <span aria-hidden data-testid="topbar-divider" className="mx-2 h-4 w-px shrink-0 bg-border" /> : <ChevronRight aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />) : null}
      {/* Pages without a chat name themselves here; a chat draws its own header into the slot. */}
      {!claimed && TOP_BAR.viewTitle[view] ? <span data-testid="topbar-title" className="min-w-0 shrink truncate pl-1 card-title">{TOP_BAR.viewTitle[view]}</span> : null}
      <div ref={useHeaderSlot.getState().setEl} data-testid="topbar-chat" className="flex min-w-40 flex-1 items-center" />
      {/* ticket 626: the usage strip when the person put it in the top bar (Settings ▸ General ▸ Usage strip). */}
      <UsageStrip place="topbar" />
      <LockToggle />
      {/* ticket 1163: the one visible way to search (the same as the palette key); the menu row stays. */}
      <Tooltip label={TOP_BAR.copy.search} keys={keysFor('palette')}>
        <IconButton label={TOP_BAR.copy.search} size="sm" variant="quiet" data-testid="topbar-search" className="app-no-drag" onClick={() => actions.setPaletteOpen(true)}>
          <Search />
        </IconButton>
      </Tooltip>
      {/* ticket 1163: how many chats need you, from the one Needs you list; hidden at 0; a click opens the Inbox. ticket 1183 (RM-23): only while the sidebar is hidden (its Inbox row carries the count). */}
      {sidebarShown ? null : <NeedsYouCount />}
      {/* The sidebar footer carries the update state; with the sidebar hidden this pill keeps a ready update visible. */}
      {sidebarShown ? null : <span className="mx-1 flex"><UpdatePill compact={compact} /></span>}
      {claimed ? null : (
        <DropdownMenu label="More" align="end" entries={menuOpen ? buildEntries() : []} anchorRef={menuAnchor} open={menuOpen}
          onOpenChange={(o) => { if (o) void actions.refreshWindowLocks().catch(() => {}); setMenuOpen(o); }}
          trigger={(p) => (
            <Tooltip label={TOP_BAR.copy.moreMenu}><IconButton {...p} label={TOP_BAR.copy.moreMenu} data-testid="topbar-more" size="sm" variant="quiet" className="app-no-drag"><Ellipsis /></IconButton></Tooltip>
          )} />
      )}
      <Tooltip label="Toggle right panel" keys={keysFor('panel.toggle')}>
        <IconButton label="Toggle right panel" size="sm" variant="quiet" className="app-no-drag" aria-pressed={panelShown} onClick={() => actions.togglePanel()}>
          <PanelRight />
        </IconButton>
      </Tooltip>
    </header>
  );
}

/** ticket 1163: the header's Needs you count ("3 need you"), left of the More menu. Same list as the sidebar group and the palette section. */
function NeedsYouCount() {
  const actions = useActions();
  const n = useNeedsYouCount();
  if (n === 0) return null;
  const inbox = shortcutInfo('inbox.go');
  return (
    <Tooltip label={inbox.label} keys={keysFor('inbox.go')}>
      <Button size="sm" variant="ghost" data-testid="needs-you-count" data-count={n} aria-label={`${NEEDS_YOU.count(n)}. ${inbox.label}`}
        className="app-no-drag mx-1 shrink-0 gap-1.5 text-attn-text" onClick={() => actions.openHome()}>
        <StatusGlyph kind="approval" label={NEEDS_YOU.label} />
        {/* ticket 1181 (1b-9): the label changes (1 needs you, 2 need you, 3 need you) without moving the pill's left edge: it is as wide as the widest, and the words cross-fade. */}
        <span className="inline-grid tabular-nums">
          <span aria-hidden className="invisible col-start-1 row-start-1">{NEEDS_YOU.count(9)}</span>
          <span key={n} className="col-start-1 row-start-1 animate-fade-fast text-left">{NEEDS_YOU.count(n)}</span>
        </span>
      </Button>
    </Tooltip>
  );
}

/**
 * ticket 456: the header's New chat button, shown only while the sidebar is hidden. ticket 1181 (1b-8): it fades in (fast 120, after the sidebar has started
 * to leave) instead of popping in and pushing the tabs; the tabs slide with the rest of the header (useFlipOnChange in AppShell).
 */
function HeaderNewChat({ ownName, compact }: { ownName: string | null; compact: boolean }) {
  const actions = useActions();
  const enter = useEnterMotion('animate-header-in');
  return (
    <Tooltip label={ownName ? SIDEBAR_NAV.copy.newChatNamed(ownName) : GLOSSARY.newChat + ', no project needed'} keys={keysFor('chat.new')}>
      <Button size="sm" variant="ghost" aria-label={ownName ? SIDEBAR_NAV.copy.newChatNamed(ownName) : GLOSSARY.newChat} data-topbar-new-chat className={cn('app-no-drag shrink-0 text-muted-foreground hover:text-foreground', enter)} onClick={() => void actions.newChat()}>
        <MessageSquarePlus aria-hidden />{compact ? null : 'New chat'}
      </Button>
    </Tooltip>
  );
}
