import { keysFor } from '#config';
import { cn } from '../lib/cn';
import { MessageSquarePlus, PanelLeft, PanelRight, Search } from 'lucide-react';
import type { ReactNode } from 'react';
import { useActions, useIdx } from '../store/context';
import { Button, IconButton, Kbd, Tooltip } from '../ui';
import { useShell } from './AppShell';

export function TopBar({ strip }: { strip: ReactNode }) {
  const actions = useActions();
  const { wide, overlayOpen, setOverlayOpen } = useShell();
  const sidebarShown = useIdx((s) => wide && s.sidebarOpen);
  return (
    <header role="banner" className={cn('app-drag flex h-topbar shrink-0 items-center gap-2 bg-background pr-3', sidebarShown && 'pl-2')}>
      {/* Traffic lights live over the sidebar; reserve their inset only when the sidebar is hidden. */}
      {sidebarShown ? null : <div aria-hidden className="w-traffic-inset shrink-0" />}
      <Tooltip label="Toggle sidebar" keys={keysFor('sidebar.toggle')}>
        <IconButton label="Toggle sidebar" size="sm" variant="ghost-muted" className="app-no-drag"
          onClick={() => (wide ? actions.toggleSidebar() : setOverlayOpen(!overlayOpen))}>
          <PanelLeft />
        </IconButton>
      </Tooltip>
      {/* The first-class path: a project-less chat (a sandbox made on the fly). */}
      <Tooltip label="New chat" keys={keysFor('chat.new')}>
        <Button size="sm" variant="ghost" className="app-no-drag" onClick={() => void actions.newChat()}>
          <MessageSquarePlus aria-hidden />New chat
        </Button>
      </Tooltip>
      <div className="min-w-0 flex-1">{strip}</div>
      <button type="button" aria-label="Search projects, sessions and commands" onClick={() => actions.setPaletteOpen(true)}
        className="app-no-drag inline-flex h-control-sm items-center gap-2 rounded-control border border-border px-2.5 text-sm text-muted-foreground transition-quick hover:bg-hover">
        <Search aria-hidden className="size-icon-sm" />
        <span>Search</span>
        <Kbd keys={keysFor('palette')} />
      </button>
      <Tooltip label="Toggle right panel" keys={keysFor('panel.toggle')}>
        <IconButton label="Toggle right panel" size="sm" variant="ghost-muted" className="app-no-drag" onClick={() => actions.togglePanel()}>
          <PanelRight />
        </IconButton>
      </Tooltip>
    </header>
  );
}
