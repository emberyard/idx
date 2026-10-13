import { RENDERER } from '#config';
import { AppWindow, Archive, ChevronDown, Code, ExternalLink, Folder, FolderInput, FolderOpen, MessageSquare, Pencil, PinOff, Plus, Import, SquareTerminal, X } from 'lucide-react';
import { type DragEvent, Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type WheelEvent } from 'react';
import { preload } from '../host/preload';
import { cn } from '../lib/cn';
import { useEditor } from '../lib/editor';
import { isContextMenuKey } from '../lib/dom';
import { useActions, useClient, useIdx } from '../store/context';
import { isProjectBusy, stripProjectIds } from '../store/selectors';
import { DropdownMenu, IconButton, type MenuEntry, StatusGlyph, Truncate } from '../ui';
import { InlineEdit } from '../ui/InlineEdit';
import { TabOverflowMenu } from '../ui/TabOverflow';
import { indexFromPointer, PROJECT_MIME } from './drag';
import { windowLabel } from './windowLabel';
import { ImportTerminalDialog } from './ImportTerminalDialog';

export function ProjectStrip() {
  const ids = useIdx((s) => s.windowProjectIds);
  const projects = useIdx((s) => s.projects);
  const activeId = useIdx((s) => s.activeProjectId);
  const windowId = useIdx((s) => s.windowId);
  const pinnedChats = useIdx((s) => s.pinnedChats);
  const { repos, sandboxes } = useMemo(() => stripProjectIds(ids, projects, pinnedChats), [ids, projects, pinnedChats]);
  const ordered = useMemo(() => [...repos, ...sandboxes], [repos, sandboxes]);
  const busy = useIdx((s) => ordered.map((id) => isProjectBusy(s, id)).join(','));
  const actions = useActions();
  const editor = useEditor();
  const client = useClient();
  const tabs = useRef<Record<string, HTMLElement | null>>({});
  const menuAnchor = useRef<HTMLElement | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [windows, setWindows] = useState<{ id: string; label: string }[]>([]);
  const [renaming, setRenaming] = useState<string | null>(null);
  /** ticket 63: the project whose terminal chats the Import dialog lists. */
  const [importFor, setImportFor] = useState<string | null>(null);
  // After an inline rename the tab takes focus back (keyboard users stay on the strip).
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    if (renaming || !refocus.current) return;
    tabs.current[refocus.current]?.focus();
    refocus.current = null;
  }, [renaming]);
  const busyList = busy.split(',');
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
    activeTab.current = el ?? null;
    el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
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
    const at = indexFromPointer(e.clientX, rects);
    const target = ordered[at];
    preload().drag.drop(target === undefined ? ids.length : ids.indexOf(target));
  };

  const openMenu = async (projectId: string, el: HTMLElement) => {
    menuAnchor.current = el;
    setMenuFor(projectId);
    const list = await client.call('window.list', {}).catch(() => []);
    setWindows(list.flatMap((w, i) => (w.id === windowId ? [] : [{ id: w.id, label: windowLabel(w.projectIds, projects, i + 1) }])));
  };
  const menuProject = menuFor ? projects[menuFor] : undefined;
  const openTerminalIn = async (projectId: string) => {
    if (activeId !== projectId) await actions.openProject(projectId);
    await actions.openTerminal();
  };
  const openOwnWindow = (projectId: string) => void preload().moveProject(projectId,
    { kind: 'new-window', screenX: window.screenX + RENDERER.newWindowOffsetPx, screenY: window.screenY + RENDERER.newWindowOffsetPx });
  const entries: MenuEntry[] = menuFor
    ? [
        // ticket 61: the window move is the headline of this menu (it was buried as "Move to new window").
        { kind: 'item', id: 'new', label: 'Open in new window', icon: ExternalLink, onSelect: () => openOwnWindow(menuFor) },
        ...windows.map((w): MenuEntry => ({ kind: 'item', id: w.id, label: `Move to ${w.label}`, icon: AppWindow,
          onSelect: () => void preload().moveProject(menuFor, { kind: 'window', windowId: w.id, index: Number.MAX_SAFE_INTEGER }) })),
        { kind: 'separator', id: 'sep-open' },
        { kind: 'item', id: 'rename', label: 'Rename…', icon: Pencil, onSelect: () => setRenaming(menuFor) },
        { kind: 'item', id: 'reveal', label: 'Reveal in Finder', icon: FolderOpen, onSelect: () => void preload().revealInFinder(menuProject?.path ?? '') },
        { kind: 'item', id: 'editor', label: `Open in ${editor.label}`, icon: Code, onSelect: () => editor.open(menuProject?.path ?? '') },
        { kind: 'item', id: 'terminal', label: 'Open terminal here', icon: SquareTerminal, onSelect: () => void openTerminalIn(menuFor) },
        ...(menuProject?.kind === 'sandbox' ? [] : [{ kind: 'item', id: 'import-terminal', label: 'Import from terminal…', icon: Import,
          onSelect: () => setImportFor(menuFor) } satisfies MenuEntry]),
        ...(menuProject?.kind === 'sandbox'
          ? [
              { kind: 'item', id: 'promote', label: 'Save as project…', icon: FolderInput, onSelect: () => void actions.promoteProject(menuFor) } satisfies MenuEntry,
              // D1: the chat goes back to the sidebar's Chats list only.
              { kind: 'item', id: 'unpin-strip', label: 'Unpin from strip', icon: PinOff, onSelect: () => actions.pinChat(menuFor, false) } satisfies MenuEntry,
            ]
          : []),
        { kind: 'separator', id: 'sep-archive' },
        // Polish A: Close only leaves this window (chats keep running, ⌘⇧T reopens); Archive hides it everywhere.
        { kind: 'item', id: 'close', label: 'Close', description: 'Chats keep running · ⌘⇧T reopens', icon: X, onSelect: () => actions.closeProject(menuFor) },
        { kind: 'item', id: 'archive', label: 'Archive project…', description: 'Hide everywhere; the folder is kept', icon: Archive,
          onSelect: () => void actions.archiveProject(menuFor) },
      ]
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
          const sandbox = p.kind === 'sandbox';
          const Icon = sandbox ? MessageSquare : Folder;
          const tabEl = (
            <button
            ref={(el) => { tabs.current[id] = el; }}
            type="button"
            role="tab"
            aria-selected={id === activeId}
            draggable
            onClick={() => void actions.openProject(id)}
            onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); actions.closeProject(id); } }}
            onContextMenu={(e) => { e.preventDefault(); void openMenu(id, e.currentTarget); }}
            onKeyDown={(e) => { if (isContextMenuKey(e)) { e.preventDefault(); void openMenu(id, e.currentTarget); } }}
            onDragStart={(e) => {
              e.dataTransfer.setData(PROJECT_MIME, id);
              e.dataTransfer.effectAllowed = 'move';
              preload().drag.start(id);
            }}
            onDragEnd={() => preload().drag.end()}
            className={cn(
              // Tabs ellipsize down to `strip-tab-min`, then the strip scrolls; never a mid-word cut.
              'inline-flex h-control-sm min-w-(--tab-min) max-w-sidebar shrink items-center gap-1.5 rounded-control pl-2.5 text-sm font-medium transition-quick',
              // The tab in front ends where its ⌄ begins (no overlap, so its focus ring stays whole).
              id === activeId ? 'pr-1.5 text-foreground' : 'pr-2.5 text-muted-foreground hover:bg-hover hover:text-foreground',
            )}
          >
            <Icon aria-hidden data-kind={p.kind} className="size-icon-sm shrink-0 text-muted-foreground group-hover/tab:invisible" />
            <Truncate text={p.name} data-tab-label />
            {b === 'needs_you' ? <StatusGlyph kind="approval" label="Needs you" /> : null}
            {b === 'working' ? <StatusGlyph kind="working" label="Working" /> : null}
          </button>
          );
          return (
            <Fragment key={id}>
            {sandbox && i === repos.length && repos.length > 0 ? (
              <div role="separator" aria-orientation="vertical" aria-label="Chats" className="mx-1 h-icon w-hairline shrink-0 bg-border" />
            ) : null}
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
            <div role="presentation" className="group/tab relative flex shrink items-center">
            {id === activeId ? (
            // The tab in front carries a visible menu (ticket 61): Open in new window, Rename, Reveal… (right-click still works).
            <span className="inline-flex shrink items-center rounded-control bg-hover">
              {tabEl}
              <IconButton label={`${p.name}: project actions`} size="xs" variant="ghost-muted" aria-haspopup="menu" aria-expanded={menuFor === id}
                className="mr-0.5 shrink-0" onClick={(e) => void openMenu(id, e.currentTarget.parentElement ?? e.currentTarget)}>
                <ChevronDown />
              </IconButton>
            </span>
            ) : tabEl}
            {/* Pointer only (tabIndex -1): keyboard users close from the tab's menu (context-menu key). */}
            <button type="button" tabIndex={-1} aria-label={`Close ${p.name}`} title="Close tab (chats keep running)"
              onClick={(e) => { e.stopPropagation(); actions.closeProject(id); }}
              className="absolute left-2.5 top-1/2 inline-flex size-icon-sm -translate-y-1/2 items-center justify-center rounded-sm invisible text-muted-foreground transition-quick hover:text-foreground group-hover/tab:visible [&_svg]:size-icon-sm">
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
        tabs={hidden.flatMap((pid) => (projects[pid] ? [{ id: pid, label: projects[pid]!.name }] : []))}
        onSelect={(pid) => {
          tabs.current[pid]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
          void actions.openProject(pid);
        }} />
      <IconButton label="Open a project" size="sm" variant="ghost-muted" className="app-no-drag" onClick={() => actions.setPaletteOpen(true)}>
        <Plus />
      </IconButton>
      <DropdownMenu label="Project tab" entries={entries} anchorRef={menuAnchor} open={menuFor !== null} onOpenChange={(o) => !o && setMenuFor(null)} />
      <ImportTerminalDialog projectId={importFor} projectName={importFor ? projects[importFor]?.name ?? '' : ''} onClose={() => setImportFor(null)} />
    </div>
  );
}
