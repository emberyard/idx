import { countTabSwitch } from '../keys/hints';
import { NEEDS_YOU, PROJECT_CLOSE, STRIP_SLOTS } from '#config';
import { shortPath } from '../browse/Browser';
import { dragSlop } from '../lib/clickSlop';
import { liveReorder } from '../lib/liveReorder';
import { moveTab, shownStripOrder } from '../sidebar/projectOrder';
import { ChevronDown, X } from 'lucide-react';
import { type DragEvent, Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type WheelEvent } from 'react';
import { preload } from '../host/preload';
import { cn } from '../lib/cn';
import { useOpenInEntries } from '../lib/editor';
import { isContextMenuKey } from '../lib/dom';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { createTabWarmer } from '../store/tabWarm';
import { needsYouByProject, rollupFor, useAttentionByProject, useNeedsYouList } from '../store/attention';
import { RollupDot } from '../sidebar/RollupMark';
import { projectLabel } from '../store/selectors';
import { DropdownMenu, IconButton, type MenuEntry, Truncate } from '../ui';
import { InlineEdit } from '../ui/InlineEdit';
import { TabOverflowMenu } from '../ui/TabOverflow';
import { rovingTab } from '../ui/tablist';
import { indexFromPointer, PROJECT_MIME } from './drag';
import { PlaceIcon } from './PlaceIcon';
import { placeMenu, placeTargets } from './placeMenu';
import { useCmdHeld } from './useCmdHeld';
import { TabModeMark } from './TabModeMark';

export function ProjectStrip() {
  const ids = useIdx((s) => s.windowProjectIds);
  const projects = useIdx((s) => s.projects);
  const activeId = useIdx((s) => s.activeProjectId);
  const windowId = useIdx((s) => s.windowId);
  // ticket 383: the strip and the sidebar show one order (pinned first, then the window's manual order or the opening order).
  const sort = useIdx((s) => s.nav.projectSort);
  const manual = useIdx((s) => s.nav.order.projects);
  // ticket 638: the same list ⌘1…⌘9 pick from.
  const ordered = useMemo(() => shownStripOrder({ windowProjectIds: ids, projects, nav: { projectSort: sort, order: { projects: manual, chats: {} } } }), [ids, projects, sort, manual]);
  // ticket 638 (panels audit F8): hold ⌘ and each of the first nine tabs shows its slot number in place of its icon (same box, nothing moves).
  const slots = useCmdHeld(STRIP_SLOTS.holdMs);
  // ticket 636 (audit ATT-01/06): a tab carries one quiet mark, the number of that project's chats in the single Needs you list, and nothing
  // else: no spinner for working chats, no check for finished ones (the chat header and the sidebar rows say those).
  const needsYou = needsYouByProject(useNeedsYouList());
  // ticket 652: no chat needs you there, but one has a reply you have not read: the chat row's ink dot, on the tab (clears with the row's dot).
  const byProject = useAttentionByProject();
  const actions = useActions();
  const client = useClient();
  const openIn = useOpenInEntries();
  const store = useIdxStore();
  const tabs = useRef<Record<string, HTMLElement | null>>({});
  // ticket 803: resting on a tab reads that project's chat list and front chat, plus the neighbour on each side.
  const warm = useRef<ReturnType<typeof createTabWarmer> | null>(null);
  if (!warm.current) warm.current = createTabWarmer(client, store);
  useEffect(() => () => warm.current?.stop(), []);
  const menuAnchor = useRef<HTMLElement | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  // After an inline rename the tab takes focus back (keyboard users stay on the strip).
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    if (renaming || !refocus.current) return;
    tabs.current[refocus.current]?.focus();
    refocus.current = null;
  }, [renaming]);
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
    if (dragged && ordered.includes(dragged) && dragSlop.far()) moveTab(actions, ordered, projects, dragged, at);
    preload().drag.drop(target === undefined ? ids.length : ids.indexOf(target));
  };

  // ticket 638: a click is counted (Learn these next) but no longer pops the ⌘-number tip: holding ⌘ shows the numbers on the tabs instead.
  const activate = (id: string) => { if (id !== activeId) countTabSwitch(); void actions.openProject(id); };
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
        data-close-pane="strip"
        data-fade={fade === 'none' ? undefined : fade}
        onScroll={() => { updateFade(); measureHidden(); }}
        onWheel={onWheel}
        // The scroller clips overflow on both axes: a breathing inset (cancelled by the negative margin) keeps
        // a focused tab's ring whole.
        onKeyDown={(e) => {
          const tab = rovingTab(e.nativeEvent);
          const id = tab?.dataset.stripTab;
          if (!id) return;
          activate(id);
          tab.focus();
        }}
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
          // ticket 631: the hover text is the name and the folder (two lines); what project tabs are lives in the Shortcuts guide.
          const tabEl = (
            <button
            ref={(el) => { tabs.current[id] = el; }}
            type="button"
            role="tab"
            aria-selected={id === activeId}
            tabIndex={id === activeId ? 0 : -1}
            data-strip-tab={id}
            title={`${projectLabel(p)}\n${shortPath(p.path)}`}
            draggable
            onClick={() => activate(id)}
            onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); actions.closeProject(id); } }}
            onContextMenu={(e) => { e.preventDefault(); void openMenu(id, e.currentTarget); }}
            onKeyDown={(e) => { if (isContextMenuKey(e)) { e.preventDefault(); void openMenu(id, e.currentTarget); } }}
            onDragStart={(e) => {
              dragSlop.begin(e); // ticket 600 / ticket 603: a press that wobbled into a drag is the click it was meant to be
              warm.current?.leave();
              e.dataTransfer.setData(PROJECT_MIME, id);
              e.dataTransfer.effectAllowed = 'move';
              preload().drag.start(id);
              // ticket 415 / ticket 421: the other tabs glide aside (fast token) while this one is dragged (the browser's drag image is the lifted tab).
              liveReorder.begin({ items: () => [...(list.current?.querySelectorAll<HTMLElement>('[data-strip-item]') ?? [])], ids: (el) => el.dataset.stripItem ?? '', draggedId: id, axis: 'x', glide: 'fast' });
            }}
            onDrag={(e) => dragSlop.note(e)}
            onDragEnd={(e) => {
              preload().drag.end();
              if (dragSlop.end(e)) activate(id); // ticket 600: it never really moved: this was a click
            }}
            className={cn(
              // Tabs ellipsize down to `strip-tab-min`, then the strip scrolls; never a mid-word cut.
              'inline-flex h-control-sm min-w-(--tab-min) max-w-sidebar shrink items-center gap-2 rounded-control pl-2 text-sm font-medium transition-quick',
              // ticket 611: every tab has the same box. The menu button and the close button live in a reserved end slot (the item's right padding),
              // positioned over it, so a tab never changes width or moves its neighbours when it takes or loses focus.
              id === activeId ? 'pr-2 text-foreground-strong' : 'pr-2 text-muted-foreground hover:text-foreground',
            )}
          >
            {slots && i < STRIP_SLOTS.max ? (
              <span data-strip-slot={i + 1} aria-hidden className="inline-grid size-icon-sm shrink-0 place-items-center rounded-sm bg-hover text-xs font-semibold tabular-nums text-foreground">{i + 1}</span>
            ) : <PlaceIcon project={p} className="size-icon-sm shrink-0 text-muted-foreground" />}
            <Truncate text={projectLabel(p)} data-tab-label />
            <TabModeMark projectId={id} />
            {/* ticket 1160: a dot, not a count badge; the number is in its name and hover text. */}
            {(needsYou.get(id) ?? 0) > 0 ? (
              <span role="img" aria-label={NEEDS_YOU.count(needsYou.get(id) ?? 0)} title={NEEDS_YOU.count(needsYou.get(id) ?? 0)} data-glyph="needs-you-count" data-needs-you-count={needsYou.get(id)} className="size-2 shrink-0 rounded-full bg-attn" />
            ) : null}
            {(needsYou.get(id) ?? 0) > 0 ? null : <RollupDot rollup={rollupFor(byProject, [id])} />}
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
            // ticket 1183: every tab reserves room for the close button only (PROJECT_CLOSE.endSlot); the front tab's menu button shows on hover over the label's end, on the tab's own fill, so no tab carries a wide empty end. A tab the strip clips (even partly) is invisible, never a lone letter: it is in the "N more" menu.
            // ticket 611: the item reserves px at its right end; the menu button (front tab only) and the × sit
            // over that slot, so focus changes toggle visibility only, never width. Middle-click closes too.
            <div role="presentation" data-strip-item={id} style={{ paddingRight: PROJECT_CLOSE.endSlot }}
              onMouseEnter={() => warm.current?.hover(orderedRef.current, i)}
              onMouseLeave={() => warm.current?.leave()}
              className={cn('group/tab relative flex shrink items-center rounded-control transition-quick', hidden.includes(id) && id !== activeId && 'invisible', id === activeId ? 'bg-overlay-selected shadow-none' : 'hover:bg-overlay-hover')}>
            {tabEl}
            {id === activeId ? (
              // The tab in front carries a menu (ticket 61): Open in new window, Rename, Reveal… (right-click still works). ticket 1160: shown on hover, focus or while open.
              <IconButton label={`${projectLabel(p)}: project actions`} size="xs" variant="ghost-muted" aria-haspopup="menu" aria-expanded={menuFor === id}
                data-strip-menu={id} style={{ right: PROJECT_CLOSE.hit + PROJECT_CLOSE.gap }}
                className={cn('absolute top-1/2 -translate-y-1/2 shrink-0 bg-overlay-selected', menuFor === id ? 'visible' : 'invisible group-hover/tab:visible group-focus-within/tab:visible')} onClick={(e) => void openMenu(id, e.currentTarget.closest<HTMLElement>('[data-strip-item]') ?? e.currentTarget)}>
                <ChevronDown />
              </IconButton>
            ) : null}
            {/* ticket 415: Close has a real hit target (PROJECT_CLOSE.hit), a clear gap (PROJECT_CLOSE.gap) from the menu button. It shows on hover and keyboard
                focus (ticket 1160: not at rest, also on the tab in front), always inside the reserved end slot (ticket 611), so nothing shifts. Pointer only (tabIndex -1): keyboard users
                close from the tab's menu (context-menu key) or with ⌘W. */}
            <button type="button" tabIndex={-1} aria-label={`Close ${projectLabel(p)}`} title="Close project (chats keep running; Undo in the notice)" data-strip-close={id}
              style={{ width: PROJECT_CLOSE.hit, height: PROJECT_CLOSE.hit }}
              onClick={(e) => { e.stopPropagation(); actions.closeProject(id); }}
              className={cn('absolute right-0 top-1/2 inline-flex shrink-0 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-quick state-fill hover:text-foreground [&_svg]:size-icon-sm',
                'invisible group-hover/tab:visible group-focus-within/tab:visible focus-visible:visible')}>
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
      <DropdownMenu label="Project tab" entries={entries} anchorRef={menuAnchor} open={menuFor !== null} onOpenChange={(o) => !o && setMenuFor(null)} />
    </div>
  );
}
