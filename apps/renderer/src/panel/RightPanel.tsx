import { ArrowLeft, Ellipsis, FileDiff, FileText, FolderTree, Globe, ListChecks, type LucideIcon, Maximize2, Minimize2, Move, PanelRight, PictureInPicture2, SquareTerminal, X } from 'lucide-react';
import { poppedElsewhere, selectActiveSessionId } from '../store/selectors';
import { ACTION_COPY, GROUPS, keysFor, PANEL_MENU, PANES } from '#config';
import { usePanelPopOut, useRegisterPopOut } from './panelPopOut';
import { Fragment, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import type { PanelTab } from '../host/rpc';
import { useActions, useIdx } from '../store/context';
import { useShell } from '../shell/AppShell';
import { Button, IconButton, Tabs, Tooltip } from '../ui';
import { DropdownMenu, type MenuEntry } from '../ui/DropdownMenu';
import { menuModel } from '../ui/menuModel';
import { activate, allPanes, closePane, drawnShares, type DropZone, effectiveZone, MIN_SHARE, EMPTY_LAYOUT, fitLayout, hasPane, type Limits, limitsFor, movePane, openPane, type PaneLayout, resizeColumns, resizeStacks, type Stack } from '../panes/paneLayout';
import { groupKey, paneKey, usePaneStore } from '../panes/paneStore';
import { useChatScope, useChatSessionId } from '../store/chatScope';
import { detailsMemory, useChatDetails } from '../details/detailsMemory';
import { useSubagentBoard } from '../subagents/boardStore';

/**
 * ticket 1265 (owner, 21 Nov): the right side is a workspace of panes, not one panel with one tab in front. Every tool is a pane with a 44 px
 * header (its tabs; ⋯; close). Panes tile in columns and rows, stack as tabs, move by dragging the header onto another pane (its edges place
 * beside it, its middle adds a tab), and resize by the hairline between them. How many columns and rows show is measured from the room there
 * is; the person's own arrangement is kept per project and comes back when the room does.
 *
 * Every way into a pane still works: the header buttons, ⌃⌘1…6, the View menu, ⌘K and a click in the chat all ask `openPanel(tab)`, and the
 * pane comes to the front of its stack (or takes a place of its own).
 */
const MAX: Limits = { cols: PANES.maxCols, rows: PANES.maxRows };
/** What asking for a pane may do to the layout: no new column, no new row (only the first pane makes its own place). */
const ASK_INTO_TABS: Limits = { cols: 1, rows: 1 };
const label = (t: PanelTab): string => PANEL_MENU.tabLabel[t];
const TAB_ICON: Record<PanelTab, LucideIcon> = { info: ListChecks, diff: FileDiff, files: FolderTree, browser: Globe, reports: FileText, terminal: SquareTerminal, details: PanelRight };

/**
 * A row of tabs shows every label whole, or every tab as an icon with its name on hover: never a word cut short. `need` is the width the
 * labels take when they all fit; the row goes to icons when the room is under it and comes back when the room is at least it again.
 */
function useTabsFit(key: string): { room: React.RefObject<HTMLDivElement | null>; icons: boolean } {
  const room = useRef<HTMLDivElement>(null);
  const need = useRef(0);
  const [icons, setIcons] = useState(false);
  useLayoutEffect(() => { need.current = 0; setIcons(false); }, [key]);
  useLayoutEffect(() => {
    const el = room.current;
    if (!el) return undefined;
    const check = () => {
      const list = el.querySelector<HTMLElement>('[role="tablist"]');
      if (!list) return;
      if (!icons) { need.current = list.scrollWidth; if (list.scrollWidth > el.clientWidth + 1) setIcons(true); }
      else if (need.current > 0 && el.clientWidth >= need.current) setIcons(false);
    };
    check();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [icons, key]);
  return { room, icons };
}

/**
 * ticket 1273: whose panes: inside a chat group (two or more chats on the row), that group's chat; else the chat in front. The focused
 * group's key is the same as the window's, so the window's commands (⌘J, ⌃⌘1…6, the View menu) act on the focused group.
 */
export function useScopedPaneKey(): string | null {
  const scope = useChatScope();
  const projectId = useIdx((s) => s.activeProjectId);
  const front = useIdx(paneKey);
  return scope && scope.columns > 1 ? groupKey(scope.sessionId, projectId) : front;
}

/** The project's saved layout and the commands that change it (shared by the panes and the header buttons). */
export function usePaneCommands() {
  const actions = useActions();
  const key = useScopedPaneKey();
  const layout = usePaneStore((s) => (key ? s.byChat[key] ?? EMPTY_LAYOUT : EMPTY_LAYOUT));
  const write = (next: PaneLayout) => { if (key) usePaneStore.getState().set(key, next); };
  return {
    layout,
    /** Takes a pane out; the last one closes the panel, and the pane in front moves to one still shown. */
    close(k: PanelTab) {
      const next = closePane(usePaneStore.getState().get(key), k);
      write(next);
      const first = next.columns[0]?.stacks[0]?.active;
      if (!first) { actions.closePanel(); return; }
      // The tab the app thinks is in front must stay in the layout, so the next ask for it opens it again.
      actions.openPanel(first);
    },
    show(k: PanelTab) { write(activate(usePaneStore.getState().get(key), k)); actions.openPanel(k); },
    move(k: PanelTab, target: string, zone: DropZone) { write(movePane(usePaneStore.getState().get(key), k, target, zone, MAX)); },
    setLayout: write,
  };
}

function useAreaSize(ref: React.RefObject<HTMLElement | null>): { w: number; h: number } | null {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const read = (box?: { width: number; height?: number | undefined }) => {
      const r = el.getBoundingClientRect();
      const w = box?.width || r.width;
      // A height not measured yet (a hidden window, a test DOM) reads as the window's.
      const h = box?.height || r.height || window.innerHeight;
      if (w <= 0) return;
      setSize((p) => (p && Math.round(p.w) === Math.round(w) && Math.round(p.h) === Math.round(h) ? p : { w, h }));
    };
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver((entries) => read(entries[0]?.contentRect));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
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

interface DragState { kind: PanelTab; from: string; x0: number; y0: number; started: boolean; rects: { id: string; r: DOMRect }[] }
interface Drop { stack: string; zone: DropZone; r: DOMRect }

/** Which part of a pane the pointer is over: the outer `PANES.dropEdge` of each side places beside, the middle adds a tab. */
export function dropZone(r: { left: number; top: number; width: number; height: number }, x: number, y: number): DropZone {
  const fx = (x - r.left) / r.width; const fy = (y - r.top) / r.height;
  const e = PANES.dropEdge;
  const d = [['left', fx], ['right', 1 - fx], ['top', fy], ['bottom', 1 - fy]] as const;
  const near = d.reduce((m, c) => (c[1] < m[1] ? c : m));
  return near[1] < e ? near[0] : 'center';
}

/** ticket 1273: a chat group's own panes: `focused` = the group the window's keys act on; `maxCols` = pane columns the row gives it. */
export interface PaneGroup { focused: boolean; maxCols: number; idBase: string }

export function RightPanel({ views, group }: { views: Partial<Record<PanelTab, ReactNode>>; group?: PaneGroup }) {
  const frontTab = useIdx((s) => s.rightPanel.tab);
  const frontOpen = useIdx((s) => s.rightPanel.open);
  const passive = !!group && !group.focused;
  const maximized = useIdx((s) => s.panelMaximized) && !group;
  const projectId = useIdx((s) => s.activeProjectId);
  const sessionId = useChatSessionId();
  const actions = useActions();
  const shell = useShell();
  const panelReplaces = shell.panelReplaces && !group;
  const cmd = usePaneCommands();
  const saved = cmd.layout;
  // A group that is not focused shows its own panes as saved; the window's asks (open, tab) belong to the focused group.
  const open = passive ? true : frontOpen;
  const tab: PanelTab = passive ? (saved.columns[0]?.stacks[0]?.active ?? frontTab) : frontTab;
  const diffPopped = useIdx((s) => (s.activeProjectId ? poppedElsewhere(s, { kind: 'diff', projectId: s.activeProjectId, ref: {} }) !== null : false));
  useRegisterPopOut('diff', projectId && !diffPopped && !passive ? () => void actions.popOut({ kind: 'diff', projectId, ref: sessionId ? { sessionId } : {} }) : null);

  // The pane the app asked for is always in this chat's layout and in front of its stack. A switch of chat is not an ask: the chat
  // brings its own panes (PanesFollowChat), so only a change of `open` or `tab` for the same chat adds one.
  const paneOwner = useScopedPaneKey();
  const asked = useRef<{ key: string | null; open: boolean; tab: PanelTab } | null>(null);
  // ticket 1274: Opened was asked for in this run (a click, a key), not brought back by a restore.
  const [openedAsked, setOpenedAsked] = useState(false);
  useLayoutEffect(() => {
    const was = asked.current;
    asked.current = { key: paneOwner, open, tab };
    const asks = was !== null && open && tab === 'details' && (was.tab !== tab || !was.open || was.key !== paneOwner);
    if (asks) setOpenedAsked(true); else if (tab !== 'details') setOpenedAsked(false);
    if (passive || !open || !paneOwner || (was && was.key !== paneOwner)) return;
    const l = usePaneStore.getState().get(paneOwner);
    // ticket 1274 (real-app sweep D33): a header button, a key or a click in the chat brings ITS pane forward. A pane not open yet joins the
    // pane in front as a tab; it never adds a column (four clicks left the chat 270 px wide). Side by side is a drag of the pane's header.
    // Opened alone and empty, not asked for in this run (a restored layout, a chat coming back): no column of "Nothing opened yet".
    if (!asks && tab === 'details' && onlyEmptyOpened(l, sessionId)) { actions.closePanel(); return; }
    const next = openPane(l, tab, ASK_INTO_TABS, was?.tab);
    if (next !== l) usePaneStore.getState().set(paneOwner, next);
  }, [open, tab, paneOwner]); // eslint-disable-line react-hooks/exhaustive-deps

  const area = useRef<HTMLDivElement>(null);
  const size = useAreaSize(area);
  const fitted = size ? limitsFor(size.w, size.h, group ? { ...PANES, colMin: GROUPS.paneMin } : PANES) : { cols: 1, rows: PANES.maxRows };
  // In a group the row decides how many pane columns this chat gets (groupBudget), never more than the room measured here.
  const lim = group ? { cols: Math.max(1, Math.min(fitted.cols, group.maxCols)), rows: fitted.rows } : fitted;
  // ticket 1274 (real-app sweep 16): Opened with nothing in it never holds a place of its own beside other panes. It comes back where it was
  // as soon as something is opened in it, or when it is asked for.
  const details = useChatDetails(sessionId);
  const board = useSubagentBoard((s) => s.open);
  const openedEmpty = details.active === null && !board && !openedAsked;
  const base = useMemo(() => (saved.columns.length > 0 ? saved : openPane(EMPTY_LAYOUT, tab, MAX)), [saved, tab]);
  const visible = useMemo(() => (openedEmpty ? withoutEmptyOpened(base) : base), [base, openedEmpty]);
  const shown = useMemo(() => fitLayout(visible, lim), [visible, lim.cols, lim.rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const docked = !panelReplaces && !maximized;

  // ---- drag a pane by its header
  const drag = useRef<DragState | null>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  const [dragging, setDragging] = useState<PanelTab | null>(null);
  const onHeaderDown = (e: ReactPointerEvent, stack: Stack, kind: PanelTab) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('[data-no-pane-drag]')) return;
    drag.current = { kind, from: stack.id, x0: e.clientX, y0: e.clientY, started: false, rects: [] };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onHeaderMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (!d.started) {
      if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < PANES.dragThresholdPx) return;
      d.started = true;
      // Measured once at the start: moving the pointer reads no layout.
      d.rects = [...(area.current?.querySelectorAll<HTMLElement>('[data-stack-id]') ?? [])].map((el) => ({ id: el.dataset.stackId!, r: el.getBoundingClientRect() }));
      setDragging(d.kind);
    }
    if (ghost.current) ghost.current.style.transform = `translate3d(${e.clientX + PANES.ghostOffsetPx}px, ${e.clientY + PANES.ghostOffsetPx}px, 0)`;
    const hit = d.rects.find((x) => e.clientX >= x.r.left && e.clientX <= x.r.right && e.clientY >= x.r.top && e.clientY <= x.r.bottom);
    const next = hit ? { stack: hit.id, zone: effectiveZone(saved, d.kind, hit.id, dropZone(hit.r, e.clientX, e.clientY), MAX), r: hit.r } : null;
    setDrop((p) => (p?.stack === next?.stack && p?.zone === next?.zone ? p : next));
  };
  const onHeaderUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.started && drop) cmd.move(d.kind, drop.stack, drop.zone);
    setDrop(null);
    setDragging(null);
  };

  // ---- resize by the hairlines: a ghost line follows the pointer by transform; the layout changes once, on release
  const resize = (e: ReactPointerEvent, axis: 'x' | 'y', apply: (share: number) => PaneLayout, span: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    handle.setPointerCapture?.(e.pointerId);
    const start = axis === 'x' ? e.clientX : e.clientY;
    const line = handle.querySelector<HTMLElement>('[data-ghost]');
    handle.dataset.active = '';
    let delta = 0;
    const move = (ev: PointerEvent) => {
      delta = (axis === 'x' ? ev.clientX : ev.clientY) - start;
      if (line) line.style.transform = axis === 'x' ? `translate3d(${delta}px,0,0)` : `translate3d(0,${delta}px,0)`;
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      delete handle.dataset.active;
      if (line) line.style.transform = '';
      if (delta !== 0 && span > 0) commitShown(apply(delta / span));
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  };
  /** A resize of what is shown: when nothing is folded it is the saved layout; when folded, what is shown becomes the saved one. */
  const commitShown = (next: PaneLayout) => cmd.setLayout(next);
  const keyResize = (e: ReactKeyboardEvent, apply: (share: number) => PaneLayout, axis: 'x' | 'y') => {
    const back = axis === 'x' ? 'ArrowLeft' : 'ArrowUp'; const fwd = axis === 'x' ? 'ArrowRight' : 'ArrowDown';
    if (e.key !== back && e.key !== fwd) return;
    e.preventDefault();
    commitShown(apply(e.key === fwd ? PANES.keyStep : -PANES.keyStep));
  };

  const lastCol = shown.columns.length - 1;
  const drawn = useMemo(() => (size ? drawnShares(shown.columns.map((c) => c.size), size.w, PANES.infoIdeal) : shown.columns.map((c) => c.size)), [shown, size]);
  // Never crush a pane: a divider stops where the pane beside it would go under its minimum (Details may be narrower than a tool).
  const minCol = size ? Math.min(PANES.minShareMax, Math.max(MIN_SHARE, PANES.infoIdeal / size.w)) : MIN_SHARE;
  const minRow = size ? Math.min(PANES.minShareMax, Math.max(MIN_SHARE, PANES.rowMin / 2 / size.h)) : MIN_SHARE;
  return (
    <div data-pane-workspace data-cols={shown.columns.length} className="relative flex min-h-0 flex-1 flex-col">
      <div ref={area} className="relative flex min-h-0 flex-1">
        {shown.columns.map((c, ci) => (
          <Fragment key={c.id}>
            <div data-pane-column={ci} className="flex min-h-0 min-w-0 flex-col" style={{ flex: `${drawn[ci] ?? c.size} 1 0%` }}>
              {c.stacks.map((s, si) => (
                <Fragment key={s.id}>
                  <PaneStack stack={s} views={views} focused={!passive && s.tabs.includes(tab)} idBase={group?.idBase ?? 'panel'} grouped={!!group} topRow={si === 0} docked={docked} corner={si === 0 && ci === lastCol}
                    back={panelReplaces && !maximized && ci === 0 && si === 0} dragging={dragging}
                    onHeaderDown={onHeaderDown} onHeaderMove={onHeaderMove} onHeaderUp={onHeaderUp} />
                  {si < c.stacks.length - 1 ? (
                    <Divider axis="y" label={PANES.copy.resizeRows}
                      onPointerDown={(e) => resize(e, 'y', (d) => resizeStacks(shown, ci, si, d, minRow), size?.h ?? 0)}
                      onKeyDown={(e) => keyResize(e, (d) => resizeStacks(shown, ci, si, d, minRow), 'y')} />
                  ) : null}
                </Fragment>
              ))}
            </div>
            {ci < lastCol ? (
              <Divider axis="x" label={PANES.copy.resizeColumns}
                onPointerDown={(e) => resize(e, 'x', (d) => resizeColumns(shown, ci, d, minCol), size?.w ?? 0)}
                onKeyDown={(e) => keyResize(e, (d) => resizeColumns(shown, ci, d, minCol), 'x')} />
            ) : null}
          </Fragment>
        ))}
        {drop && dragging ? <DropOverlay drop={drop} area={area.current} /> : null}
      </div>
      {dragging ? (
        <div ref={ghost} aria-hidden data-pane-ghost className="pointer-events-none fixed left-0 top-0 z-50 rounded-md border border-border bg-popover px-2 py-1 text-sm text-foreground shadow-dialog">{label(dragging)}</div>
      ) : null}
    </div>
  );
}

function DropOverlay({ drop, area }: { drop: Drop; area: HTMLElement | null }) {
  const a = area?.getBoundingClientRect();
  if (!a) return null;
  const r = drop.r;
  const half = { left: [0, 0, 0.5, 1], right: [0.5, 0, 0.5, 1], top: [0, 0, 1, 0.5], bottom: [0, 0.5, 1, 0.5], center: [0, 0, 1, 1] }[drop.zone];
  const [fx, fy, fw, fh] = half as [number, number, number, number];
  return (
    <div aria-hidden data-drop-zone={drop.zone} className="pointer-events-none absolute z-40 rounded-md border-2 border-accent-solid bg-accent-surface/60 motion-safe:transition-quick"
      style={{ left: r.left - a.left + r.width * fx, top: r.top - a.top + r.height * fy, width: r.width * fw, height: r.height * fh }}>
      <span className="absolute inset-x-0 top-1/2 -translate-y-1/2 text-center text-sm font-medium text-foreground">{PANES.copy.dropHere[drop.zone]}</span>
    </div>
  );
}

/** The hairline between panes: 1 px drawn, 8 px to grab, a ghost line that follows the pointer, arrow keys when focused. */
function Divider({ axis, label: name, onPointerDown, onKeyDown }: { axis: 'x' | 'y'; label: string; onPointerDown: (e: ReactPointerEvent) => void; onKeyDown: (e: ReactKeyboardEvent) => void }) {
  return (
    <div role="separator" aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'} aria-label={name} tabIndex={0} data-pane-divider={axis}
      onPointerDown={onPointerDown} onKeyDown={onKeyDown}
      className={cn('group/div relative z-10 shrink-0 bg-border outline-none', axis === 'x' ? 'w-px cursor-col-resize' : 'h-px cursor-row-resize')}>
      <span aria-hidden className={cn('absolute', axis === 'x' ? '-inset-x-1 inset-y-0' : '-inset-y-1 inset-x-0')} />
      <span aria-hidden data-ghost className={cn('pointer-events-none absolute bg-accent-solid opacity-0 will-change-transform group-hover/div:opacity-60 group-focus-visible/div:opacity-100 group-data-active/div:opacity-100 transition-quick',
        axis === 'x' ? 'inset-y-0 -left-px w-0.5' : 'inset-x-0 -top-px h-0.5')} />
    </div>
  );
}

function PaneStack({ stack, views, focused, idBase, grouped, topRow, docked, corner, back, dragging, onHeaderDown, onHeaderMove, onHeaderUp }: {
  stack: Stack; views: Partial<Record<PanelTab, ReactNode>>; focused: boolean; idBase: string; grouped: boolean; topRow: boolean; docked: boolean; corner: boolean; back: boolean; dragging: PanelTab | null;
  onHeaderDown: (e: ReactPointerEvent, s: Stack, k: PanelTab) => void; onHeaderMove: (e: ReactPointerEvent) => void; onHeaderUp: () => void;
}) {
  const actions = useActions();
  const cmd = usePaneCommands();
  const maximized = useIdx((s) => s.panelMaximized);
  const active = stack.active;
  const popOut = usePanelPopOut((s) => s.byTab[active]);
  const name = label(active);
  const fit = useTabsFit(stack.tabs.join(','));
  const moveTo = (zone: Exclude<DropZone, 'center'>): MenuEntry => ({ kind: 'item', id: `move-${zone}`, label: PANES.copy.moveTo[zone], onSelect: () => cmd.move(active, stack.id, zone) });
  const menu: MenuEntry[] = menuModel([
    ...(popOut ? [{ kind: 'item', id: 'pop-out', label: ACTION_COPY.popOut, icon: PictureInPicture2, description: PANEL_MENU.popOutWhat[active], onSelect: () => popOut() } satisfies MenuEntry] : []),
    ...(stack.tabs.length > 1 ? [{ kind: 'item', id: 'move', label: PANES.copy.move, icon: Move, description: PANES.copy.moveHint, onSelect: () => undefined, submenu: (['left', 'right', 'top', 'bottom'] as const).map(moveTo) } satisfies MenuEntry] : []),
    { kind: 'separator', id: 'sep-window' },
    ...(grouped ? [] : [{ kind: 'item', id: 'maximize', label: maximized ? PANEL_MENU.restore : PANEL_MENU.maximize, icon: maximized ? Minimize2 : Maximize2, keys: keysFor('panel.maximize'), onSelect: () => actions.toggleMaximizePanel() } satisfies MenuEntry]),
    { kind: 'item', id: 'close', label: PANEL_MENU.close, icon: X, keys: keysFor('panel.toggle'), onSelect: () => actions.closePanel() },
  ]);
  const onKey = (e: ReactKeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); actions.focusComposer(); } };
  return (
    <div data-stack-id={stack.id} data-pane={active} data-focused={focused || undefined} data-dragging={dragging === active || undefined}
      className="flex min-h-0 min-w-0 flex-col data-dragging:opacity-60" style={{ flex: `${stack.size} 1 0%` }}>
      {/* One header for every pane: tabs at the left, then ⋯, expand (in the corner) and close. 44 px, so the top row shares the window's header line. */}
      <div data-panel-header={focused ? '' : undefined} data-pane-header data-single-tab={stack.tabs.length === 1 || undefined} onKeyDown={onKey}
        onPointerDown={(e) => onHeaderDown(e, stack, ((e.target as HTMLElement).closest<HTMLElement>('[data-pane-tab]')?.dataset.paneTab as PanelTab | undefined) ?? active)} onPointerMove={onHeaderMove} onPointerUp={onHeaderUp} onPointerCancel={onHeaderUp}
        className={cn('relative flex h-chat-header shrink-0 touch-none items-center gap-1 border-b border-border px-2 [&_button]:app-no-drag', topRow && docked && 'app-drag')}>
        {back ? <span data-no-pane-drag><PanelBack /></span> : null}
        <div ref={fit.room} className="flex h-full min-w-0 flex-1">
        <Tabs label={focused ? 'Panel' : `${PANES.copy.workspace}: ${stack.tabs.map(label).join(', ')}`} variant="underline" idBase={idBase} className="h-full min-w-0" iconOnly={fit.icons}
          items={stack.tabs.map((t) => ({ value: t, label: label(t), ...(fit.icons ? { icon: TAB_ICON[t] } : {}), ...(idBase === 'panel' ? { testId: `panel-tab-${t}` } : {}), attrs: { 'data-pane-tab': t }, className: 'transition-base' }))}
          value={active} onValueChange={(t) => cmd.show(t)}
          {...(stack.tabs.length > 1 ? { onClose: (t: PanelTab) => cmd.close(t), closeLabel: (it: { label: string }) => PANES.copy.close(it.label) } : {})} />
        </div>
        <div data-no-pane-drag className="flex shrink-0 items-center gap-0.5">
          <DropdownMenu label={PANES.copy.menu(name)} entries={menu} openOn="first" descriptions="tooltip" align="end"
            trigger={(p) => <Tooltip label={PANES.copy.menu(name)}><IconButton {...p} label={focused ? PANEL_MENU.label : PANES.copy.menu(name)} size="sm" variant="quiet" {...(focused ? { 'data-panel-menu': '' } : { 'data-pane-menu': '' })}><Ellipsis /></IconButton></Tooltip>} />
          {corner && !back && !grouped ? (
            <Tooltip label={maximized ? PANEL_MENU.restore : PANEL_MENU.maximize} keys={keysFor('panel.maximize')}>
              <IconButton label={maximized ? PANEL_MENU.restore : PANEL_MENU.maximize} size="sm" variant="quiet" onClick={() => actions.toggleMaximizePanel()}>
                {maximized ? <Minimize2 /> : <Maximize2 />}
              </IconButton>
            </Tooltip>
          ) : null}
          <Tooltip label={PANES.copy.close(name)}>
            <IconButton label={PANES.copy.close(name)} size="sm" variant="quiet" data-pane-close={active} onClick={() => cmd.close(active)}><X /></IconButton>
          </Tooltip>
        </div>
      </div>
      <div key={active} role="tabpanel" id={`${idBase}-panel-${active}`} aria-labelledby={`${idBase}-tab-${active}`} className="tab-in flex min-h-0 flex-1 flex-col">
        {views[active] ?? null}
      </div>
    </div>
  );
}

/** Opened left out of what is drawn, when other panes are there to show (the saved layout keeps its place). */
export function withoutEmptyOpened(l: PaneLayout): PaneLayout {
  const kinds = l.columns.flatMap((c) => c.stacks.flatMap((s) => s.tabs));
  return kinds.includes('details') && kinds.length > 1 ? closePane(l, 'details') : l;
}

/** The layout holds no pane but Opened, and nothing is opened in it (no item, no sub-agent board): drawing it would be an empty column. */
export function onlyEmptyOpened(l: PaneLayout, chat: string | null): boolean {
  if (!allPanes(l).every((k) => k === 'details')) return false;
  const active = chat ? detailsMemory.get(chat).active : null;
  return active === null && !useSubagentBoard.getState().open;
}

/** Kept for callers that ask whether a pane is open in the project in front (the header buttons). */
export const paneOpen = (l: PaneLayout, k: PanelTab): boolean => hasPane(l, k);

/**
 * Owner, 21 Nov: panes belong to a chat. When the chat in front changes, the panel shows that chat's own panes, or closes when it has
 * none; the chat left behind keeps its layout for when it comes back. Mounted once per window (App).
 */
export function PanesFollowChat() {
  const actions = useActions();
  const key = useIdx(paneKey);
  const open = useIdx((s) => s.rightPanel.open);
  const prev = useRef(key);
  useEffect(() => {
    const was = prev.current;
    prev.current = key;
    if (was === key || key === null) return;
    const l = usePaneStore.getState().get(key);
    // A layout of Opened alone, with nothing opened in it, is no panes at all: the chat comes back without an empty column.
    const chatId = key.startsWith('chat:') ? key.slice(5) : null;
    const first = onlyEmptyOpened(l, chatId) ? undefined : l.columns[0]?.stacks[0]?.active;
    // ticket 1273: a chat whose panes were put away (⌘J) keeps them away when it comes to the front again.
    if (!first || usePaneStore.getState().hidden[key]) { actions.closePanel(); return; }
    actions.openPanel(first);
  }, [key, actions]);
  // ticket 1273: the chat in front opening or putting away its panes is remembered per chat (a switch of chat is not that).
  const seen = useRef({ key, open });
  useEffect(() => {
    const was = seen.current;
    seen.current = { key, open };
    if (key && was.key === key && was.open !== open) usePaneStore.getState().setHidden(key, !open);
  }, [key, open]);
  return null;
}
