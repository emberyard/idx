import { PanelLeft, PanelRight, Search } from 'lucide-react';
import type { ReactNode } from 'react';
import { useActions } from '../store/context';
import { IconButton, Kbd, Tooltip } from '../ui';
import { useShell } from './AppShell';

export function TopBar({ strip }: { strip: ReactNode }) {
  const actions = useActions();
  const { wide, overlayOpen, setOverlayOpen } = useShell();
  return (
    <header role="banner" className="app-drag flex h-topbar shrink-0 items-center gap-2 border-b border-border bg-background pr-3">
      <div aria-hidden className="w-traffic-inset shrink-0" />
      <Tooltip label="Toggle sidebar" keys="mod+b">
        <IconButton label="Toggle sidebar" size="sm" variant="ghost-muted" className="app-no-drag"
          onClick={() => (wide ? actions.toggleSidebar() : setOverlayOpen(!overlayOpen))}>
          <PanelLeft />
        </IconButton>
      </Tooltip>
      <div className="min-w-0 flex-1">{strip}</div>
      <button type="button" aria-label="Search projects, sessions and commands" onClick={() => actions.setPaletteOpen(true)}
        className="app-no-drag inline-flex h-control-sm items-center gap-2 rounded-control border border-border px-2.5 text-sm text-muted-foreground transition-quick hover:bg-hover">
        <Search aria-hidden className="size-icon-sm" />
        <span>Search</span>
        <Kbd keys="mod+k" />
      </button>
      <Tooltip label="Toggle right panel" keys="mod+j">
        <IconButton label="Toggle right panel" size="sm" variant="ghost-muted" className="app-no-drag" onClick={() => actions.togglePanel()}>
          <PanelRight />
        </IconButton>
      </Tooltip>
    </header>
  );
}
