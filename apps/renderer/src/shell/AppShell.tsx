import { selectPanelOpen } from '../store/selectors';
import { DETAILS, LAYOUT, PANES, RENDERER } from '#config';
import { idealWorkspaceWidth, paneKey, usePaneStore } from '../panes/paneStore';
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useWindowSize } from '../lib/useWindowSize';
import { useActions, useIdx } from '../store/context';
import { markMotionSettled, ResizeHandle, useEnterMotion, useQuietOnChange } from '../ui';
import { motionIsQuiet, usePresence } from '../ui/presence';
import { useFlipOnChange } from '../lib/flip';
import { cn } from '../lib/cn';
import { writeBootLayout } from './BootSkeleton';
import { SidebarBand } from './TopBar';
import { StatusStrip } from './StatusStrip';
import { SidebarRail } from '../sidebar/SidebarRail';
import { useReadingFrame } from '../lib/readingFrame';
import { clamp, DEFAULT_SIZES, defaultPanelWidth, panelBounds, panelPlacement, sidebarBounds, sidebarDragValue, sidebarWidthFor } from './layout';

/** `panelReplaces`: the window is too narrow for chat and panel side by side, so the open panel takes the chat's place (R2-63/64). */
interface ShellCtx { wide: boolean; /** ticket 1183 (R2A2): under the wide breakpoint the sidebar is the icon rail (docked, 56 px); the full sidebar opens over the page. */ rail: boolean; overlayOpen: boolean; setOverlayOpen(o: boolean | ((o: boolean) => boolean)): void; panelReplaces: boolean }
const ShellContext = createContext<ShellCtx>({ wide: true, rail: false, overlayOpen: false, setOverlayOpen: () => {}, panelReplaces: false });
export const useShell = () => useContext(ShellContext);

export function AppShell({ topBar, sidebar, main, panel }: { topBar: ReactNode; sidebar: ReactNode; main: ReactNode; panel: ReactNode }) {
  // ticket 1183 (R2-22, UX-58): under LAYOUT.sidebar.narrowBelow (1100) the sidebar leaves the layout (the overlay behind its toggle) instead of staying 150-224 px wide with chat titles cut to 3-8 characters.
  const wide = useMediaQuery(`(min-width: ${LAYOUT.sidebar.narrowBelow}px)`);
  const sidebarOpen = useIdx((s) => s.sidebarOpen);
  // ticket 1273: with two or more chats side by side each chat group draws its own panes, so the window's panel steps aside.
  const groupsOn = usePaneStore((s) => s.groupsOn);
  const panelOpen = useIdx(selectPanelOpen) && !groupsOn;
  const maximized = useIdx((s) => s.panelMaximized && selectPanelOpen(s)) && !groupsOn;
  // ticket 1178 RP4: the panel leaves with the same 120 ms fade and 12 px slide it arrives with, not a cut.
  const { mounted: panelMounted, closing: panelClosing } = usePresence(panelOpen && !!panel, 'panel');
  const sizes = useIdx((s) => s.sizes);
  const actions = useActions();
  const { width: windowWidth } = useWindowSize();
  useReadingFrame();
  const [overlayOpen, setOverlayOpen] = useState(false);
  const { mounted: overlaySidebarMounted, closing: overlaySidebarClosing } = usePresence(!wide && overlayOpen, 'panel');
  useCloseOverlayOnNavigate(setOverlayOpen);
  // Swapping to / from Settings or across the wide breakpoint re-mounts surfaces that were already open: no replay.
  useQuietOnChange(useIdx((s) => s.view));
  useQuietOnChange(wide);
  // ticket 61: user-opened surfaces animate in; whatever the window restores at launch is simply there.
  useEffect(() => { const t = window.setTimeout(markMotionSettled, RENDERER.motionSettleMs); return () => window.clearTimeout(t); }, []);
  // Spec §9: the sidebar collapses under the `wide` breakpoint; its handle goes with it.
  // ticket 814: the sidebar stays docked in tiles too (the board starts after it and `planGrid` takes fewer columns when narrower);
  // it never floats over a tile, so the focused tile's name and controls stay visible.
  // ticket 1181 (1b-7): the sidebar leaves with a slide (base 180, standard) instead of a cut; the column it leaves snaps to full width at once.
  // ticket 1165: no sidebar to show (Settings under LAYOUT.settingsTopNavBelow puts its list at the top of the page) = no docked column.
  const sidebarWanted = wide && sidebarOpen && sidebar != null;
  const { mounted: sidebarMounted, closing: sidebarClosing } = usePresence(sidebarWanted, 'panel');
  const sidebarDocked = wide && sidebarMounted;
  // ticket 1183 (R2A2, R2-22): a narrow window keeps an icon rail (never nothing); the toggle, the rail's top button and the sidebar key open the full sidebar over the page.
  const rail = !wide && sidebar != null;
  const sidebarOpenSeen = useRef(sidebarOpen);
  useEffect(() => {
    if (sidebarOpenSeen.current === sidebarOpen) return;
    sidebarOpenSeen.current = sidebarOpen;
    if (!wide) setOverlayOpen((o) => !o);
  }, [sidebarOpen, wide]);
  const sb = sidebarBounds();
  const sidebarWidth = sidebarWidthFor(sizes.sidebar, windowWidth);
  // ticket 1181 (1b-12): the next launch's placeholder is drawn at this width (or without a sidebar).
  useEffect(() => { if (wide) writeBootLayout({ sidebarOpen, sidebar: sidebarWidth }); }, [wide, sidebarOpen, sidebarWidth]);
  const docked = sidebarWanted ? sidebarWidth : 0;
  // Details has its own minimum width (ticket 259); every tab docks beside the chat from `rightPanel.splitMinWindow` wide and replaces it under that (R2-63/64).
  const details = useIdx((s) => s.rightPanel.tab === 'details');
  const rawBounds = panelBounds(windowWidth, docked);
  const pb = details ? { min: Math.max(rawBounds.min, DETAILS.panelMinWidth), max: Math.max(rawBounds.max, DETAILS.panelMinWidth) } : rawBounds;
  // ticket 1265: an undragged workspace is as wide as its panes want (Details alone is a narrow strip; three columns take the room a 2560 window has).
  const paneLayout = useIdx(paneKey);
  const paneIdeal = usePaneStore((s) => idealWorkspaceWidth(s.get(paneLayout), rawBounds.max, PANES.colMin, PANES.colIdeal, PANES.infoIdeal, PANES.maxCols));
  const panelDefault = paneIdeal === null ? defaultPanelWidth(windowWidth, docked) : clamp(paneIdeal, pb);
  const placement = panelPlacement(windowWidth, docked);
  useNarrowKeepsChat(placement, panelOpen && !!panel);
  const panelWidth = clamp(sizes.panel ?? panelDefault, pb);
  // ticket 1181 (1b-5..7): the width snaps once; whatever moved because of it (the chat column and its box, the header's left group) slides from
  // where it was by transform, with the same duration and curve as the surface that came or went. Nothing animates a width.
  const shellColumn = useRef<HTMLDivElement>(null);
  const panelReplaces = panelOpen && !!panel && placement === 'replace' && !maximized;
  const panelDocked = panelOpen && !!panel && placement === 'dock' && !maximized;
  const wideRef = useRef(wide);
  const wideChanged = wideRef.current !== wide;
  useEffect(() => { wideRef.current = wide; });
  const leaving = sidebarClosing || panelClosing;
  useFlipOnChange(`${sidebarWanted}|${panelDocked}`, () => [shellColumn.current], leaving ? { ms: 'slow', curve: 'standard' } : { ms: 'slow', curve: 'drawer' }, wideChanged || motionIsQuiet());
  const asideFullHeight = placement === 'dock' && !maximized;
  const aside = panelMounted && panel ? (
    <PanelAside placement={placement} maximized={maximized} width={panelWidth} closing={panelClosing}>
      {asideFullHeight ? (
        <ResizeHandle orientation="vertical" label="Resize panel" direction={-1}
          value={panelWidth} min={pb.min} max={pb.max} defaultValue={panelDefault}
          onChange={(v) => actions.resize('panel', v)} onDragChange={actions.setResizing}
          className="absolute inset-y-0 left-0 -translate-x-1/2" />
      ) : null}
      {panel}
    </PanelAside>
  ) : null;
  return (
    <ShellContext.Provider value={{ wide, rail, overlayOpen, setOverlayOpen, panelReplaces: placement === 'replace' }}>
      {/* The sidebar runs the full window height (its top bar-height strip is the traffic-light drag area);
          the top bar sits over the main column only. */}
      <div data-desk className="relative flex h-dvh max-h-dvh overflow-hidden bg-sidebar text-foreground">
        {sidebarDocked ? (
          <SidebarColumn width={sidebarWidth} closing={sidebarClosing}>
            {/* ticket 1176 (W2, W4): the sidebar's top band is the header's height and holds the window buttons' inset, the sidebar toggle and Back / Forward. The edge is the fill step alone in dark; light keeps the hairline. */}
            <div data-testid="sidebar-top-strip" data-sidebar-edge className="surface-grain shrink-0 border-r border-sidebar-border bg-sidebar"><SidebarBand exiting={sidebarClosing} /></div>
            <SidebarBody>{sidebar}</SidebarBody>
            <ResizeHandle orientation="vertical" label="Resize sidebar" direction={1}
              value={sidebarWidth} min={sb.min} max={sb.max} defaultValue={DEFAULT_SIZES.sidebar}
              onChange={(v) => actions.resize('sidebar', sidebarDragValue(v, sidebarWidth))} onReset={() => actions.resize('sidebar', DEFAULT_SIZES.sidebar)} onDragChange={actions.setResizing}
              className="app-no-drag absolute inset-y-0 right-0 translate-x-1/2" />
          </SidebarColumn>
        ) : null}
        {rail ? <SidebarRail onExpand={() => setOverlayOpen(!overlayOpen)} /> : null}
        <div ref={shellColumn} data-testid="shell-column" data-sheet className="flex min-h-0 min-w-0 flex-1 flex-col">
          {topBar}
          <div className="relative flex min-h-0 flex-1">
            {!wide && overlaySidebarMounted ? (
              <OverlaySidebar closing={overlaySidebarClosing}>{sidebar}</OverlaySidebar>
            ) : null}
            {/* Maximized panel, or a window too narrow for both: the chat stays mounted (scroll position, draft) but hidden; the panel's back control brings it back. */}
            <main hidden={(maximized && panel) || (panelReplaces && !panelClosing) ? true : undefined} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">{main}</main>
            {asideFullHeight ? null : aside}
          </div>
          {/* what waits, what runs and every account's limits, one thin line at the foot of the main area. */}
          <StatusStrip />
        </div>
        {/* ticket 1247 r2: a docked panel runs the full window height beside the column, so its tab row sits on the header line (44) like the sidebar's band. */}
        {asideFullHeight ? aside : null}
      </div>
    </ShellContext.Provider>
  );
}

/**
 * ticket 1274 (real-app sweep 18): a window too narrow for the chat and a pane side by side shows the chat. A panel that was open when the
 * window got that narrow (or at launch) is put away, not left covering the chat, and comes back when the window is wide again. Asking for a
 * pane while narrow still opens it in the chat's place, with its way back.
 */
function useNarrowKeepsChat(placement: 'dock' | 'replace', open: boolean) {
  const actions = useActions();
  const seen = useRef<'dock' | 'replace' | null>(null);
  const putAway = useRef(false);
  useEffect(() => {
    const was = seen.current;
    seen.current = placement;
    if (was === placement) return;
    if (placement === 'replace' && open) { putAway.current = true; actions.closePanel(); }
    else if (placement === 'dock' && putAway.current) { putAway.current = false; if (!open) actions.togglePanel(); }
  }, [placement, open, actions]);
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

/**
 * The docked sidebar: its width snaps once and the whole column slides by transform (in: slow 240 drawer, out: base 180 standard) so the page beside it
 * can slide the same distance (useFlipOnChange above). A leaving column is taken out of the flow (absolute, same width) and ignores input.
 */
function SidebarColumn({ width, closing, children }: { width: number; closing: boolean; children: ReactNode }) {
  const enter = useEnterMotion('animate-sidebar-in');
  return (
    <div data-testid="sidebar-column" data-closing={closing || undefined} inert={closing || undefined} aria-hidden={closing || undefined} style={{ width }}
      className={cn('flex shrink-0 flex-col', closing ? 'absolute inset-y-0 left-0 z-30 animate-sidebar-out' : 'relative', !closing && enter)}>
      {children}
    </div>
  );
}
function SidebarBody({ children }: { children: ReactNode }) {
  return <div className="flex min-h-0 flex-1">{children}</div>;
}
function OverlaySidebar({ closing, children }: { closing: boolean; children: ReactNode }) {
  const enter = useEnterMotion('animate-sidebar-in');
  return <div data-closing={closing || undefined} inert={closing || undefined} className={cn('absolute inset-y-0 left-0 z-40 flex w-72 shadow-dialog', closing ? 'animate-sidebar-out' : enter)}>{children}</div>;
}
/** The right panel: its width snaps once (one layout) and the whole panel slides in from the right edge by transform (240 drawer; out: 180 standard). Under the split width it fills the column instead. */
function PanelAside({ placement, maximized, width, closing, children }: { placement: 'dock' | 'replace'; maximized: boolean; width: number; closing: boolean; children: ReactNode }) {
  const enter = useEnterMotion('animate-panel-in');
  const fills = maximized || placement === 'replace';
  return (
    <aside aria-label="Panel" data-close-pane="panel" data-placement={placement} data-maximized={maximized} data-closing={closing || undefined} style={fills ? undefined : { width }}
      // ticket 1247 r2 (DESIGN-V3): a docked panel is the panel level (the sidebar's fill) with one hairline on its left edge; filling the column it is the page.
      className={cn('flex flex-col border-sidebar-border data-[closing]:pointer-events-none data-[closing]:animate-panel-out', enter, fills ? cn('bg-background', closing && !maximized ? 'absolute inset-0 z-30' : 'relative min-w-0 flex-1') : 'shrink-0 border-l bg-sidebar',
        // ticket 1181 (1b-6): a docked panel that is leaving is taken out of the flow at its own width, so the column beside it moves at once (and slides, see useFlipOnChange) while the panel slides out over it.
        !fills && (closing ? 'absolute inset-y-0 right-0 z-30' : 'relative'))}>
      {children}
    </aside>
  );
}
