import { ChevronDown, ArrowLeft, Ellipsis, Maximize2, Minimize2, PictureInPicture2, X } from 'lucide-react';
import { poppedElsewhere, selectActiveSessionId } from '../store/selectors';
import { ACTION_COPY, keysFor, PANEL_MENU } from '#config';
import { usePanelPopOut, useRegisterPopOut } from './panelPopOut';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { useElementWidth } from '../lib/useElementWidth';
import type { PanelTab } from '../host/rpc';
import { useActions, useIdx } from '../store/context';
import { useShell } from '../shell/AppShell';
import { Button, IconButton, Tabs, Tooltip } from '../ui';
import { DropdownMenu, type MenuEntry } from '../ui/DropdownMenu';
import { menuModel } from '../ui/menuModel';
import { useChatDetails } from '../details/detailsMemory';

/**
 * ticket 1247 (owner issue 3, DESIGN-V3 "Right panel"): the tabs are words, never a row of bare icons. A narrow panel keeps Changes, Files and
 * Browser (and the tab in front) in the row; the rest go under More, still named. r2: Opened (what you opened from the chat) is in the row only
 * while it is in front (an open from the chat brings it there, with a brief highlight); otherwise it waits under More.
 */
/**
 * ticket 1259 polish: what the row really measures. `tabs` = each tab's drawn width (from an invisible copy of the row), `chrome` = everything
 * else on the header line (padding, gaps, the ⋯ / maximize / close buttons), `more` = the More button. Without it the row falls back to an estimate.
 */
export interface TabMeasure { tabs: Partial<Record<PanelTab, number>>; /** The header's inner width less everything that is not a tab. */ room: number; more: number }

export function panelTabs(tab: PanelTab, headerW: number | null, measured?: TabMeasure | null, hasOpened = true): { shown: PanelTab[]; more: PanelTab[] } {
  const all = PANEL_MENU.tabOrder.filter((t) => t !== 'details' || tab === 'details') as PanelTab[];
  // ticket 1259 polish: Opened waits under More only when something was opened from the chat; an empty Opened adds no More button.
  const aside: PanelTab[] = tab === 'details' || !hasOpened ? [] : ['details'];
  if (headerW === null) return { shown: all, more: aside };
  const f = PANEL_MENU.fit;
  const width = (t: PanelTab): number => measured?.tabs[t] ?? PANEL_MENU.tabLabel[t].length * f.charPx + f.tabPadPx;
  if (measured) {
    // Everything fits: no More button at all (it is only drawn when something overflows; Opened waits there only when it exists).
    const total = all.reduce((n, t) => n + width(t), 0);
    if (aside.length === 0 && total <= measured.room) return { shown: all, more: [] };
  }
  let room = (measured ? measured.room - measured.more : headerW - f.chromePx) - width(tab);
  const keep = new Set<PanelTab>([tab]);
  for (const t of all) {
    if (t === tab) continue;
    if (width(t) > room) break;
    room -= width(t);
    keep.add(t);
  }
  return { shown: all.filter((t) => keep.has(t)), more: [...all.filter((t) => !keep.has(t)), ...aside] };
}

/** ticket 1247 r2: true for a moment after the panel switched to `watch` (the tab says "here it is" without moving anything). */
function useJustOpened(tab: PanelTab, watch: PanelTab): boolean {
  const [on, setOn] = useState(false);
  const prev = useRef(tab);
  useEffect(() => {
    const was = prev.current;
    prev.current = tab;
    if (tab !== watch || was === watch) return undefined;
    setOn(true);
    const t = window.setTimeout(() => setOn(false), PANEL_MENU.openedFlashMs);
    return () => window.clearTimeout(t);
  }, [tab, watch]);
  return on && tab === watch;
}

function PanelBack() {
  const actions = useActions();
  const live = useIdx((s) => {
    const id = selectActiveSessionId(s);
    const session = id ? s.sessions[id] : undefined;
    return session?.status === 'working';
  });
  return (
    <Button size="sm" variant="quiet" data-panel-back data-live={live || undefined} onClick={() => actions.closePanel()}>
      <ArrowLeft aria-hidden />{PANEL_MENU.backToChat}{live ? <span className="text-muted-foreground"> · Writing</span> : null}
    </Button>
  );
}

export function RightPanel({ views }: { views: Partial<Record<PanelTab, ReactNode>> }) {
  const tab = useIdx((s) => s.rightPanel.tab);
  const maximized = useIdx((s) => s.panelMaximized);
  const actions = useActions();
  // ticket 7: the Changes tab pops out from here (Terminal and Files pop their current tab / file out themselves).
  const projectId = useIdx((s) => s.activeProjectId);
  const sessionId = useIdx(selectActiveSessionId);
  const diffPopped = useIdx((s) => (s.activeProjectId ? poppedElsewhere(s, { kind: 'diff', projectId: s.activeProjectId, ref: {} }) !== null : false));
  const flash = useJustOpened(tab, 'details');
  const { panelReplaces } = useShell();
  const header = useRef<HTMLDivElement>(null);
  const headerW = useElementWidth(header);
  useRegisterPopOut('diff', projectId && !diffPopped ? () => void actions.popOut({ kind: 'diff', projectId, ref: sessionId ? { sessionId } : {} }) : null);
  const popOut = usePanelPopOut((s) => s.byTab[tab]);
  const menu: MenuEntry[] = menuModel([
    { kind: 'item', id: 'pop-out', label: ACTION_COPY.popOut, icon: PictureInPicture2, description: PANEL_MENU.popOutWhat[tab], disabled: !popOut, onSelect: () => popOut?.() },
    { kind: 'separator', id: 'sep-window' },
    { kind: 'item', id: 'maximize', label: maximized ? PANEL_MENU.restore : PANEL_MENU.maximize, icon: maximized ? Minimize2 : Maximize2, keys: keysFor('panel.maximize'), onSelect: () => actions.toggleMaximizePanel() },
    { kind: 'item', id: 'close', label: PANEL_MENU.close, icon: X, keys: keysFor('panel.toggle'), onSelect: () => actions.closePanel() },
  ]);
  // ticket 1259 polish: the tab row is fitted from measured widths (an invisible copy of the full row and the real header buttons), never
  // from label length, so the default panel shows all five tabs and More appears only when a narrower panel truly runs out of room.
  const measureRow = useRef<HTMLDivElement>(null);
  const tail = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState<TabMeasure | null>(null);
  useLayoutEffect(() => {
    const row = measureRow.current;
    const end = tail.current;
    const head = header.current;
    if (!row || !end || !head) return undefined;
    const read = (): void => {
      const tabs: Partial<Record<PanelTab, number>> = {};
      const list = row.querySelector<HTMLElement>('[role=tablist]');
      const between = list ? Number.parseFloat(getComputedStyle(list).columnGap) || 0 : 0;
      for (const el of row.querySelectorAll<HTMLElement>('[data-measure-tab]')) tabs[el.dataset.measureTab as PanelTab] = Math.ceil(el.getBoundingClientRect().width + between);
      const moreBtn = row.querySelector<HTMLElement>('[data-measure-more]');
      const cs = getComputedStyle(head);
      const gap = Number.parseFloat(cs.columnGap) || 0;
      const pad = (Number.parseFloat(cs.paddingLeft) || 0) + (Number.parseFloat(cs.paddingRight) || 0);
      const back = head.querySelector<HTMLElement>('[data-panel-back]');
      const chrome = end.getBoundingClientRect().width + pad + gap * 2 + (back ? back.getBoundingClientRect().width + gap : 0);
      const next: TabMeasure = { tabs, room: Math.floor(head.getBoundingClientRect().width - chrome), more: Math.ceil((moreBtn?.getBoundingClientRect().width ?? 0) + gap) };
      // Not laid out (a hidden window, a test DOM): keep the estimate rather than fit against zeros.
      if (Object.keys(tabs).length === 0 || Object.values(tabs).some((w) => !w || w <= between) || head.getBoundingClientRect().width <= 0) { setMeasured(null); return; }
      setMeasured((prev) => (prev && JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(read);
    ro.observe(head);
    ro.observe(row);
    ro.observe(end);
    return () => ro.disconnect();
  }, [panelReplaces, maximized]);
  const openedNow = useChatDetails(sessionId ?? null);
  const hasOpened = openedNow.pinned.length > 0 || openedNow.preview !== null;
  const { shown, more } = panelTabs(tab, headerW, measured, hasOpened);
  // ticket 1247 r2: a docked panel runs the window's full height, so its tab row is the window's header line there: draggable where nothing is.
  const docked = !panelReplaces && !maximized;
  const label = (t: PanelTab): string => PANEL_MENU.tabLabel[t];
  return (
    <>
      {/* ticket 59, 1247 r2: the header's height (44), so the panel's tab row and the chat's header share one line across the window. */}
      <div ref={header} data-panel-header className={cn('relative flex h-topbar shrink-0 items-center gap-1 border-b border-border px-2 [&_button]:app-no-drag [&_[role=tablist]]:app-no-drag', docked && 'app-drag')}>
        {/* R2-64: the window is too narrow for chat and panel side by side, so the panel took the chat's place; this is the way back (same as Close, named for where it goes). */}
        {panelReplaces && !maximized ? <PanelBack /> : null}
        <Tabs label="Panel" variant="underline" idBase="panel" items={shown.map((t) => ({ value: t, label: label(t), testId: `panel-tab-${t}`, ...(t === 'details' && flash ? { className: 'rounded-md bg-accent-surface transition-base', attrs: { 'data-just-opened': '' } } : { className: 'transition-base' }) }))} value={tab} onValueChange={(t) => actions.openPanel(t)} className="h-full" />
        {more.length > 0 ? (
          <DropdownMenu label={PANEL_MENU.moreTabsLabel} openOn="first"
            entries={more.map((t) => ({ kind: 'item' as const, id: t, label: label(t), onSelect: () => actions.openPanel(t) }))}
            trigger={(p) => <Button {...p} size="sm" variant="quiet" data-panel-more>{PANEL_MENU.moreTabs}<ChevronDown aria-hidden /></Button>} />
        ) : null}
        <div className="min-w-0 flex-1" />
        {/* The invisible copy of the full row the fit is measured from (same tab classes; never focusable, never read out). */}
        <div ref={measureRow} aria-hidden inert className="pointer-events-none invisible absolute left-0 top-0 flex h-0 items-center gap-1 overflow-hidden whitespace-nowrap">
          <Tabs label="Panel measure" variant="underline" idBase="panel-measure" items={PANEL_MENU.tabOrder.map((t) => ({ value: t, label: label(t), attrs: { 'data-measure-tab': t }, className: 'transition-base' }))} value={tab} onValueChange={() => undefined} />
          <Button size="sm" variant="quiet" tabIndex={-1} data-measure-more>{PANEL_MENU.moreTabs}<ChevronDown aria-hidden /></Button>
        </div>
        <div ref={tail} className="flex shrink-0 items-center gap-1">
        {/* ticket 565: Pop out lives in this menu, never as a header button (a stray click opened a window). */}
        <DropdownMenu label={PANEL_MENU.label} entries={menu} openOn="first" descriptions="tooltip" align="end"
          trigger={(p) => <Tooltip label={PANEL_MENU.label}><IconButton {...p} label={PANEL_MENU.label} size="sm" variant="quiet" data-panel-menu><Ellipsis /></IconButton></Tooltip>} />
        {panelReplaces && !maximized ? null : (
          <Tooltip label={maximized ? PANEL_MENU.restore : PANEL_MENU.maximize} keys={keysFor('panel.maximize')}>
            <IconButton label={maximized ? PANEL_MENU.restore : PANEL_MENU.maximize} size="sm" variant="quiet" onClick={() => actions.toggleMaximizePanel()}>
              {maximized ? <Minimize2 /> : <Maximize2 />}
            </IconButton>
          </Tooltip>
        )}
        <Tooltip label={PANEL_MENU.close} keys={keysFor('panel.toggle')}>
          <IconButton label={PANEL_MENU.close} size="sm" variant="quiet" onClick={() => actions.closePanel()}><X /></IconButton>
        </Tooltip>
        </div>
      </div>
      <div key={tab} role="tabpanel" id={`panel-panel-${tab}`} aria-labelledby={`panel-tab-${tab}`} className="tab-in flex min-h-0 flex-1 flex-col">
        {views[tab]}
      </div>
    </>
  );
}
