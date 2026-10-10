import { breakpoints } from '@idx/tokens';
import { createContext, type ReactNode, useContext, useState } from 'react';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useIdx } from '../store/context';

interface ShellCtx { wide: boolean; overlayOpen: boolean; setOverlayOpen(o: boolean): void }
const ShellContext = createContext<ShellCtx>({ wide: true, overlayOpen: false, setOverlayOpen: () => {} });
export const useShell = () => useContext(ShellContext);

export function AppShell({ topBar, sidebar, main, panel }: { topBar: ReactNode; sidebar: ReactNode; main: ReactNode; panel: ReactNode }) {
  const wide = useMediaQuery(`(min-width: ${breakpoints.wide}px)`);
  const sidebarOpen = useIdx((s) => s.sidebarOpen);
  const panelOpen = useIdx((s) => s.rightPanel.open);
  const [overlayOpen, setOverlayOpen] = useState(false);
  return (
    <ShellContext.Provider value={{ wide, overlayOpen, setOverlayOpen }}>
      {/* The sidebar runs the full window height (its top bar-height strip is the traffic-light drag area);
          the top bar sits over the main column only. */}
      <div className="relative flex h-full bg-background text-foreground">
        {wide && sidebarOpen ? (
          <div className="flex w-sidebar min-w-sidebar-min shrink-0 flex-col">
            <div aria-hidden className="app-drag surface-grain h-topbar shrink-0 border-r border-sidebar-border bg-sidebar" />
            <div className="flex min-h-0 flex-1">{sidebar}</div>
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
              <aside aria-label="Panel" className="flex w-panel min-w-panel-min shrink-0 flex-col border-l border-border bg-background">
                {panel}
              </aside>
            ) : null}
          </div>
        </div>
      </div>
    </ShellContext.Provider>
  );
}
