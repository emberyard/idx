import { breakpoints } from '@idx/tokens';
import { DETAILS, PANEL_MENU, RENDERER } from '#config';
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useWindowSize } from '../lib/useWindowSize';
import { useActions, useIdx } from '../store/context';
import { markMotionSettled, ResizeHandle, useEnterMotion, useQuietOnChange } from '../ui';
import { usePresence } from '../ui/presence';
import { cn } from '../lib/cn';
import { PanelRail, selectPanelFolded } from '../panel/PanelRail';
import { SidebarBand } from './TopBar';
import { clamp, DEFAULT_SIZES, defaultPanelWidth, detailsPlacement, drawerWidth, overlayPanelWidth, panelBounds, panelPlacement, sidebarBounds, sidebarWidthFor } from './layout';

interface ShellCtx { wide: boolean; overlayOpen: boolean; setOverlayOpen(o: boolean): void }
const ShellContext = createContext<ShellCtx>({ wide: true, overlayOpen: false, setOverlayOpen: () => {} });
export const useShell = () => useContext(ShellContext);

export function AppShell({ topBar, sidebar, main, panel }: { topBar: ReactNode; sidebar: ReactNode; main: ReactNode; panel: ReactNode }) {
  const wide = useMediaQuery(`(min-width: ${breakpoints.wide}px)`);
  const sidebarOpen = useIdx((s) => s.sidebarOpen);
  const panelFolded = useIdx(selectPanelFolded);
  const panelOpen = useIdx((s) => s.rightPanel.open) && !panelFolded;
  const maximized = useIdx((s) => s.panelMaximized && s.rightPanel.open);
  // ticket 1178 RP4: the panel leaves with the same 120 ms fade and 12 px slide it arrives with, not a cut.
  const { mounted: panelMounted, closing: panelClosing } = usePresence(panelOpen && !!panel);
  const sizes = useIdx((s) => s.sizes);
  const actions = useActions();
  const { width: windowWidth } = useWindowSize();
  const [overlayOpen, setOverlayOpen] = useState(false);
  useCloseOverlayOnNavigate(setOverlayOpen);
  // Swapping to / from Settings or across the wide breakpoint re-mounts surfaces that were already open: no replay.
  useQuietOnChange(useIdx((s) => s.view));
  useQuietOnChange(wide);
  // ticket 61: user-opened surfaces animate in; whatever the window restores at launch is simply there.
  useEffect(() => { const t = window.setTimeout(markMotionSettled, RENDERER.motionSettleMs); return () => window.clearTimeout(t); }, []);
  // Spec §9: the sidebar collapses under the `wide` breakpoint; its handle goes with it.
  // ticket 814: the sidebar stays docked in tiles too (the board starts after it and `planGrid` takes fewer columns when narrower);
  // it never floats over a tile, so the focused tile's name and controls stay visible.
  const sidebarDocked = wide && sidebarOpen;
  const sb = sidebarBounds();
  const sidebarWidth = sidebarWidthFor(sizes.sidebar, windowWidth);
  const docked = sidebarDocked ? sidebarWidth : 0;
  // ticket 259: Details has its own width rules (never docked under DETAILS.panelMinWidth; a drawer with a scrim when it does not fit).
  const details = useIdx((s) => s.rightPanel.tab === 'details');
  const rawBounds = panelBounds(windowWidth, docked);
  const pb = details ? { min: Math.max(rawBounds.min, DETAILS.panelMinWidth), max: Math.max(rawBounds.max, DETAILS.panelMinWidth) } : rawBounds;
  const panelDefault = defaultPanelWidth(windowWidth, docked);
  // too narrow for chat + panel side by side → the panel floats over the chat instead of squeezing it.
  const placement: 'dock' | 'overlay' | 'drawer' = details ? detailsPlacement(windowWidth, docked) : panelPlacement(windowWidth, docked);
  const panelWidth = placement === 'dock' ? clamp(sizes.panel ?? panelDefault, pb)
    : placement === 'drawer' ? drawerWidth(sizes.panel ?? panelDefault, windowWidth)
    : overlayPanelWidth(sizes.panel ?? panelDefault, windowWidth - docked);
  return (
    <ShellContext.Provider value={{ wide, overlayOpen, setOverlayOpen }}>
      {/* The sidebar runs the full window height (its top bar-height strip is the traffic-light drag area);
          the top bar sits over the main column only. */}
      <div className="relative flex h-dvh max-h-dvh overflow-hidden bg-background text-foreground">
        {sidebarDocked ? (
          <div data-testid="sidebar-column" className="relative flex shrink-0 flex-col" style={{ width: sidebarWidth }}>
            {/* ticket 1176 (W2, W4): the sidebar's top band is the header's height and holds the window buttons' inset, the sidebar toggle and Back / Forward. The edge is the fill step alone in dark; light keeps the hairline. */}
            <div data-testid="sidebar-top-strip" data-sidebar-edge className="surface-grain shrink-0 border-r border-sidebar-border bg-sidebar"><SidebarBand /></div>
            <SidebarBody>{sidebar}</SidebarBody>
            <ResizeHandle orientation="vertical" label="Resize sidebar" direction={1}
              value={sidebarWidth} min={sb.min} max={sb.max} defaultValue={DEFAULT_SIZES.sidebar}
              onChange={(v) => actions.resize('sidebar', v)} onDragChange={actions.setResizing}
              className="app-no-drag absolute inset-y-0 right-0 translate-x-1/2" />
          </div>
        ) : null}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {topBar}
          <div className="relative flex min-h-0 flex-1">
            {!wide && overlayOpen ? (
              <OverlaySidebar>{sidebar}</OverlaySidebar>
            ) : null}
            {/* Maximized panel: the chat stays mounted (scroll position, draft) but hidden. */}
            <main hidden={maximized && panel ? true : undefined} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">{main}</main>
            {/* ticket 926: a floating panel (overlay) dims the chat under it too, so the cut-off lines read as "behind", and a click there closes it. */}
            {panelMounted && panel && placement !== 'dock' && !maximized ? (
              <div data-testid="details-scrim" data-closing={panelClosing || undefined} aria-label={details ? DETAILS.copy.drawerScrim : PANEL_MENU.close} role="presentation" onMouseDown={() => actions.closePanel()} className="absolute inset-0 z-20 dialog-backdrop data-[closing]:pointer-events-none data-[closing]:animate-toast-out" />
            ) : null}
            {panelFolded && panel ? <PanelRail /> : null}
            {panelMounted && panel ? (
              <PanelAside placement={placement} maximized={maximized} width={panelWidth} closing={panelClosing}>
                {placement === 'dock' && !maximized ? (
                  <ResizeHandle orientation="vertical" label="Resize panel" direction={-1}
                    value={panelWidth} min={pb.min} max={pb.max} defaultValue={panelDefault}
                    onChange={(v) => actions.resize('panel', v)} onDragChange={actions.setResizing}
                    className="absolute inset-y-0 left-0 -translate-x-1/2" />
                ) : null}
                {panel}
              </PanelAside>
            ) : null}
          </div>
        </div>
      </div>
    </ShellContext.Provider>
  );
}

/**
 * A narrow window shows the sidebar (or the Settings list) as a drawer over the page. Picking a destination in it (a Settings
 * section, a chat, Back to chats) is the end of that drawer's job: leave it open and it covers the page it just opened
 * (the Rename / radio controls of Settings under the Settings list). Opening Settings from the drawer is the one exception:
 * the Settings list is then the thing to pick from, so it stays.
 */
function useCloseOverlayOnNavigate(setOverlayOpen: (o: boolean) => void) {
  const where = useIdx((s) => (s.view === 'settings' ? `settings:${s.settingsSection}` : `chat:${s.activeSessionByProject[s.activeProjectId ?? ''] ?? ''}`));
  const prev = useRef(where);
  useEffect(() => {
    const was = prev.current;
    prev.current = where;
    if (was === where || (!was.startsWith('settings:') && where.startsWith('settings:'))) return;
    setOverlayOpen(false);
  }, [where, setOverlayOpen]);
}

/** The docked sidebar's content eases in from its edge when the sidebar is shown (⌘B); the column itself snaps. */
function SidebarBody({ children }: { children: ReactNode }) {
  return <div className={cn('flex min-h-0 flex-1', useEnterMotion('animate-sidebar-in'))}>{children}</div>;
}
function OverlaySidebar({ children }: { children: ReactNode }) {
  return <div className={cn('absolute inset-y-0 left-0 z-40 flex w-sidebar shadow-dialog', useEnterMotion('animate-sidebar-in'))}>{children}</div>;
}
/** The right panel: its width snaps once (one layout), its content eases in from the right edge (transform + opacity). */
function PanelAside({ placement, maximized, width, closing, children }: { placement: 'dock' | 'overlay' | 'drawer'; maximized: boolean; width: number; closing: boolean; children: ReactNode }) {
  const enter = useEnterMotion('animate-panel-in');
  return (
    <aside aria-label="Panel" data-close-pane="panel" data-placement={placement} data-maximized={maximized} data-closing={closing || undefined} style={maximized ? undefined : { width }}
      className={cn('flex flex-col border-border bg-background data-[closing]:pointer-events-none data-[closing]:animate-panel-out', enter, maximized ? 'relative flex-1' : 'shrink-0 border-l',
        !maximized && (placement === 'dock' ? 'relative' : 'absolute inset-y-0 right-0 z-30 shadow-dialog'))}>
      {children}
    </aside>
  );
}
