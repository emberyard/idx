import { GROUPS, LAYOUT, PANES } from '#config';
import { type CSSProperties, Fragment, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { cn } from '../lib/cn';
import { useElementWidth } from '../lib/useElementWidth';
import { chatsPerRow, columnPlan } from '../shell/layout';
import { CHAT_DRAG_MIME, type ColumnsState, getDraggedChat, isHeaderDrag, NEW_CHAT_DRAG } from '../store/columns';
import { selectActiveSessionId, selectPanelOpen } from '../store/selectors';
import { ChatScopeProvider } from '../store/chatScope';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { usePrefs } from '../theme/prefs';
import { IconButton, ResizeHandle } from '../ui';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { ChatView } from './ChatView';
import { ErrorBoundary } from './ErrorBoundary';
import { dragGroupWeights, type GroupNeed, minOf, planRow, splitGroup } from '../panes/groupBudget';
import { basePlace, type Box, type Divider, type Place, placeBoxes, placeChatAt, type Spot, withSizes } from '../store/placement';
import { groupKey, usePaneStore } from '../panes/paneStore';
import { hasPane, type PaneLayout } from '../panes/paneLayout';
import { groupKinds } from '../panes/tiling';
import { GroupPanes, liveOwners } from '../panel/GroupPanes';
import { scrollGlide } from '../lib/flip';

/**
 * ticket 217, ticket 1273, ticket 2029: the chat area is a row of chat groups (two rows on a tall window) on the one sheet. A group is one chat (its own header with its pane buttons and close,
 * its thread, draft and composer) and the panes that belong to it, to its right. One group is focused: a quiet bar over its top edge;
 * every window key, Send, Stop and the caret belong to it, and pointing or tabbing into a group focuses it first (capture phase), so a
 * click can never act on another chat. Closing a group never stops its chat.
 *
 * Width (groupBudget): a chat never goes under `GROUPS.chatMin`, a pane column never under `GROUPS.paneMin`. When the row does not
 * fit, the groups' pane columns fold into tabs (farthest from the focus first), then the row scrolls sideways; nothing is crushed.
 * One chat alone keeps the window's docked panel (AppShell), exactly as before.
 */
export function ChatColumns() {
  const projectId = useIdx((s) => s.activeProjectId);
  const enabled = usePrefs((p) => p.chatColumns);
  const box = useRef<HTMLDivElement>(null);
  const width = useElementWidth(box);
  // Whether chats can sit side by side is judged on the room the window gives the chat area, panel included: the window's docked panel
  // steps aside as soon as the row has two chats, so measuring only what is left beside it would never let the row start.
  const room = useRoomWidth(box, width);
  const height = useHeight(box);
  const actions = useActions();
  const plan = columnPlan(room, enabled && projectId !== null);
  // Every chat on the row stays on screen (the row scrolls), so "fit" means: room to open one beside (two chats at their minimum).
  // ticket 2029: a window tall enough for two rows holds twice as many.
  const tall = height >= 2 * LAYOUT.columns.rowMinHeight;
  const saved = useIdx((s) => (s.activeProjectId ? s.columns[s.activeProjectId] : undefined));
  // Chats can also stand above each other, so a narrow but tall area holds more than one too (placed by hand only; a plain row needs the width).
  const stacks = enabled && projectId !== null && (room ?? 0) >= GROUPS.placedMinWidth && height >= 2 * GROUPS.chatMinHeight;
  const placeable = plan.fit >= 2 || stacks;
  const placed = saved?.place !== undefined || saved?.full === true;
  const fit = placed ? (placeable ? LAYOUT.columns.max : 1) : plan.fit < 2 ? 1 : tall ? LAYOUT.columns.max : LAYOUT.columns.perRow;
  useEffect(() => { actions.setColumnFit(fit); }, [actions, fit]);
  const active = useIdx(selectActiveSessionId);
  const cols = useMemo(() => saved ?? { slots: [active], focus: 0 }, [saved, active]);
  const multi = projectId !== null && fit > 1 && cols.slots.length > 1;
  const shown = multi ? cols.slots.map((_, i) => i) : [cols.focus];
  const areaWidth = (multi ? width : room) ?? 0;
  useEffect(() => { actions.setChatArea(placeable && areaWidth > 0 ? { width: areaWidth, height } : null); }, [actions, placeable, areaWidth, height]);
  useEffect(() => () => actions.setChatArea(null), [actions]);
  // The window's own panel steps aside while the panes live in the groups.
  useEffect(() => { usePaneStore.getState().setGroupsOn(multi); return () => usePaneStore.getState().setGroupsOn(false); }, [multi]);
  const keys = cols.slots.map((chat) => groupKey(chat, projectId));
  const byChat = usePaneStore((s) => s.byChat);
  const hidden = usePaneStore((s) => s.hidden);
  const panelOpen = useIdx(selectPanelOpen);
  const tab = useIdx((s) => s.rightPanel.tab);
  const layouts: PaneLayout[] = keys.map((k, i) => {
    const l = k ? byChat[k] : undefined;
    const on = i === cols.focus ? panelOpen : !!l && !(k && hidden[k]);
    return on ? (l && l.columns.length > 0 ? l : { columns: [{ id: 'asked', size: 1, stacks: [{ id: 'asked', size: 1, tabs: [tab], active: tab }] }] }) : { columns: [] };
  });
  // What each group has open: Details (a fixed column) and the pane area (any group of tools).
  const needs: GroupNeed[] = layouts.map((l) => ({ details: hasPane(l, 'info'), panes: groupKinds(l).length > 0 }));
  // ticket 1403: a row of chats keeps Details at the default width (the dragged width is for the one chat beside it).
  const opts = { chatMin: GROUPS.chatMin, detailsPx: PANES.detailsRowWidth, paneMin: GROUPS.paneMin, chatIdeal: GROUPS.chatIdeal, colIdeal: PANES.colIdeal };
  const placedOpts = { ...opts, chatMin: GROUPS.placedMinWidth };
  // Each row is planned on its own; a row the focus is not in folds from its first chat.
  const tree = multi && width && placed ? basePlace(cols, { width, height }) : null;
  const laid = tree && width ? placeBoxes(tree, { width, height }, needs.map((n) => minOf(n, placedOpts))) : null;
  const full = laid !== null && cols.full === true;
  const perRow = multi && width ? chatsPerRow(cols.slots.length, width, height, GROUPS.chatMin) : cols.slots.length;
  const rows = multi && width && !laid ? Array.from({ length: Math.ceil(cols.slots.length / perRow) }, (_, r) => {
    const from = r * perRow;
    const to = from + perRow;
    const focus = cols.focus >= from && cols.focus < to ? cols.focus - from : 0;
    return planRow(width, needs.slice(from, to), focus, opts, cols.weights?.slice(from, to));
  }) : null;
  const row = rows ? { groups: rows.flatMap((r) => r.groups), overflow: rows.some((r) => r.overflow) } : null;
  const twoRows = (rows?.length ?? 0) > 1;
  // Two rows wrap inside a box as wide as the longest row, never the screen: a row that does not fit scrolls sideways with the other.
  const rowsWidth = twoRows && width ? Math.max(width, ...rows!.map((r) => r.width)) : null;
  const filesViews = usePaneStore((s) => s.filesViews);
  const owners = liveOwners(layouts, cols.focus, keys.map((k) => !!k && filesViews[k] === 'reports'));
  const chatTitles = useIdx(useShallow((s) => cols.slots.map((c) => (c ? s.sessions[c]?.title ?? '' : ''))));
  // A chat keeps its key wherever it stands, and the page keeps the chats in the order they came (`order` and the boxes put them in place):
  // a chat that moves is never rebuilt nor taken out of the page, so its text, scroll place, stream and terminal go on.
  // ticket 1917: a column keeps its key when its new-chat page becomes the chat its first send made, so the message box is not rebuilt
  // (what is typed meanwhile, and a failed first message, stay in it). Any other change of chat is a new key.
  const store = useIdxStore();
  const keyed = useRef<{ keys: Map<string | null, string>; order: string[]; drafts: number }>({ keys: new Map(), order: [], drafts: 0 });
  const kept = keyed.current;
  const became = store.getState().draftBecame?.to;
  const slotKeys = cols.slots.map((chat) => {
    const was = kept.keys.get(chat);
    if (was !== undefined) return was;
    const draft = chat !== null && chat === became && !cols.slots.includes(null) ? kept.keys.get(null) : undefined;
    return draft ?? chat ?? `draft-${++kept.drafts}`;
  });
  kept.keys = new Map(cols.slots.map((chat, i) => [chat, slotKeys[i]!]));
  const order = kept.order.filter((k) => slotKeys.includes(k));
  slotKeys.forEach((k, i) => { if (!order.includes(k)) order.splice(i === 0 ? 0 : order.indexOf(slotKeys[i - 1]!) + 1, 0, k); });
  kept.order = order;
  const drawn = shown.length === cols.slots.length ? order.map((k) => slotKeys.indexOf(k)) : shown;

  // A divider drag works from the widths at its start (no compounding).
  const frozen = useRef<number[]>([]);
  const onDividerDrag = useCallback((i: number, leftPx: number) => {
    if (!row) return;
    // Weights are relative inside a row: only the dragged row's are rewritten.
    const from = Math.floor(i / perRow) * perRow;
    const mins = row.groups.slice(from, from + perRow).map((g) => g.min);
    const dragged = dragGroupWeights(frozen.current.slice(from, from + perRow), mins, i - from, leftPx);
    const next = frozen.current.map((w, k) => dragged[k - from] ?? (cols.weights?.[k] ?? w));
    actions.setColumnWeights(next);
  }, [actions, row, perRow, cols.weights]);

  return (
    <ColumnsDropZone enabled={placeable} cols={cols} area={{ width: areaWidth, height }} projectId={projectId} boxRef={box} overflow={full ? false : laid?.overflow ?? row?.overflow ?? false} multi={multi} placed={laid !== null}>
      <div data-chat-rows={twoRows || undefined} className={twoRows ? 'flex min-h-0 shrink-0 flex-wrap content-start' : 'contents'} style={rowsWidth !== null ? { width: rowsWidth } : undefined}>
      {drawn.map((slot) => {
        const g = row?.groups[slot];
        const rowEnd = (slot + 1) % perRow === 0;
        const last = slot === shown[shown.length - 1];
        const own = laid?.boxes[slot];
        const fills = full && slot === cols.focus;
        const at = own && width ? (fills ? { left: 0, top: 0, width, height } : own) : null;
        const parts = at ? splitGroup(at.width, needs[slot]!, placedOpts) : null;
        // Behind a filled view the others keep their place and stay as they are; their panes (a page, a shell) are not drawn twice.
        const away = full && !fills;
        // Flat siblings, broken into rows by a zero-height full-width mark: a chat that moves between rows is never rebuilt.
        return (
          <Fragment key={slotKeys[slot]}>
            <ChatGroup slot={slot} chat={cols.slots[slot] ?? null} count={shown.length} focused={slot === cols.focus}
              width={g?.width ?? null} chatWidth={parts ? null : g?.chat ?? null} panesWidth={away ? 0 : parts?.panes ?? g?.panes ?? 0} paneCols={parts?.cols ?? g?.cols ?? 0} owners={owners} chatTitles={chatTitles}
              twoRows={twoRows} last={last} at={at} away={away} edgeRight={at !== null && at.left + at.width < (width ?? 0)} edgeBottom={at !== null && at.top + at.height < height}
              tuck={parts !== null && parts.chat < GROUPS.tuckPanelsBelow} divider={row && multi && g && !rowEnd && !last ? (
                <ResizeHandle orientation="vertical" label={GROUPS.copy.resize(slot + 1, slot + 2)} direction={1}
                  value={g.width} min={GROUPS.chatMin} max={g.width + (row?.groups[slot + 1]?.width ?? 0) - GROUPS.chatMin}
                  defaultValue={g.width}
                  onChange={(v) => onDividerDrag(slot, v)}
                  onReset={() => actions.setColumnWeights(undefined)}
                  onDragChange={(d) => { if (d) frozen.current = row!.groups.map((x) => x.width); }}
                  // ticket 1487: inside the column's right edge. The column sheet is overflow-hidden (rounded corner, styles.css), so a handle centred on the edge (translate-x-1/2) lost its outer half and could be grabbed on 3 of 6 px.
                  className="app-no-drag absolute inset-y-0 right-0 layer-float" />
              ) : null} />
          {twoRows && rowEnd && !last ? <div aria-hidden data-row-break style={{ order: slot }} className="h-0 basis-full" /> : null}
          </Fragment>
        );
      })}
      </div>
      {tree && laid && !full ? laid.dividers.map((d) => <PlaceDivider key={`${d.dir}${d.path.join('.')}:${d.at}`} d={d} place={tree} />) : null}
    </ColumnsDropZone>
  );
}

/** The bar between two neighbours of a placed layout: it changes the room those two have, nothing else. */
function PlaceDivider({ d, place }: { d: Divider; place: Place }) {
  const actions = useActions();
  const start = useRef<{ sizes: number[]; place: Place } | null>(null);
  const size = d.sizes[d.at]!; const pair = size + d.sizes[d.at + 1]!;
  const row = d.dir === 'row';
  const first = d.at + 1;
  const put = (v: number) => { const from = start.current ?? { sizes: d.sizes, place }; actions.setChatPlace(withSizes(from.place, d.path, dragGroupWeights(from.sizes, d.mins, d.at, v))); };
  return (
    <div data-place-divider={d.dir} className="absolute layer-float" style={row ? { left: d.box.left, top: d.box.top, height: d.box.height } : { left: d.box.left, top: d.box.top, width: d.box.width }}>
      <ResizeHandle orientation={row ? 'vertical' : 'horizontal'} label={row ? GROUPS.copy.resize(first, first + 1) : GROUPS.copy.resizeStacked(first, first + 1)} direction={1}
        value={size} min={d.mins[d.at]!} max={pair - d.mins[d.at + 1]!} defaultValue={size} onChange={put}
        onReset={() => actions.setChatPlace(withSizes(place, d.path, d.sizes.map(() => 1)))}
        onDragChange={(on) => { start.current = on ? { sizes: d.sizes, place } : null; }}
        className={cn('app-no-drag', row ? '-translate-x-1/2' : '-translate-y-1/2')} />
    </div>
  );
}

/** The chat area's width plus a docked window panel beside it (the shell column holds the chat area; the panel sits next to it). */
function useRoomWidth(box: React.RefObject<HTMLDivElement | null>, width: number | null): number | null {
  const [room, setRoom] = useState<number | null>(null);
  useLayoutEffect(() => {
    const shell = box.current?.closest<HTMLElement>('[data-testid="shell-column"]');
    if (!shell) { setRoom(null); return undefined; }
    const read = () => {
      const aside = shell.parentElement?.querySelector<HTMLElement>(':scope > aside[data-placement="dock"]');
      const w = shell.getBoundingClientRect().width + (aside?.getBoundingClientRect().width ?? 0);
      setRoom(w > 0 ? Math.round(w) : null);
    };
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(read);
    ro.observe(shell);
    return () => ro.disconnect();
  }, [box]);
  return room ?? width;
}

/** The chat area's height (0 until measured): two rows of columns need it. */
function useHeight(box: React.RefObject<HTMLDivElement | null>): number {
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    setHeight(el.clientHeight);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [box]);
  return height;
}

function ChatGroup({ slot, chat, count, focused, width, chatWidth, panesWidth, paneCols, owners, chatTitles, divider, twoRows, last, at, away, edgeRight, edgeBottom, tuck }: {
  slot: number; chat: string | null; count: number; focused: boolean; width: number | null; chatWidth: number | null; panesWidth: number; paneCols: number; twoRows: boolean; last: boolean;
  /** Its box in a placed layout; null = it stands in the row. */ at: Box | null; /** Another chat fills the view. */ away: boolean; edgeRight: boolean; edgeBottom: boolean; /** Too narrow for its panel buttons. */ tuck: boolean;
  owners: ReturnType<typeof liveOwners>; chatTitles: readonly string[]; divider: ReactNode;
}) {
  const actions = useActions();
  const take = () => { if (!focused) actions.focusColumn(slot); };
  const multi = count > 1;
  const el = useRef<HTMLElement>(null);
  // A group that takes focus (a click, ⌥⌘← / ⌥⌘→, Open beside) is brought into view when the row scrolls sideways.
  useEffect(() => { if (focused && multi) el.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: scrollGlide() }); }, [focused, multi]);
  const scope = useMemo(() => ({ sessionId: chat, focused, column: slot, columns: count, rail: false, tuck }), [chat, focused, slot, count, tuck]);
  return (
    <section ref={el} aria-label={multi ? `Chat ${slot + 1}` : 'Chat'} data-chat-column={slot} data-focused={focused || undefined} data-columns={count} data-placed={at !== null || undefined} data-short={(at !== null && at.height < GROUPS.shortBelow) || undefined} inert={away || undefined}
      onPointerDownCapture={take} onFocusCapture={take}
      style={at ? { left: at.left, top: at.top, width: at.width, height: at.height, '--placed-h': `${at.height}px` } as CSSProperties : multi ? { order: slot, ...(width !== null ? { width } : {}) } : undefined}
      className={cn('flex min-h-0 min-w-0 border-separator', at ? cn('absolute', edgeRight && 'border-r', edgeBottom && 'border-b', away && 'invisible') : cn('relative', multi ? cn('shrink-0 snap-start', !last && 'border-r') : 'flex-1', twoRows && 'h-1/2 border-b'))}>
      <ErrorBoundary label="This chat">
      <ChatScopeProvider value={scope}>
        <div data-group-chat className="flex min-h-0 min-w-0 shrink-0 flex-col" style={multi && chatWidth !== null ? { width: chatWidth } : { flex: '1 1 0%' }}>
          <ChatView />
        </div>
        {multi && panesWidth > 0 ? <GroupPanes slot={slot} chat={chat} focused={focused} width={panesWidth} maxCols={paneCols} owners={owners} chatTitles={chatTitles} /> : null}
      </ChatScopeProvider>
      </ErrorBoundary>
      {divider}
    </section>
  );
}

/** What the chat area says while a chat is dragged over it: where the chat would stand, or why it cannot. */
interface DropHint { kind: 'open' | 'already' | 'refused'; text: string; box: Box; at: number; spot: Spot }

/** Which part of the chat under the pointer: its nearest edge, or its middle. */
function spotIn(r: DOMRect, x: number, y: number): Spot {
  if (r.width === 0 || r.height === 0) return 'right';
  const d = { left: (x - r.left) / r.width, right: (r.right - x) / r.width, top: (y - r.top) / r.height, bottom: (r.bottom - y) / r.height };
  const near = (Object.keys(d) as (keyof typeof d)[]).sort((a, b) => d[a] - d[b])[0]!;
  return d[near] > GROUPS.dropEdgeShare ? 'middle' : near;
}

/** A chat (a sidebar row, or an open chat by its header) dragged over the chat area goes to an edge of the chat under the pointer, or to its middle; the place is drawn and named before the drop. */
function ColumnsDropZone({ enabled, cols, area, projectId, boxRef, overflow, multi, placed, children }: { enabled: boolean; cols: ColumnsState; area: { width: number; height: number }; projectId: string | null; boxRef: React.RefObject<HTMLDivElement | null>; overflow: boolean; multi: boolean; placed: boolean; children: ReactNode }) {
  const actions = useActions();
  const store = useIdxStore();
  const over = useRef(0);
  const outer = useRef<HTMLDivElement>(null);
  const [hint, setHint] = useState<DropHint | null>(null);
  const isChat = (e: React.DragEvent) => e.dataTransfer.types.includes(CHAT_DRAG_MIME);
  const read = (e: React.DragEvent): DropHint | null => {
    const under = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-chat-column]') : null;
    const el = under ?? boxRef.current?.querySelector<HTMLElement>(`[data-chat-column="${cols.focus}"]`);
    const frame = outer.current?.getBoundingClientRect();
    if (!el || !frame) return null;
    const at = Number(el.dataset.chatColumn);
    const r = el.getBoundingClientRect();
    const spot = spotIn(r, e.clientX, e.clientY);
    // Half of that chat for an edge, all of it for the middle; cut to what is on screen.
    const left = Math.max(frame.left, spot === 'right' ? r.left + r.width / 2 : r.left); const top = Math.max(frame.top, spot === 'bottom' ? r.top + r.height / 2 : r.top);
    const right = Math.min(frame.right, spot === 'left' ? r.left + r.width / 2 : r.right); const bottom = Math.min(frame.bottom, spot === 'top' ? r.top + r.height / 2 : r.bottom);
    const box = { left: left - frame.left, top: top - frame.top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
    // The dragged chat's id is unknown when the drag began in another window: the drop itself checks it then.
    const id = getDraggedChat();
    const chat = id === NEW_CHAT_DRAG ? null : id;
    const sess = chat ? store.getState().sessions[chat] : undefined;
    const no = (text: string): DropHint => ({ kind: 'refused', text, box, at, spot });
    if (sess && sess.projectId !== projectId) return no(GROUPS.copy.otherProject);
    const known = id !== null && cols.slots.includes(chat);
    const result = placeChatAt(cols, area, id === null ? NEW_CHAT_DRAG : chat, at, spot);
    // ticket 1773: a chat cannot go beside itself: the zone says so and takes no drop (never a silent no-op). Its own header starts there, so it says nothing.
    if (result === 'same') return isHeaderDrag() ? null : { ...no(GROUPS.copy.alreadyOpen), kind: 'already' };
    if (result === 'noRoom') return no(GROUPS.copy.noRoom);
    if (result === 'tooMany') return no(GROUPS.copy.tooMany(LAYOUT.columns.max));
    return { kind: 'open', text: (known ? GROUPS.copy.dropMove : GROUPS.copy.dropBeside)[spot], box, at, spot };
  };
  const show = (next: DropHint | null) => setHint((h) => (JSON.stringify(h) === JSON.stringify(next) ? h : next));
  // ticket 1273: a row wider than the window scrolls sideways; each edge with more chats beyond it says so and steps one chat over.
  const [edges, setEdges] = useState({ left: false, right: false });
  const readEdges = useCallback(() => {
    const el = boxRef.current;
    if (!el) return;
    const left = el.scrollLeft > 1; const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
  }, [boxRef]);
  useEffect(() => { readEdges(); }, [overflow, readEdges]);
  const step = (dir: -1 | 1) => {
    const el = boxRef.current;
    if (!el) return;
    const groups = [...el.querySelectorAll<HTMLElement>(':scope > * > [data-chat-column], :scope > [data-chat-column]')];
    const x = el.scrollLeft;
    const lefts = groups.map((g) => g.offsetLeft).sort((a, b) => a - b);
    const next = dir > 0 ? lefts.find((l) => l > x + 1) : lefts.reverse().find((l) => l < x - 1);
    el.scrollTo({ left: next ?? (dir > 0 ? el.scrollWidth : 0), behavior: scrollGlide() });
  };
  return (
    <div ref={outer} className="relative flex min-h-0 min-w-0 flex-1">
      {overflow && edges.left ? <RowEdge side="left" onStep={() => step(-1)} /> : null}
      {overflow && edges.right ? <RowEdge side="right" onStep={() => step(1)} /> : null}
      <div ref={boxRef} data-chat-columns data-chat-groups={multi || undefined} data-overflow={overflow || undefined} onScroll={overflow ? readEdges : undefined}
        className={cn('relative flex min-h-0 min-w-0 flex-1', overflow ? (placed ? 'scroll-smooth overflow-auto' : 'scroll-smooth snap-x snap-proximity overflow-x-auto overflow-y-hidden') : 'overflow-hidden')}
        onDragEnter={(e) => { if (enabled && isChat(e)) { over.current += 1; show(read(e)); } }}
        onDragLeave={(e) => { if (enabled && isChat(e)) { over.current = Math.max(0, over.current - 1); if (over.current === 0) show(null); } }}
        onDragOver={(e) => {
          if (!enabled || !isChat(e)) return;
          const next = read(e);
          show(next);
          if (next?.kind === 'open') { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; return; }
          // A message box would take the dragged title as typed text.
          if (e.target instanceof Element && e.target.closest('textarea, input, [contenteditable="true"]')) { e.preventDefault(); e.dataTransfer.dropEffect = 'none'; }
        }}
        onDrop={(e) => {
          if (!enabled || !isChat(e)) return;
          const to = read(e);
          over.current = 0; show(null);
          if (to?.kind !== 'open') return;
          e.preventDefault();
          const id = e.dataTransfer.getData(CHAT_DRAG_MIME);
          if (id) actions.placeChat(id === NEW_CHAT_DRAG ? null : id, to.at, to.spot);
        }}>
        {children}
      </div>
      <div aria-hidden data-on={hint !== null} data-zone={hint?.kind ?? 'off'} data-spot={hint?.spot} data-testid="column-drop-hint" style={hint?.box}
        className="pointer-events-none absolute layer-popup hidden items-center justify-center rounded-lg border-2 border-dashed border-ring/60 bg-background/80 p-2 text-center text-sm font-medium text-foreground data-[on=true]:flex data-[zone=already]:border-border data-[zone=already]:text-muted-foreground data-[zone=refused]:border-border data-[zone=refused]:text-muted-foreground">
        {hint?.text}
      </div>
    </div>
  );
}

/** The edge of a row that scrolls: a soft shade over the chats beyond it and one quiet button that steps one chat over. */
function RowEdge({ side, onStep }: { side: 'left' | 'right'; onStep: () => void }) {
  const label = side === 'left' ? GROUPS.copy.scrollLeft : GROUPS.copy.scrollRight;
  return (
    <div data-row-edge={side} className={cn('pointer-events-none absolute inset-y-0 layer-popup flex w-12 items-center', side === 'left' ? 'left-0 justify-start bg-linear-to-r' : 'right-0 justify-end bg-linear-to-l', 'from-background to-transparent')}>
      <IconButton label={label} tooltip size="sm" variant="subtle" className="pointer-events-auto mx-1" onClick={onStep}>
        {side === 'left' ? <ChevronLeft /> : <ChevronRight />}
      </IconButton>
    </div>
  );
}
