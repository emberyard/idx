import { LAYOUT } from '#config';
import { breakpoints } from '@idx/tokens';
import { createContext, type ReactNode, useContext, useState } from 'react';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useWindowSize } from '../lib/useWindowSize';
import { useActions, useIdx } from '../store/context';
import { ResizeHandle } from '../ui';
import { clamp, DEFAULT_SIZES, panelBounds, sidebarBounds } from './layout';

interface ShellCtx { wide: boolean; overlayOpen: boolean; setOverlayOpen(o: boolean): void }
const ShellContext = createContext<ShellCtx>({ wide: true, overlayOpen: false, setOverlayOpen: () => {} });
export const useShell = () => useContext(ShellContext);

export function AppShell({ topBar, sidebar, main, panel }: { topBar: ReactNode; sidebar: ReactNode; main: ReactNode; panel: ReactNode }) {
  const wide = useMediaQuery(`(min-width: ${breakpoints.wide}px)`);
  const sidebarOpen = useIdx((s) => s.sidebarOpen);
  const panelOpen = useIdx((s) => s.rightPanel.open);
  const sizes = useIdx((s) => s.sizes);
  const actions = useActions();
  const { width: windowWidth } = useWindowSize();
  const [overlayOpen, setOverlayOpen] = useState(false);
  // Spec §9: the sidebar collapses under the `wide` breakpoint; its handle goes with it.
  const sidebarDocked = wide && sidebarOpen;
  const sb = sidebarBounds();
  const sidebarWidth = clamp(sizes.sidebar, sb);
  const pb = panelBounds(windowWidth, sidebarDocked ? sidebarWidth : 0);
  const panelWidth = clamp(sizes.panel, pb);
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
            <main className="flex min-w-0 flex-1 flex-col">{main}</main>
            {panelOpen && panel ? (
              <aside aria-label="Panel" className="relative flex shrink-0 flex-col border-l border-border bg-background" style={{ width: panelWidth }}>
                <ResizeHandle orientation="vertical" label="Resize panel" direction={-1}
                  value={panelWidth} min={pb.min} max={pb.max} defaultValue={LAYOUT.rightPanel.default}
                  onChange={(v) => actions.resize('panel', v)} onDragChange={actions.setResizing}
                  className="absolute inset-y-0 left-0 -translate-x-1/2" />
                {panel}
              </aside>
            ) : null}
          </div>
        </div>
      </div>
    </ShellContext.Provider>
  );
}
