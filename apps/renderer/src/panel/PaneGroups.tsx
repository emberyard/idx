import { ACTION_COPY, keysFor, PANEL_MENU, PANES, WORDS } from '#config';
import { Bot, ClipboardList, FileDiff, FileText, FolderTree, Globe, ListChecks, type LucideIcon, Maximize2, Minimize2, PanelRight, PictureInPicture2, SquareTerminal, X } from 'lucide-react';
import { Fragment, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, useCallback, useMemo, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import type { PanelTab } from '../host/rpc';
import { IconButton, Tooltip } from '../ui';
import { Tabs } from '../ui/Tabs';
import { FILES_VIEWS, type FilesViewName, TAB_OF_VIEW } from '../panes/filesViews';
import { DropdownMenu, type MenuEntry } from '../ui/DropdownMenu';
import { menuModel } from '../ui/menuModel';
import { chatOfPaneKey, useFilesView, usePaneStore } from '../panes/paneStore';
import { detailsMemory } from '../details/detailsMemory';
import { useNothingOpened } from '../details/memoryShown';
import { isEditableTarget } from '../lib/dom';
import { matchShortcut } from '../keys/shortcuts';
import { dragPair, type GroupKind, planTiles, type Resolved, resolveWeights, rowKey } from '../panes/tiling';
import { GroupContext } from './GroupSlot';
import { usePanelPopOut } from './panelPopOut';

export const KIND_ICON: Record<PanelTab, LucideIcon> = { info: ListChecks, diff: FileDiff, files: FolderTree, browser: Globe, reports: FileText, terminal: SquareTerminal, details: PanelRight, agents: Bot, work: ClipboardList };

type Axis = 'x' | 'y';

/**
 * The hairline between two tiles: 1 px drawn, 8 px to grab, accent while hovered or dragged. A drag is live and costs no React render: it sets the
 * two neighbours' `flex` directly on animation frames (so a page or a shell inside them is never re-created) and the weights are saved once on
 * release. Double-click forgets the weights of this divider; arrow keys nudge it. Neither neighbour goes under the group minimum.
 */
function Divider({ axis, label, ids, onCommit, onReset }: {
  axis: Axis; label: string; ids: readonly [string, string];
  onCommit(weights: Record<string, number>): void; onReset(): void;
}) {
  const [dragging, setDragging] = useState(false);
  const min = axis === 'x' ? PANES.groupMinW : PANES.groupMinH;
  const move = useCallback((delta: number, start: { prev: HTMLElement; next: HTMLElement; a: number; b: number; wa: number; wb: number }, live: boolean): Record<string, number> => {
    const r = dragPair(start.wa, start.wb, start.a, start.b, delta, min);
    if (live) { start.prev.style.flex = `${r.a} 1 0%`; start.next.style.flex = `${r.b} 1 0%`; }
    return { [ids[0]]: r.a, [ids[1]]: r.b };
  }, [ids, min]);
  const begin = (el: HTMLElement): { prev: HTMLElement; next: HTMLElement; a: number; b: number; wa: number; wb: number } | null => {
    const prev = el.previousElementSibling as HTMLElement | null;
    const next = el.nextElementSibling as HTMLElement | null;
    if (!prev || !next) return null;
    const pr = prev.getBoundingClientRect(); const nr = next.getBoundingClientRect();
    const grow = (e: HTMLElement): number => Number.parseFloat(e.style.flexGrow || e.style.flex) || 1;
    return { prev, next, a: axis === 'x' ? pr.width : pr.height, b: axis === 'x' ? nr.width : nr.height, wa: grow(prev), wb: grow(next) };
  };
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const start = begin(handle);
    if (!start) return;
    handle.setPointerCapture?.(e.pointerId);
    const from = axis === 'x' ? e.clientX : e.clientY;
    setDragging(true);
    document.documentElement.dataset.resizing = axis === 'x' ? 'col' : 'row';
    let delta = 0; let frame = 0;
    const apply = () => { frame = 0; move(delta, start, true); };
    const onMove = (ev: PointerEvent) => { delta = (axis === 'x' ? ev.clientX : ev.clientY) - from; if (!frame) frame = requestAnimationFrame(apply); };
    const end = () => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      if (frame) cancelAnimationFrame(frame);
      setDragging(false);
      delete document.documentElement.dataset.resizing;
      onCommit(move(delta, start, true));
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const back = axis === 'x' ? 'ArrowLeft' : 'ArrowUp'; const fwd = axis === 'x' ? 'ArrowRight' : 'ArrowDown';
    if (e.key !== back && e.key !== fwd) return;
    e.preventDefault();
    const start = begin(e.currentTarget);
    if (start) onCommit(move((e.key === fwd ? 1 : -1) * PANES.keyStepPx, start, false));
  };
  return (
    <div role="separator" aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'} aria-label={label} tabIndex={0} data-pane-divider={axis} data-dragging={dragging || undefined}
      onPointerDown={onPointerDown} onKeyDown={onKeyDown} onDoubleClick={onReset}
      className={cn('group/div relative layer-sticky shrink-0 touch-none select-none bg-separator outline-none transition-quick', axis === 'x' ? 'w-px cursor-col-resize' : 'h-px cursor-row-resize',
        'hover:bg-ring data-dragging:bg-ring focus-visible:bg-ring')}>
      {/* the 8 px to grab */}
      <span aria-hidden className={cn('absolute', axis === 'x' ? '-inset-x-1 inset-y-0' : '-inset-y-1 inset-x-0')} />
    </div>
  );
}

/**
 * Expand: the panel covers the chat (the sidebar stays); the same button, Esc and ⌘⇧J bring the split back at its old width. One state per window
 * (`panelMaximized`). `blocked` is the reason it can change nothing here (a narrow window, chats side by side): the button stays, dimmed, and says so.
 */
export interface PanelExpand { expanded: boolean; blocked: string | null; toggle(): void }

/** ticket 1930: Files' views, where the other groups have their name. */
const VIEW_KEYS = { files: 'panel.files', changes: 'panel.diff', reports: undefined, opened: 'panel.details' } as const;
function FilesViews({ view, opened, onView }: { view: FilesViewName; /** Something is opened: without it there is no Opened tab. */ opened: boolean; onView(v: FilesViewName): void }) {
  const items = FILES_VIEWS.filter((v) => v !== 'opened' || opened).map((v) => {
    const id = VIEW_KEYS[v];
    return { value: v, label: v === 'files' ? WORDS.mac.allFiles : PANEL_MENU.tabLabel[TAB_OF_VIEW[v]], ...(id ? { keys: keysFor(id) } : {}), attrs: { 'data-files-view': v } };
  });
  return <Tabs label={PANEL_MENU.filesViews} variant="pill" items={items} value={view} onValueChange={onView} className="shrink" />;
}

/**
 * The group's header: its kind (icon and name, quiet) or its views, then the view's own tabs, then close. 40 px. Expand is in the header's right-click
 * menu, on its key and in the Changes toolbar; while the panel is expanded the way back stands here.
 */
function GroupHeader({ kind, popKind = kind, views, expand, onClose, onSlot }: {
  kind: PanelTab; popKind?: PanelTab; views?: ReactNode; expand: PanelExpand; onClose(): void; onSlot(el: HTMLElement | null): void;
}) {
  const Icon = KIND_ICON[kind];
  const name = PANEL_MENU.tabLabel[kind];
  const popOut = usePanelPopOut((s) => s.byTab[popKind]);
  const [menu, setMenu] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const expanded = expand.expanded && !expand.blocked;
  const keys = expand.blocked ? undefined : keysFor('panel.maximize');
  const entries: MenuEntry[] = menu ? menuModel([
    ...(popOut ? [{ kind: 'item', id: 'pop-out', label: ACTION_COPY.popOut, icon: PictureInPicture2, description: PANEL_MENU.popOutWhat[popKind], onSelect: () => popOut() } satisfies MenuEntry] : []),
    { kind: 'item', id: 'expand', label: expanded ? PANES.copy.restore : PANES.copy.expand, icon: expanded ? Minimize2 : Maximize2, disabled: !!expand.blocked, stays: true, ...(expand.blocked ? { tooltip: expand.blocked } : {}), ...(keys ? { keys } : {}), onSelect: expand.toggle },
    { kind: 'item', id: 'close', label: PANES.copy.close(name), icon: X, onSelect: onClose },
  ]) : [];
  return (
    <div ref={anchor} data-group-header={kind} onContextMenu={(e) => { if ((e.target as HTMLElement).closest('button, input, [role="tab"]')) return; e.preventDefault(); setMenu(true); }}
      className={cn('@container/group relative flex h-group-header shrink-0 items-center gap-1 border-b border-separator pr-1.5 [&_button]:app-no-drag', views ? 'pl-2' : 'pl-3')}>
      {/* ticket 1345: in a narrow pane (under 24rem) the name's word gives its room to the tabs; the icon stays (the section is named for readers). */}
      {views ?? (
        <span data-group-name className="flex shrink-0 items-center gap-1.5 pr-1 type-meta text-muted-foreground [&_svg]:size-icon-sm">
          <Icon aria-hidden /><span className="@max-sm/group:hidden">{name}</span>
        </span>
      )}
      <div ref={onSlot} data-group-tabs className="flex h-full min-w-0 flex-1 items-center gap-1" />
      <div className="flex shrink-0 items-center gap-0.5">
        {expanded ? (
          <Tooltip label={PANES.copy.restoreHint} {...(keys ? { keys } : {})}>
            <IconButton label={PANES.copy.restore} size="sm" variant="quiet" data-panel-expand={kind} aria-pressed onClick={expand.toggle}><Minimize2 /></IconButton>
          </Tooltip>
        ) : null}
        <Tooltip label={PANES.copy.close(name)}>
          <IconButton label={PANES.copy.close(name)} size="sm" variant="quiet" data-group-close={kind} data-pane-close={kind} onClick={onClose}><X /></IconButton>
        </Tooltip>
      </div>
      {menu ? <DropdownMenu label={PANES.copy.menu(name)} entries={entries} anchorRef={anchor} open onOpenChange={(o) => { if (!o) setMenu(false); }} /> : null}
    </div>
  );
}

/** One group: header and body, with the context its view draws its tabs through. */
function Group({ kind, view, expand, onClose, style, idBase }: {
  kind: GroupKind; view: ReactNode; expand: PanelExpand; onClose(emptied?: boolean): void; style: React.CSSProperties; idBase: string;
}) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const value = useMemo(() => ({ kind, slot, closeGroup: onClose }), [kind, slot, onClose]);
  return (
    <GroupContext.Provider value={value}>
      <section data-pane={kind} data-stack-id={kind} aria-label={PANEL_MENU.tabLabel[kind]} style={style} className="flex min-h-40 min-w-60 flex-col">
        <GroupHeader kind={kind} expand={expand} onClose={() => onClose()} onSlot={setSlot} />
        <div id={`${idBase}-panel-${kind}`} data-pane-body className="flex min-h-0 flex-1 flex-col">{view}</div>
      </section>
    </GroupContext.Provider>
  );
}

/** The views with something of the person's own in them (a picked file, filter words, a half-written comment, Undo revert): a switch only hides
 * them. Reports is not one: its page is a native view, drawn over anything that merely hides it. */
const KEPT_VIEWS: readonly FilesViewName[] = ['files', 'changes'];

/**
 * ticket 1930: Files holds the tree, the changes, the reports and what was opened from the chat, one at a time. The open items' tabs get a row of
 * their own under the header (four view names leave no room for them beside it).
 */
function FilesGroup({ views, chatKey, expand, onClose, style, idBase }: {
  views: Partial<Record<PanelTab, ReactNode>>; chatKey: string | null; expand: PanelExpand; onClose(emptied?: boolean): void; style: React.CSSProperties; idBase: string;
}) {
  const nothing = useNothingOpened(chatOfPaneKey(chatKey));
  const asked = useFilesView(chatKey);
  // Opened with nothing in it (its last item was closed) is not a page: the tree stands there.
  const view = asked === 'opened' && nothing ? 'files' : asked;
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [row, setRow] = useState<HTMLElement | null>(null);
  const opened = view === 'opened';
  const value = useMemo(() => ({ kind: 'files' as const, slot: opened ? row : slot, closeGroup: onClose, expand }), [opened, row, slot, onClose, expand]);
  const behind = useMemo(() => ({ kind: 'files' as const, slot: null, closeGroup: onClose, hidden: true, expand }), [onClose, expand]);
  // What this chat has had open so far; another chat starts again with the view it is on.
  const seen = useRef({ chat: chatKey, views: new Set<FilesViewName>() });
  if (seen.current.chat !== chatKey) seen.current = { chat: chatKey, views: new Set() };
  seen.current.views.add(view);
  const mounted = FILES_VIEWS.filter((v) => v === view || (KEPT_VIEWS.includes(v) && seen.current.views.has(v)));
  const onView = (v: FilesViewName) => { if (chatKey) usePaneStore.getState().setFilesView(chatKey, v); };
  /** Follow's key belongs to Opened, which is not there while nothing is opened: until then the group takes it, and Opened comes with the helper. */
  const onKeyDown = (e: ReactKeyboardEvent) => {
    const chat = chatOfPaneKey(chatKey);
    if (!nothing || !chat || e.defaultPrevented || isEditableTarget(e.target) || !matchShortcut(e.nativeEvent, keysFor('details.follow'))) return;
    e.preventDefault();
    detailsMemory.setFollow(chat, true);
    onView('opened');
  };
  return (
    <GroupContext.Provider value={value}>
      <section data-pane="files" data-stack-id="files" onKeyDown={onKeyDown} aria-label={PANEL_MENU.tabLabel.files} style={style} className="flex min-h-40 min-w-60 flex-col">
        <GroupHeader kind="files" popKind={TAB_OF_VIEW[view]} views={<FilesViews view={view} opened={!nothing} onView={onView} />} expand={expand} onClose={() => onClose()} onSlot={setSlot} />
        {opened ? <div ref={setRow} data-files-row className="flex h-group-header shrink-0 items-center gap-1 px-2 [&_button]:app-no-drag" /> : null}
        <div id={`${idBase}-panel-files`} data-pane-body data-view={view} className="relative flex min-h-0 flex-1 flex-col">
          {/* Hidden with `invisible`, not `display:none`: the kept view holds its size and scroll place, and takes no focus. */}
          {mounted.map((v) => (
            <div key={v} data-files-body={v} className={cn('absolute inset-0 flex flex-col', v !== view && 'invisible')}>
              <GroupContext.Provider value={v === view ? value : behind}>{views[TAB_OF_VIEW[v]] ?? null}</GroupContext.Provider>
            </div>
          ))}
        </div>
      </section>
    </GroupContext.Provider>
  );
}

/** The tiles: rows of groups by the plan for how many are open and how wide the area is. Sizes are weights kept per chat. */
export function PaneTiles({ kinds, width, chatKey, views, expand, closeGroup, idBase }: {
  kinds: readonly GroupKind[]; width: number; chatKey: string | null; views: Partial<Record<PanelTab, ReactNode>>;
  expand: PanelExpand; closeGroup(k: GroupKind, emptied?: boolean): void; idBase: string;
}) {
  const plan = useMemo(() => planTiles(kinds, width), [kinds.join(','), width]); // eslint-disable-line react-hooks/exhaustive-deps
  const saved = usePaneStore((s) => (chatKey ? s.sizes[chatKey]?.weights : undefined));
  if (!plan) return null;
  const resolved: Resolved = resolveWeights(plan, saved);
  const commit = (weights: Record<string, number>) => { if (chatKey) usePaneStore.getState().setWeights(chatKey, weights); };
  const reset = (ids: readonly string[]) => { if (chatKey) usePaneStore.getState().resetWeights(chatKey, ids); };
  const name = (k: GroupKind): string => PANEL_MENU.tabLabel[k];
  return (
    <div data-pane-tiles data-plan={plan.id} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden">
      {resolved.rows.map((row, ri) => (
        <Fragment key={row.key}>
          <div data-pane-row={ri} className="flex min-h-40 min-w-0" style={{ flex: `${row.weight} 1 0%` }}>
            {row.cells.map((cell, ci) => (
              <Fragment key={cell.kind}>
                {cell.kind === 'files' ? (
                  <FilesGroup views={views} chatKey={chatKey} expand={expand} idBase={idBase} onClose={(emptied) => closeGroup(cell.kind, emptied)} style={{ flex: `${cell.weight} 1 0%` }} />
                ) : (
                  <Group kind={cell.kind} view={views[cell.kind] ?? null} expand={expand} idBase={idBase} onClose={(emptied) => closeGroup(cell.kind, emptied)}
                    style={{ flex: `${cell.weight} 1 0%` }} />
                )}
                {ci < row.cells.length - 1 ? (
                  <Divider axis="x" label={PANES.copy.divider(name(cell.kind), name(row.cells[ci + 1]!.kind))} ids={[cell.key, row.cells[ci + 1]!.key]}
                    onCommit={commit} onReset={() => reset([cell.key, row.cells[ci + 1]!.key])} />
                ) : null}
              </Fragment>
            ))}
          </div>
          {ri < resolved.rows.length - 1 ? (
            <Divider axis="y" label={PANES.copy.divider(name(row.cells[0]!.kind), name(resolved.rows[ri + 1]!.cells[0]!.kind))} ids={[rowKey(plan, ri), rowKey(plan, ri + 1)]}
              onCommit={commit} onReset={() => reset([rowKey(plan, ri), rowKey(plan, ri + 1)])} />
          ) : null}
        </Fragment>
      ))}
    </div>
  );
}
