import { breakpoints } from '@idx/tokens';
import { createContext, type ReactNode, useContext, useState } from 'react';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useWindowSize } from '../lib/useWindowSize';
import { useActions, useIdx } from '../store/context';
import { ResizeHandle } from '../ui';
import { cn } from '../lib/cn';
import { clamp, DEFAULT_SIZES, defaultPanelWidth, overlayPanelWidth, panelBounds, panelPlacement, sidebarBounds } from './layout';

interface ShellCtx { wide: boolean; overlayOpen: boolean; setOverlayOpen(o: boolean): void }
const ShellContext = createContext<ShellCtx>({ wide: true, overlayOpen: false, setOverlayOpen: () => {} });
export const useShell = () => useContext(ShellContext);

export function AppShell({ topBar, sidebar, main, panel }: { topBar: ReactNode; sidebar: ReactNode; main: ReactNode; panel: ReactNode }) {
  const wide = useMediaQuery(`(min-width: ${breakpoints.wide}px)`);
  const sidebarOpen = useIdx((s) => s.sidebarOpen);
  const panelOpen = useIdx((s) => s.rightPanel.open);
  const maximized = useIdx((s) => s.panelMaximized && s.rightPanel.open);
  const sizes = useIdx((s) => s.sizes);
  const actions = useActions();
  const { width: windowWidth } = useWindowSize();
  const [overlayOpen, setOverlayOpen] = useState(false);
  // Spec §9: the sidebar collapses under the `wide` breakpoint; its handle goes with it.
  const sidebarDocked = wide && sidebarOpen;
  const sb = sidebarBounds();
  const sidebarWidth = clamp(sizes.sidebar, sb);
  const docked = sidebarDocked ? sidebarWidth : 0;
  const pb = panelBounds(windowWidth, docked);
  const panelDefault = defaultPanelWidth(windowWidth, docked);
  // too narrow for chat + panel side by side → the panel floats over the chat instead of squeezing it.
  const placement = panelPlacement(windowWidth, docked);
  const panelWidth = placement === 'dock' ? clamp(sizes.panel ?? panelDefault, pb) : overlayPanelWidth(sizes.panel ?? panelDefault, windowWidth - docked);
  return (
    <ShellContext.Provider value={{ wide, overlayOpen, setOverlayOpen }}>
      {/* The sidebar runs the full window height (its top bar-height strip is the traffic-light drag area);
          the top bar sits over the main column only. */}
      <div className="relative flex h-full bg-background text-foreground">
        {sidebarDocked ? (
          <div data-testid="sidebar-column" className="relative flex shrink-0 flex-col" style={{ width: sidebarWidth }}>
            <div aria-hidden className="app-drag surface-grain h-topbar shrink-0 border-r border-sidebar-border bg-sidebar" />
            <div className="flex min-h-0 flex-1">{sidebar}</div>
            <ResizeHandle orientation="vertical" label="Resize sidebar" direction={1}
              value={sidebarWidth} min={sb.min} max={sb.max} defaultValue={DEFAULT_SIZES.sidebar}
              onChange={(v) => actions.resize('sidebar', v)} onDragChange={actions.setResizing}
              className="app-no-drag absolute inset-y-0 right-0 translate-x-1/2" />
          </div>
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col">
          {topBar}
          <div className="relative flex min-h-0 flex-1">
            {!wide && overlayOpen ? (
              <div className="absolute inset-y-0 left-0 z-40 flex w-sidebar shadow-menu">{sidebar}</div>
            ) : null}
            {/* Maximized panel: the chat stays mounted (scroll position, draft) but hidden. */}
            <main hidden={maximized && panel ? true : undefined} className="flex min-w-0 flex-1 flex-col">{main}</main>
            {panelOpen && panel ? (
              <aside aria-label="Panel" data-placement={placement} data-maximized={maximized} style={maximized ? undefined : { width: panelWidth }}
                className={cn('flex flex-col border-border bg-background', maximized ? 'relative flex-1' : 'shrink-0 border-l',
                  !maximized && (placement === 'dock' ? 'relative' : 'absolute inset-y-0 right-0 z-30 shadow-menu'))}>
                {placement === 'dock' && !maximized ? (
                  <ResizeHandle orientation="vertical" label="Resize panel" direction={-1}
                    value={panelWidth} min={pb.min} max={pb.max} defaultValue={panelDefault}
                    onChange={(v) => actions.resize('panel', v)} onDragChange={actions.setResizing}
                    className="absolute inset-y-0 left-0 -translate-x-1/2" />
                ) : null}
                {panel}
              </aside>
            ) : null}
          </div>
        </div>
      </div>
    </ShellContext.Provider>
  );
}
