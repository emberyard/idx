import { GLOSSARY, keysFor, LAYOUT, SIDEBAR_NAV } from '#config';
import { cn } from '../lib/cn';
import { formatShortcut } from '../lib/format';
import { useNarrowerThan } from '../lib/useElementWidth';
import { TILES } from '@idx/protocol/config-tiles';
import { LayoutGrid, MessageSquarePlus, PanelLeft, PanelRight, Search } from 'lucide-react';
import { useLab } from '../store/labs';
import { type ReactNode, useRef } from 'react';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { focusedProjectId, projectLabel } from '../store/selectors';
import { Button, IconButton, Kbd, Tooltip } from '../ui';
import { useShell } from './AppShell';
import { KeepAwakeNote } from './KeepAwakeNote';
import { UsageStrip } from '../usage/UsageStrip';
import { UpdatePill } from './UpdatePill';
import { LockToggle } from './WindowLock';
import { WindowMenuButton } from './WindowControls';

export function TopBar({ strip }: { strip: ReactNode }) {
  const actions = useActions();
  const { wide, overlayOpen, setOverlayOpen } = useShell();
  const sidebarShown = useIdx((s) => wide && s.sidebarOpen);
  const store = useIdxStore();
  const focusedId = useIdx((s) => focusedProjectId(s));
  const ownName = useIdx((s) => { const id = focusedProjectId(s); return id ? projectLabel(s.projects[id]) : null; });
  const tiles = useLab(TILES.labId);
  const tilesOn = useIdx((s) => s.view === 'tiles');
  const projectCount = useIdx((s) => s.windowProjectIds.length);
  const bar = useRef<HTMLElement>(null);
  // A very narrow bar keeps every control: the two labelled buttons drop their labels first.
  const compact = useNarrowerThan(bar, LAYOUT.topBarCompactMaxWidth);
  return (
    <header ref={bar} role="banner" data-compact={compact || undefined} className={cn('app-drag flex h-topbar shrink-0 items-center gap-2 bg-background pr-3', sidebarShown && 'pl-2')}>
      {/* Traffic lights live over the sidebar; reserve their inset only when the sidebar is hidden. */}
      {sidebarShown ? null : <div aria-hidden className="w-traffic-inset shrink-0" />}
      <Tooltip label="Toggle sidebar" keys={keysFor('sidebar.toggle')}>
        <IconButton label="Toggle sidebar" size="sm" variant="ghost-muted" className="app-no-drag"
          onClick={() => (wide ? actions.toggleSidebar() : setOverlayOpen(!overlayOpen))}>
          <PanelLeft />
        </IconButton>
      </Tooltip>
      {/* ticket 456: the sidebar row is the one New chat control; this one shows only while the sidebar is hidden. In a project's own window it says which project. */}
      {sidebarShown ? null : (
        <>
          <Tooltip label={ownName ? SIDEBAR_NAV.copy.newChatNamed(ownName) : GLOSSARY.newChat + ', no project needed'} keys={keysFor('chat.new')}>
            <Button size="sm" variant="ghost" aria-label={ownName ? SIDEBAR_NAV.copy.newChatNamed(ownName) : GLOSSARY.newChat} data-topbar-new-chat className="app-no-drag shrink-0 text-muted-foreground hover:text-foreground" onClick={() => void actions.newChat()}>
              <MessageSquarePlus aria-hidden />{compact ? null : 'New chat'}
            </Button>
          </Tooltip>
          {/* ticket 424: an action is not a tab: a hairline keeps New chat apart from the project tabs that follow it. */}
          {strip ? <div aria-hidden data-strip-divider className="h-4 w-px shrink-0 bg-border" /> : null}
        </>
      )}
      <div className="min-w-strip-min flex-1">{strip}</div>
      {/* Update pill: in a very narrow bar only its buttons show (the label stays as its accessible name). */}
      {/* ticket 626: the usage strip when the person put it in the top bar (Settings ▸ General ▸ Usage strip). */}
      <UsageStrip place="topbar" />
      {tiles.allows({ projectId: focusedId }) && (projectCount > 1 || tilesOn) ? (
        <Tooltip label={tilesOn ? TILES.copy.toggleBack : TILES.copy.toggle}>
          <IconButton label={tilesOn ? TILES.copy.toggleBack : TILES.copy.toggle} size="sm" variant="ghost-muted" aria-pressed={tilesOn} data-tiles-toggle className="app-no-drag"
            onClick={() => void (tilesOn ? (focusedId ? actions.openProject(focusedId) : store.setState({ view: 'chat' })) : store.setState({ view: 'tiles' }))}>
            <LayoutGrid />
          </IconButton>
        </Tooltip>
      ) : null}
      <KeepAwakeNote compact={compact} />
      <WindowMenuButton />
      <LockToggle />
      {/* The sidebar footer carries the update state; with the sidebar hidden this pill keeps a ready update visible. */}
      {sidebarShown ? null : <UpdatePill compact={compact} />}
      <button type="button" aria-label="Search projects, chats and commands" onClick={() => actions.setPaletteOpen(true)}
        title={compact ? `Search (${formatShortcut(keysFor('palette'))})` : undefined}
        className="app-no-drag inline-flex h-control-sm shrink-0 items-center gap-2 rounded-control border border-border px-2.5 text-sm text-muted-foreground transition-quick hover:bg-hover">
        <Search aria-hidden className="size-icon-sm" />
        {compact ? null : <><span>Search</span><Kbd keys={keysFor('palette')} /></>}
      </button>
      <Tooltip label="Toggle right panel" keys={keysFor('panel.toggle')}>
        <IconButton label="Toggle right panel" size="sm" variant="ghost-muted" className="app-no-drag" onClick={() => actions.togglePanel()}>
          <PanelRight />
        </IconButton>
      </Tooltip>
    </header>
  );
}
