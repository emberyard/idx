import { hintSwitch } from '../keys/hints';
import { keysFor, PROJECT_CLOSE, SIDEBAR_NAV, TAB_DRAG } from '#config';
import { liveReorder } from '../lib/liveReorder';
import { moveTab, sharedProjectOrder } from '../sidebar/projectOrder';
import { ChevronDown, Plus, X } from 'lucide-react';
import { type CSSProperties, type DragEvent, Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type WheelEvent } from 'react';
import { preload } from '../host/preload';
import { cn } from '../lib/cn';
import { useOpenInEntries } from '../lib/editor';
import { isContextMenuKey } from '../lib/dom';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { waitingChats, waitingCount } from '../store/needsYou';
import { glyphOfRisk, type RiskLevel, worstRisk } from '../chat/risk';
import { isProjectBusy, projectLabel, stripProjectIds } from '../store/selectors';
import { DropdownMenu, IconButton, type MenuEntry, StatusGlyph, Tooltip, Truncate, WaitingMark } from '../ui';
import { InlineEdit } from '../ui/InlineEdit';
import { TabOverflowMenu } from '../ui/TabOverflow';
import { indexFromPointer, PROJECT_MIME } from './drag';
import { PlaceIcon } from './PlaceIcon';
import { placeMenu, placeTargets } from './placeMenu';

export function ProjectStrip() {
  const ids = useIdx((s) => s.windowProjectIds);
  const projects = useIdx((s) => s.projects);
  const activeId = useIdx((s) => s.activeProjectId);
  const windowId = useIdx((s) => s.windowId);
  // ticket 383: the strip and the sidebar show one order (pinned first, then the window's manual order or the opening order).
  const sort = useIdx((s) => s.nav.projectSort);
  const manual = useIdx((s) => s.nav.order.projects);
  const ordered = useMemo(() => sharedProjectOrder(stripProjectIds(ids, projects), projects, { projectSort: sort, order: { projects: manual, chats: {} } }), [ids, projects, sort, manual]);
  const busy = useIdx((s) => ordered.map((id) => isProjectBusy(s, id)).join(','));
  // ticket 577: the tab's diamond carries the number of chats waiting on you (the shared selector, ticket 410).
  const waits = useIdx((s) => ordered.map((id) => waitingCount(s, [id])).join(','));
  // ticket 591: a tab's badge takes the shape of the most serious request waiting in that project (same helper as the sidebar rows).
  const risks = useIdx((s) => ordered.map((id) => worstRisk(waitingChats(s, [id]).flatMap((w) => w.requests)) ?? '').join(','));
  const actions = useActions();
  const openIn = useOpenInEntries();
  const store = useIdxStore();
  const tabs = useRef<Record<string, HTMLElement | null>>({});
  const menuAnchor = useRef<HTMLElement | null>(null);
  // ticket 600: the drag in progress (where it began, and whether it ever travelled past the click slop). A press that wobbled into a
  // 4 px drag fires dragstart/dragend and no click, so such a drag is treated as the click it was meant to be.
  const dragging = useRef<{ x: number; y: number; far: boolean } | null>(null);
  const noteDrag = (e: DragEvent) => {
    const d = dragging.current;
    if (!d || (e.screenX === 0 && e.screenY === 0)) return; // the last drag event of a drag reports 0,0
    if (Math.hypot(e.screenX - d.x, e.screenY - d.y) >= TAB_DRAG.clickSlopPx) d.far = true;
  };
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  // After an inline rename the tab takes focus back (keyboard users stay on the strip).
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    if (renaming || !refocus.current) return;
    tabs.current[refocus.current]?.focus();
    refocus.current = null;
  }, [renaming]);
  const busyList = busy.split(',');
  const waitsList = waits.split(',');
  const risksList = risks.split(',');
  const list = useRef<HTMLDivElement>(null);
  const orderedRef = useRef(ordered);
  orderedRef.current = ordered;
  const [fade, setFade] = useState<'none' | 'start' | 'end' | 'both'>('none');
  /** ticket 90: tabs scrolled (even partly) out of the strip, in strip order; they are listed in the "N more" menu. */
  const [hidden, setHidden] = useState<string[]>([]);

  // Each tab may ellipsize down to min(its full width, the `strip-tab-min` token); past that the strip scrolls.
  // Hidden overflow fades out on the side(s) that hold more tabs.
  const updateFade = useCallback(() => {
    const el = list.current;
    if (!el) return;
    const floor = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--idx-size-strip-tab-min')) || 0;
    for (const tab of el.querySelectorAll<HTMLElement>('[role=tab]')) {
      tab.style.removeProperty('--tab-min'); // measure free of the previous pin
      const label = tab.querySelector<HTMLElement>('[data-tab-label]');
      const natural = tab.getBoundingClientRect().width - (label?.clientWidth ?? 0) + (label?.scrollWidth ?? 0);
      if (natural > 0) tab.style.setProperty('--tab-min', `${Math.ceil(Math.min(natural, floor))}px`);
    }
    const start = el.scrollLeft > 1;
    const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setFade(start && end ? 'both' : start ? 'start' : end ? 'end' : 'none');
  }, []);
  useLayoutEffect(updateFade);
  // ticket 90: a tab is "hidden" when any part of it lies outside the strip's box (the scroller clips it). Measured at
  // most once per frame, on scroll / resize / tab-set changes, never from its own render: the "N more" button takes
  // strip width, so measuring after every render fed back into itself (React "maximum update depth", blank window).
  const hiddenFrame = useRef(0);
  const measureHidden = useCallback(() => {
    if (hiddenFrame.current) return;
    hiddenFrame.current = requestAnimationFrame(() => {
      hiddenFrame.current = 0;
      const el = list.current;
      if (!el) return;
      const box = el.getBoundingClientRect();
      const out: string[] = [];
      for (const pid of orderedRef.current) {
        const r = tabs.current[pid]?.getBoundingClientRect();
        if (r && r.width > 0 && (r.left < box.left - 1 || r.right > box.right + 1)) out.push(pid);
      }
      setHidden((prev) => (prev.length === out.length && prev.every((x, i) => x === out[i]) ? prev : out));
    });
  }, []);
  useEffect(() => () => { if (hiddenFrame.current) cancelAnimationFrame(hiddenFrame.current); }, []);
  const orderKey = ordered.join(',');
  useEffect(() => { measureHidden(); }, [orderKey, measureHidden]);
  useEffect(() => {
    const el = list.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    // ticket 82: when the window narrows, the tab in front stays in view (it used to scroll out to the right).
    const ro = new ResizeObserver(() => { updateFade(); measureHidden(); activeTab.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [updateFade, measureHidden]);
  // The active tab is always scrolled into view (opening a project, switching with ⌘1…9).
  const activeTab = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const el = activeId ? tabs.current[activeId] : null;
    // ticket 424: scroll the whole tab item (its ⌄ and × included) into view, so the raised tab in front is never cut at the strip's edge.
    activeTab.current = el?.closest<HTMLElement>('[data-strip-item]') ?? el ?? null;
    activeTab.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [activeId, ordered.length]);
  // A plain mouse wheel scrolls the strip sideways (trackpads already send horizontal deltas).
  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && el.scrollWidth > el.clientWidth) el.scrollLeft += e.deltaY;
  };

  // Cross-window drag is owned by main (it tracks the OS cursor): start → drop(index) on any
  // window's strip → end. An end with no drop tears the project off into a new window.
  const onDrop = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes(PROJECT_MIME)) return;
    e.preventDefault();
    // The pointer lands between visible tabs; main wants an index into the window's own project list.
    const rects = ordered.map((pid) => tabs.current[pid]?.getBoundingClientRect() ?? { left: 0, width: 0 });
    // ticket 415: a tab of this window lands exactly where the live reorder opened the gap; a tab from another window uses the pointer.
    const live = liveReorder.moved() ? liveReorder.result() : null;
    const at = live ? ('before' in live ? ordered.indexOf(live.before) : ordered.indexOf(live.after) + 1) : indexFromPointer(e.clientX, rects);
    const target = ordered[at];
    // ticket 383: a tab of this window dropped here is a reorder: the same move as the sidebar's, so both keep one order.
    const dragged = e.dataTransfer.getData(PROJECT_MIME);
    if (dragged && ordered.includes(dragged) && (dragging.current?.far ?? true)) moveTab(actions, ordered, projects, dragged, at);
    preload().drag.drop(target === undefined ? ids.length : ids.indexOf(target));
  };

  const activate = (id: string, i: number) => { if (id !== activeId) hintSwitch('project', i + 1); void actions.openProject(id); };
  const openMenu = async (projectId: string, el: HTMLElement) => {
    menuAnchor.current = el;
    setMenuFor(projectId);
    await actions.refreshWindowLocks().catch(() => {});
  };
  const menuProject = menuFor ? projects[menuFor] : undefined;
  // ticket 113: the same place menu as the sidebar and Home; the strip adds "Move to <window>" and Close (this window only).
  const entries: MenuEntry[] = menuProject
    ? placeMenu(menuProject, actions, {
        rename: () => setRenaming(menuProject.id),
        openIn,
        places: placeTargets(store.getState(), menuProject.id),
        close: () => actions.closeProject(menuProject.id),
      })
    : [];

  return (
    <div className="flex min-w-0 items-center gap-1">
      <div
        ref={list}
        role="tablist"
        aria-label="Projects"
        data-fade={fade === 'none' ? undefined : fade}
        onScroll={() => { updateFade(); measureHidden(); }}
        onWheel={onWheel}
        // The scroller clips overflow on both axes: a breathing inset (cancelled by the negative margin) keeps
        // a focused tab's ring whole.
        className="app-no-drag scrollbar-none edge-fade -m-1 flex min-w-0 items-center gap-1 overflow-x-auto p-1"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes(PROJECT_MIME)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
          }
        }}
        onDrop={onDrop}
      >
        {ordered.map((id, i) => {
          const p = projects[id];
          if (!p) return null;
          const b = busyList[i];
          const tabEl = (
            <button
            ref={(el) => { tabs.current[id] = el; }}
            type="button"
            role="tab"
            aria-selected={id === activeId}
            data-strip-tab={id}
            title={`${projectLabel(p)}. ${SIDEBAR_NAV.copy.tabsHint}`}
            draggable
            onClick={() => activate(id, i)}
            onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); actions.closeProject(id); } }}
            onContextMenu={(e) => { e.preventDefault(); void openMenu(id, e.currentTarget); }}
            onKeyDown={(e) => { if (isContextMenuKey(e)) { e.preventDefault(); void openMenu(id, e.currentTarget); } }}
            onDragStart={(e) => {
              dragging.current = { x: e.screenX, y: e.screenY, far: false };
              e.dataTransfer.setData(PROJECT_MIME, id);
              e.dataTransfer.effectAllowed = 'move';
              preload().drag.start(id);
              // ticket 415 / ticket 421: the other tabs glide aside (fast token) while this one is dragged (the browser's drag image is the lifted tab).
              liveReorder.begin({ items: () => [...(list.current?.querySelectorAll<HTMLElement>('[data-strip-item]') ?? [])], ids: (el) => el.dataset.stripItem ?? '', draggedId: id, axis: 'x', glide: 'fast' });
            }}
            onDrag={noteDrag}
            onDragEnd={(e) => {
              noteDrag(e);
              const d = dragging.current;
              dragging.current = null;
              preload().drag.end();
              if (d && !d.far) activate(id, i); // ticket 600: it never really moved: this was a click
            }}
            className={cn(
              // Tabs ellipsize down to `strip-tab-min`, then the strip scrolls; never a mid-word cut.
              'inline-flex h-control-sm min-w-(--tab-min) max-w-sidebar shrink items-center gap-1.5 rounded-control pl-2.5 text-sm font-medium transition-quick',
              // The tab in front ends where its ⌄ begins (no overlap, so its focus ring stays whole).
              // ticket 424: the surface (hover, and the raised tab in front) belongs to the whole tab item, × included, so the strip reads as even pills.
              // ticket 425: an inactive tab reserves no room for its ×; the × overlays the pill's right end on hover, so the label fades out under it.
              id === activeId ? 'pr-1.5 text-foreground-strong' : 'pr-2.5 text-muted-foreground hover:text-foreground group-hover/tab:[mask-image:linear-gradient(to_right,#000_calc(100%-var(--close-hit)),transparent_calc(100%-var(--close-hit)+0.5rem))]',
            )}
          >
            <PlaceIcon project={p} className="size-icon-sm shrink-0 text-muted-foreground" />
            <Truncate text={projectLabel(p)} data-tab-label />
            {b === 'needs_you' ? <WaitingMark count={Number(waitsList[i]) || 1} glyph={risksList[i] ? glyphOfRisk(risksList[i] as RiskLevel) : 'approval'} /> : null}
            {b === 'working' ? <StatusGlyph kind="working" label="Working" /> : null}
            {b === 'done' ? <StatusGlyph kind="done" label="Finished" /> : null}
          </button>
          );
          return (
            <Fragment key={id}>
            {renaming === id ? (
              <InlineEdit
                value={p.name}
                label="Rename project"
                className="w-menu-min"
                onDone={(name) => {
                  refocus.current = id;
                  setRenaming(null);
                  if (name) void actions.renameProject(id, name);
                }}
              />
            ) : (
            // Polish A: × replaces the leading icon on hover (no width change); middle-click closes too.
            // ticket 82: no min-w-0 here or on the front tab's span: their automatic minimum is the tab's own minimum
            // (strip-tab-min), so a crowded strip scrolls instead of letting tabs overlap each other and the +.
            <div role="presentation" data-strip-item={id} style={{ '--close-hit': `${PROJECT_CLOSE.hit}px` } as CSSProperties} className={cn('group/tab relative flex shrink items-center rounded-control transition-quick', id === activeId ? 'bg-tab-active shadow-xs ring-1 ring-border' : 'hover:bg-hover')}>
            {id === activeId ? (
            // The tab in front carries a visible menu (ticket 61): Open in new window, Rename, Reveal… (right-click still works).
            <span className="inline-flex shrink items-center rounded-control">
              {tabEl}
              <IconButton label={`${projectLabel(p)}: project actions`} size="xs" variant="ghost-muted" aria-haspopup="menu" aria-expanded={menuFor === id}
                className="mr-0.5 shrink-0" onClick={(e) => void openMenu(id, e.currentTarget.parentElement ?? e.currentTarget)}>
                <ChevronDown />
              </IconButton>
            </span>
            ) : tabEl}
            {/* ticket 415: Close sits at the far end, a clear gap (PROJECT_CLOSE.gap) away from the icon (the drag handle) and the tab menu, with a
                real hit target (PROJECT_CLOSE.hit). It shows on hover, keyboard focus and for the tab in front; the tab in front keeps its slot; an inactive tab
                overlays the × on its hover pill (ticket 425), so nothing shifts. Pointer only (tabIndex -1): keyboard users close from the tab's menu (context-menu key) or with ⌘W. */}
            <button type="button" tabIndex={-1} aria-label={`Close ${projectLabel(p)}`} title="Close project (chats keep running; Undo in the notice)" data-strip-close={id}
              style={id === activeId ? { width: PROJECT_CLOSE.hit, height: PROJECT_CLOSE.hit, marginLeft: PROJECT_CLOSE.gap } : { width: PROJECT_CLOSE.hit, height: PROJECT_CLOSE.hit }}
              onClick={(e) => { e.stopPropagation(); actions.closeProject(id); }}
              className={cn('inline-flex shrink-0 items-center justify-center rounded-md text-muted-foreground transition-quick hover:bg-hover hover:text-foreground [&_svg]:size-icon-sm',
                id === activeId ? 'visible' : 'invisible absolute right-0 top-1/2 -translate-y-1/2 group-hover/tab:visible focus-visible:visible')}>
              <X aria-hidden />
            </button>
            </div>
            )}
            </Fragment>
          );
        })}
      </div>
      {/* ticket 90: tabs out of view, one click away (and keyboard: a menu button, arrows, type-ahead). */}
      <TabOverflowMenu label="More project tabs" className="app-no-drag"
        tabs={hidden.flatMap((pid) => (projects[pid] ? [{ id: pid, label: projectLabel(projects[pid]) }] : []))}
        onSelect={(pid) => {
          tabs.current[pid]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
          void actions.openProject(pid);
        }} />
      {/* ticket 230: this + opens a PROJECT as a tab; chats are made with New chat (left) or the sidebar's New chat. */}
      <Tooltip label="Open a project as a tab" keys={keysFor('project.quickSwitch')}>
        <IconButton label="Open a project" size="sm" variant="ghost-muted" className="app-no-drag" onClick={() => actions.setPaletteOpen(true, 'projects')}>
          <Plus />
        </IconButton>
      </Tooltip>
      <DropdownMenu label="Project tab" entries={entries} anchorRef={menuAnchor} open={menuFor !== null} onOpenChange={(o) => !o && setMenuFor(null)} />
    </div>
  );
}
