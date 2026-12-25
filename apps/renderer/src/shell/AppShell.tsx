import { MASTER_CHAT } from '@idx/protocol/config-master';
import { focusedProjectId, selectPanelOpen } from '../store/selectors';
import { LAYOUT, PANES, RENDERER } from '#config';
import { paneKey, useDetailsWidth, usePaneStore } from '../panes/paneStore';
import { closePane, hasPane, openPane } from '../panes/paneLayout';
import { groupKinds } from '../panes/tiling';
import { createContext, type ReactNode, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useWindowSize } from '../lib/useWindowSize';
import { useActions, useIdx } from '../store/context';
import { openedByApp } from '../usage/UsageTimelineRecorder';
import { markMotionSettled, ResizeHandle, useEnterMotion, useQuietOnChange } from '../ui';
import { motionIsQuiet, usePresence } from '../ui/presence';
import { flipDeepRoots, useFlipOnChange, windowResizing } from '../lib/flip';
import { cn } from '../lib/cn';
import { writeBootLayout } from './BootSkeleton';
import { WindowChrome } from './TopBar';
import { SidebarRail } from '../sidebar/SidebarRail';
import { useReadingFrame } from '../lib/readingFrame';
import { clamp, DEFAULT_SIZES, detailsFit, detailsRoom, paneAreaBounds, panePlacement, sidebarBounds, sidebarDragValue, sidebarWidthFor, undraggedPaneWidth } from './layout';

/** `panelReplaces`: the window is too narrow for chat and panel side by side, so the open panel takes the chat's place (R2-63/64). */
interface ShellCtx { wide: boolean; /** ticket 1183 (R2A2): under the wide breakpoint the sidebar is the icon rail (docked, 56 px); the full sidebar opens over the page. */ rail: boolean; overlayOpen: boolean; setOverlayOpen(o: boolean | ((o: boolean) => boolean)): void; panelReplaces: boolean }
/**
 * ticket 1403: the Details column beside the chat gets its width and drag limit from the shell (which knows the room). Anywhere else (inside
 * the panel, or a chat group in a row of chats) there is no value: Details is drawn at the default width with no drag edge.
 */
export const DetailsFitContext = createContext<{ width: number; max: number } | null>(null);
export const useDetailsFit = (): { width: number; max: number } | null => useContext(DetailsFitContext);

const ShellContext = createContext<ShellCtx>({ wide: true, rail: false, overlayOpen: false, setOverlayOpen: () => {}, panelReplaces: false });
export const useShell = () => useContext(ShellContext);

export function AppShell({ topBar, sidebar, main, panel, details, overlay, side }: { topBar: ReactNode; sidebar: ReactNode; main: ReactNode; panel: ReactNode; /** ticket 1577: a page drawn over the content column (header and page; Settings). The sidebar beside it stays as it is; the header and page under it are inert. */ overlay?: ReactNode; /** Details: a fixed column between the chat and the panes. */ details?: ReactNode; /** ticket 1587: the Work column of a master chat, right of the chat (fixed width, only in a window wide enough). */ side?: ReactNode }) {
  // ticket 1183 (R2-22, UX-58): under LAYOUT.sidebar.narrowBelow (1100) the sidebar leaves the layout (the overlay behind its toggle) instead of staying 150-224 px wide with chat titles cut to 3-8 characters.
  const wide = useMediaQuery(`(min-width: ${LAYOUT.sidebar.narrowBelow}px)`);
  const sidebarOpen = useIdx((s) => s.sidebarOpen);
  // ticket 1273: with two or more chats side by side each chat group draws its own panes, so the window's panel steps aside.
  const groupsOn = usePaneStore((s) => s.groupsOn);
  const rightOpen = useIdx(selectPanelOpen) && !groupsOn;
  // The panes and Details are separate: Details is a column of the shell (when the window has room beside the chat), the panes are the groups.
  const paneLayout = useIdx(paneKey);
  const layoutHere = usePaneStore((s) => s.get(paneLayout));
  const askedTab = useIdx((s) => s.rightPanel.tab);
  const sizes = useIdx((s) => s.sizes);
  const { width: windowWidth } = useWindowSize();
  // ticket 1165: no sidebar to show (Settings under LAYOUT.settingsTopNavBelow puts its list at the top of the page) = no docked column.
  const sidebarWanted = wide && sidebarOpen && sidebar != null;
  const sidebarWidth = sidebarWidthFor(sizes.sidebar, windowWidth);
  const docked = sidebarWanted ? sidebarWidth : 0;
  // What stands left of the chat: the docked sidebar, or a narrow window's icon rail.
  const beside = docked || (!wide && sidebar != null ? LAYOUT.sidebar.railWidth : 0);
  const wantsGroups = groupKinds(layoutHere).length > 0 || askedTab !== 'info';
  const wantsDetails = hasPane(layoutHere, 'info') || askedTab === 'info';
  // ticket 1403: Details at the width the person dragged it to, kept inside the room beside the chat.
  const detailsDragged = useDetailsWidth();
  const detailsMax = Math.max(PANES.detailsMin, Math.min(PANES.detailsMax, detailsRoom(windowWidth, beside, rightOpen && wantsGroups)));
  const detailsW = detailsFit(detailsDragged, detailsMax);
  const placement = panePlacement(windowWidth, beside, rightOpen && wantsDetails && !!details, rightOpen && wantsGroups, detailsW);
  const maximizedNow = useIdx((s) => s.panelMaximized);
  const detailsOn = rightOpen && wantsDetails && !!details && placement === 'dock' && !maximizedNow;
  // A narrow window, or a maximized panel, has no column beside the chat: the panel carries Details too, so Details alone still has a place to show.
  const panelOpen = rightOpen && (wantsGroups || ((placement === 'replace' || maximizedNow) && wantsDetails));
  const maximized = useIdx((s) => s.panelMaximized && selectPanelOpen(s)) && !groupsOn;
  // ticket 1178 RP4: the panel leaves with the same 120 ms fade and 12 px slide it arrives with, not a cut.
  const { mounted: panelMounted, closing: panelClosing } = usePresence(panelOpen && !!panel, 'panel');
  const actions = useActions();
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
  // ticket 1181 (1b-12): the next launch's placeholder is drawn at this width (or without a sidebar).
  useEffect(() => { if (wide) writeBootLayout({ sidebarOpen, sidebar: sidebarWidth }); }, [wide, sidebarOpen, sidebarWidth]);
  // The panes' width: what the person dragged for this chat, else a share of the room beside the sidebar. The chat column keeps `PANES.chatMin`.
  const sideOn = !!side && windowWidth >= MASTER_CHAT.master.panel.minWindow && !maximizedNow && overlay == null;
  const detailsPx = (detailsOn ? detailsW : 0) + (sideOn ? MASTER_CHAT.master.panel.width : 0);
  const pb = paneAreaBounds(windowWidth, beside + detailsPx);
  const chatKey = paneLayout;
  const savedWidth = usePaneStore((st) => (chatKey ? st.sizes[chatKey]?.panel : undefined));
  // An undragged panel leaves the chat's text column its reading width when the window allows it; Files alone is as wide as its tree needs.
  const kinds = groupKinds(layoutHere);
  const onlyFiles = kinds.length > 0 ? kinds.length === 1 && kinds[0] === 'files' : askedTab === 'files';
  const filesWant = usePaneStore((st) => st.filesWant);
  const viewing = usePaneStore((st) => st.viewers > 0);
  const panelDefault = undraggedPaneWidth(windowWidth - beside, detailsPx, onlyFiles ? filesWant : null, pb, viewing);
  // ticket 1331: the rule asks "would the panes fit beside the chat?", whether or not they are open now. Asked of the open state alone,
  // putting the panel away made room (so it came back), which took the room away (so it left again): a loop that blanked the app.
  useNewestPaneWins({ open: rightOpen, wantsDetails: wantsDetails && !!details, wantsGroups, windowWidth, docked: beside, detailsW, key: paneLayout });
  useNarrowKeepsChat({
    placement: panePlacement(windowWidth, beside, wantsDetails && !!details, wantsGroups, detailsW), open: panelOpen || detailsOn, room: `${windowWidth}|${beside}`, key: paneLayout,
    canShedDetails: wantsDetails && !!details && wantsGroups && panePlacement(windowWidth, beside, false, true, detailsW) === 'dock',
    detailsFits: panePlacement(windowWidth, beside, true, wantsGroups, detailsW) === 'dock',
  });
  const panelWidth = clamp(savedWidth ?? sizes.panel ?? panelDefault, pb);
  // ticket 1181 (1b-5..7): the width snaps once; whatever moved because of it (the chat column and its box, the header's left group) slides from
  // where it was by transform, with the same duration and curve as the surface that came or went. Nothing animates a width.
  const shellColumn = useRef<HTMLDivElement>(null);
  // ticket 1581: the width of the window chrome, as one CSS variable for every row that must clear it (header, Settings).
  const desk = useRef<HTMLDivElement>(null);
  const chromeBox = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = chromeBox.current?.firstElementChild as HTMLElement | null | undefined;
    const set = (): void => { if (el && desk.current) { desk.current.style.setProperty('--chrome-w', `${el.offsetWidth}px`); } };
    set();
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const panelReplaces = panelOpen && !!panel && placement === 'replace' && !maximized;
  const panelDocked = panelOpen && !!panel && placement === 'dock' && !maximized;
  const wideRef = useRef(wide);
  const wideChanged = wideRef.current !== wide;
  useEffect(() => { wideRef.current = wide; });
  const leaving = panelClosing;
  // ticket 1581: the sidebar itself slides; the header keeps its title where it was, so the column does not slide with it.
  // ticket 2016: Details is a column of the shell, not the panel: it takes room from the chat the same way. A window resize that moves them snaps.
  const still = wideChanged || motionIsQuiet() || windowResizing();
  useFlipOnChange(`${panelDocked}|${detailsOn}`, () => [shellColumn.current, desk.current?.querySelector<HTMLElement>('aside[aria-label=Panel]')], leaving ? { ms: 'slow', curve: 'standard' } : { ms: 'slow', curve: 'drawer' }, still);
  // ticket 2016: with the sidebar what the page shows moves; the header's title stays put (ticket 1581).
  useFlipOnChange(`${sidebarWanted}`, () => flipDeepRoots(shellColumn.current), { ms: 'slow', curve: 'drawer' }, still);
  const asideFullHeight = placement === 'dock' && !maximized;
  const aside = panelMounted && panel ? (
    <PanelAside placement={placement} maximized={maximized} width={panelWidth} closing={panelClosing}>
      {asideFullHeight ? (
        <ResizeHandle orientation="vertical" label="Resize panel" direction={-1}
          value={panelWidth} min={pb.min} max={pb.max} defaultValue={panelDefault}
          onChange={(v) => { if (chatKey) usePaneStore.getState().setPanelWidth(chatKey, v); actions.resize('panel', v); }} onReset={() => { if (chatKey) usePaneStore.getState().setPanelWidth(chatKey, null); actions.resize('panel', panelDefault); }} onDragChange={actions.setResizing}
          className="absolute inset-y-0 left-0 -translate-x-1/2" />
      ) : null}
      {panel}
    </PanelAside>
  ) : null;
  return (
    <ShellContext.Provider value={{ wide, rail, overlayOpen, setOverlayOpen, panelReplaces: placement === 'replace' }}>
      {/* The sidebar runs the full window height (its top bar-height strip is the traffic-light drag area);
          the top bar sits over the main column only. */}
      <div ref={desk} data-desk className="relative flex h-dvh max-h-dvh overflow-hidden bg-sidebar text-foreground">
        {sidebarDocked ? (
          <SidebarColumn width={sidebarWidth} closing={sidebarClosing}>
            {/* ticket 1176 (W2, W4): the sidebar's top band is the header's height and holds the window buttons' inset, the sidebar toggle and Back / Forward. The edge is the fill step alone in dark; light keeps the hairline. */}
            <div data-testid="sidebar-top-strip" data-sidebar-edge className="app-drag traffic-row surface-grain flex shrink-0 items-center justify-end border-r border-sidebar-border bg-sidebar pr-2" />
            <SidebarBody>{sidebar}</SidebarBody>
            <ResizeHandle orientation="vertical" label="Resize sidebar" direction={1}
              value={sidebarWidth} min={sb.min} max={sb.max} defaultValue={DEFAULT_SIZES.sidebar}
              onChange={(v) => actions.resize('sidebar', sidebarDragValue(v, sidebarWidth))} onReset={() => actions.resize('sidebar', DEFAULT_SIZES.sidebar)} onDragChange={actions.setResizing}
              className="app-no-drag absolute inset-y-0 right-0 translate-x-1/2" />
          </SidebarColumn>
        ) : null}
        {rail ? <SidebarRail /> : null}
        {/* One work area: the chat, Details and the panes are ONE rounded sheet (radius on its four outer corners, one rim); between them only straight hairlines. */}
        <div data-sheet data-work-area className="flex min-h-0 min-w-0 flex-1">
        <div ref={shellColumn} data-testid="shell-column" className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <div className={cn('contents', overlay != null && 'invisible')} inert={overlay ? true : undefined}>{topBar}</div>
          <div className="relative flex min-h-0 flex-1">
            {!wide && overlaySidebarMounted ? (
              <OverlaySidebar closing={overlaySidebarClosing}>{sidebar}</OverlaySidebar>
            ) : null}
            {/* Maximized panel, or a window too narrow for both: the chat stays mounted (scroll position, draft) but hidden; the panel's back control brings it back. */}
            <main hidden={(maximized && panel) || (panelReplaces && !panelClosing) ? true : undefined} inert={overlay ? true : undefined} className={cn('flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden', overlay != null && 'invisible')}>{main}</main>
            {sideOn ? side : null}
            {asideFullHeight ? null : aside}
          </div>
          {overlay}
        </div>
        {detailsOn ? <DetailsFitContext.Provider value={{ width: detailsW, max: detailsMax }}>{details}</DetailsFitContext.Provider> : null}
        {/* ticket 1247 r2: a docked panel runs the full window height beside the column, so its header sits on the chat header's line. */}
        {asideFullHeight ? aside : null}
        </div>
        {/* ticket 1581: LAST in the document on purpose. The window's drag regions (the sidebar's top strip, the header) are resolved in document order and a later
            drag region wins over an earlier no-drag one, whatever the z-order: drawn first, this row's buttons were swallowed as a window drag in the real window. */}
        <div ref={chromeBox} className="contents"><WindowChrome /></div>
      </div>
    </ShellContext.Provider>
  );
}

/**
 * ticket 1614: opening Details beside a leftover pane (or a pane beside Details) must never swap the chat for a "Chat" bar when the window can show the chat
 * and ONE pane side by side. The pane asked for last wins; the older one is put away (closed in this chat's layout, reopenable from its button), so the
 * chat stays. When even the chat and the newest pane alone do not fit, nothing is closed: the panel still opens in the chat's place with its way back
 * (ticket 1352). Only a change of what is wanted counts as an ask; a window that gets narrower is `useNarrowKeepsChat`'s job.
 */
function useNewestPaneWins(a: { open: boolean; wantsDetails: boolean; wantsGroups: boolean; windowWidth: number; docked: number; detailsW: number; key: string | null }) {
  const actions = useActions();
  const was = useRef<{ details: boolean; groups: boolean } | null>(null);
  useEffect(() => {
    const before = was.current;
    was.current = { details: a.wantsDetails, groups: a.wantsGroups };
    if (!before || !a.open || !a.key || !a.wantsDetails || !a.wantsGroups) return;
    const detailsNew = !before.details;
    const groupsNew = !before.groups;
    if (detailsNew === groupsNew) return; // nothing new, or both at once: no way to tell which is older
    if (panePlacement(a.windowWidth, a.docked, true, true, a.detailsW) === 'dock') return; // both fit already
    const l = usePaneStore.getState().get(a.key);
    if (detailsNew) {
      if (panePlacement(a.windowWidth, a.docked, true, false, a.detailsW) !== 'dock') return;
      let next = l;
      for (const k of groupKinds(l)) next = closePane(next, k);
      usePaneStore.getState().set(a.key, next);
      actions.openPanel('info');
    } else {
      if (panePlacement(a.windowWidth, a.docked, false, true, a.detailsW) !== 'dock') return;
      usePaneStore.getState().set(a.key, closePane(l, 'info'));
    }
  }, [a.open, a.wantsDetails, a.wantsGroups, a.windowWidth, a.docked, a.detailsW, a.key, actions]);
}

/**
 * ticket 1274 (real-app sweep 18): a window too narrow for the chat and a pane side by side shows the chat. A panel that was open when the
 * window got that narrow (or at launch) is put away, not left covering the chat, and comes back when the window is wide again. Asking for a
 * pane while narrow still opens it in the chat's place, with its way back.
 * ticket 2006: when the panes alone still fit, only Details steps aside, and it comes back when there is room for both.
 */
function useNarrowKeepsChat(a: {
  /** Where the panes would go if they were open: it must not depend on whether they are. */ placement: 'dock' | 'replace'; open: boolean;
  /** The room beside the chat: window width and sidebar or rail. */ room: string; key: string | null; canShedDetails: boolean; detailsFits: boolean;
}) {
  const actions = useActions();
  const seen = useRef<{ placement: 'dock' | 'replace'; room: string } | null>(null);
  const putAway = useRef(false);
  const shed = useRef<string | null>(null);
  const { placement, open, room, key, canShedDetails, detailsFits } = a;
  useEffect(() => {
    const was = seen.current;
    seen.current = { placement, room };
    if (was?.placement === placement) return;
    // ticket 1352: only a change of room (the window or the sidebar) puts the panel away. Asking for one more pane also flips the placement; that is an ask,
    // never closing every pane while its button lights. ticket 1614 changed what the ask does: while the chat and the newest pane fit side by side,
    // `useNewestPaneWins` closes the older pane so the chat stays; only when even those two do not fit does it open in the chat's place with its way back.
    if (was && was.room === room) return;
    if (placement === 'replace' && open) {
      if (key && canShedDetails) {
        shed.current = key;
        const next = closePane(usePaneStore.getState().get(key), 'info');
        usePaneStore.getState().set(key, next);
        const first = groupKinds(next)[0];
        if (first) openedByApp(() => actions.openPanel(first));
      } else { putAway.current = true; actions.closePanel(); }
    } else if (placement === 'dock' && putAway.current) { putAway.current = false; if (!open) openedByApp(() => actions.togglePanel()); }
  }, [placement, open, room, key, canShedDetails, actions]);
  useEffect(() => {
    if (!key || shed.current !== key || !detailsFits || !open) return;
    shed.current = null;
    usePaneStore.getState().set(key, openPane(usePaneStore.getState().get(key), 'info', { cols: 1, rows: 1 }));
  }, [key, detailsFits, open, room]);
}

/**
 * A narrow window shows the sidebar as a drawer over the page. Picking a destination in it (Settings, a Settings section, a chat,
 * Back to chats) is the end of that drawer's job: leave it open and it covers the page it just opened. ticket 1577: the Settings list is
 * a column of the Settings page now (a Select at the top when narrow), so opening Settings from the drawer closes it like any other pick.
 */
function useCloseOverlayOnNavigate(setOverlayOpen: (o: boolean) => void) {
  const where = useIdx((s) => (s.view === 'settings' ? `settings:${s.settingsSection}` : `chat:${s.activeSessionByProject[s.activeProjectId ?? ''] ?? ''}`));
  const prev = useRef(where);
  useEffect(() => {
    const was = prev.current;
    prev.current = where;
    // ticket 1577: the Settings list is inside the page now, so opening Settings from the drawer ends the drawer's job like any other pick.
    if (was === where) return;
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
      className={cn('flex shrink-0 flex-col', closing ? 'absolute inset-y-0 left-0 layer-popup animate-sidebar-out' : 'relative', !closing && enter)}>
      {children}
    </div>
  );
}
function SidebarBody({ children }: { children: ReactNode }) {
  return <div className="flex min-h-0 flex-1">{children}</div>;
}
function OverlaySidebar({ closing, children }: { closing: boolean; children: ReactNode }) {
  const enter = useEnterMotion('animate-sidebar-in');
  return <div data-closing={closing || undefined} inert={closing || undefined} className={cn('absolute inset-y-0 left-0 layer-overlay flex w-72 shadow-dialog', closing ? 'animate-sidebar-out' : enter)}>{children}</div>;
}
/** The right panel: its width snaps once (one layout) and the whole panel slides in from the right edge by transform (240 drawer; out: 180 standard). Under the split width it fills the column instead. */
/** Esc on an expanded panel restores the split: not when a modifier is held, something inside already handled it, or the key is typed into a terminal. */
export function escRestores(e: { key: string; defaultPrevented: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; target: EventTarget | null }): boolean {
  if (e.key !== 'Escape' || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
  const el = e.target instanceof Element ? e.target : null;
  return !el?.closest('.xterm, [data-terminal-id], [contenteditable="true"]');
}

function PanelAside({ placement, maximized, width, closing, children }: { placement: 'dock' | 'replace'; maximized: boolean; width: number; closing: boolean; children: ReactNode }) {
  const enter = useEnterMotion('animate-panel-in');
  const actions = useActions();
  const fills = maximized || placement === 'replace';
  return (
    <aside aria-label="Panel" data-close-pane="panel" data-placement={placement} data-maximized={maximized} data-closing={closing || undefined} style={fills ? undefined : { width }}
      // An expanded panel: Esc brings the split back, unless something inside used the key (a menu, a field) or a terminal owns it (a TUI reads Esc).
      onKeyDown={maximized ? (e) => { if (escRestores(e)) { e.preventDefault(); actions.toggleMaximizePanel(); } } : undefined}
      // ticket 1247 r2 (DESIGN-V3): a docked panel is the panel level (the sidebar's fill) with one hairline on its left edge; filling the column it is the page.
      className={cn('flex flex-col data-[closing]:pointer-events-none data-[closing]:animate-panel-out', enter, fills ? cn('bg-background', closing && !maximized ? 'absolute inset-0 layer-popup' : 'relative min-w-0 flex-1') : 'shrink-0 border-l border-separator',
        // ticket 1181 (1b-6): a docked panel that is leaving is taken out of the flow at its own width, so the column beside it moves at once (and slides, see useFlipOnChange) while the panel slides out over it.
        !fills && (closing ? 'absolute inset-y-0 right-0 layer-popup' : 'relative'))}>
      {children}
    </aside>
  );
}
