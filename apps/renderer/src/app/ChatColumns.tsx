import { GROUPS, LAYOUT, PANES } from '#config';
import { Fragment, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { cn } from '../lib/cn';
import { useElementWidth } from '../lib/useElementWidth';
import { chatsPerRow, columnPlan } from '../shell/layout';
import { CHAT_DRAG_MIME, getDraggedChat } from '../store/columns';
import { selectActiveSessionId, selectPanelOpen } from '../store/selectors';
import { ChatScopeProvider } from '../store/chatScope';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { usePrefs } from '../theme/prefs';
import { IconButton, ResizeHandle } from '../ui';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { ChatView } from './ChatView';
import { ErrorBoundary } from './ErrorBoundary';
import { dragGroupWeights, type GroupNeed, planRow } from '../panes/groupBudget';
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
  const fit = plan.fit < 2 ? 1 : tall ? LAYOUT.columns.max : LAYOUT.columns.perRow;
  useEffect(() => { actions.setColumnFit(fit); }, [actions, fit]);
  const saved = useIdx((s) => (s.activeProjectId ? s.columns[s.activeProjectId] : undefined));
  const active = useIdx(selectActiveSessionId);
  const cols = useMemo(() => saved ?? { slots: [active], focus: 0 }, [saved, active]);
  const multi = projectId !== null && fit > 1 && cols.slots.length > 1;
  const shown = multi ? cols.slots.map((_, i) => i) : [cols.focus];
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
  // Each row is planned on its own; a row the focus is not in folds from its first chat.
  const perRow = multi && width ? chatsPerRow(cols.slots.length, width, height, GROUPS.chatMin) : cols.slots.length;
  const rows = multi && width ? Array.from({ length: Math.ceil(cols.slots.length / perRow) }, (_, r) => {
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
  // ticket 1917: a column keeps its key when its new-chat page becomes the chat its first send made, so the message box is not rebuilt
  // (what is typed meanwhile, and a failed first message, stay in it). Any other change of chat is a new key.
  const store = useIdxStore();
  const keyed = useRef(new Map<number, { chat: string | null; key: string }>());
  const columnKey = (slot: number): string => {
    const chat = cols.slots[slot] ?? null;
    const was = keyed.current.get(slot);
    const key = was && (was.chat === chat || (was.chat === null && chat === store.getState().draftBecame?.to)) ? was.key : chat ?? `draft-${slot}`;
    keyed.current.set(slot, { chat, key });
    return key;
  };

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
    <ColumnsDropZone enabled={fit > 1} onRow={cols.slots} boxRef={box} overflow={row?.overflow ?? false} multi={multi}>
      <div data-chat-rows={twoRows || undefined} className={twoRows ? 'flex min-h-0 shrink-0 flex-wrap content-start' : 'contents'} style={rowsWidth !== null ? { width: rowsWidth } : undefined}>
      {shown.map((slot, k) => {
        const g = row?.groups[slot];
        const rowEnd = (slot + 1) % perRow === 0;
        // Flat siblings, broken into rows by a zero-height full-width mark: a chat that moves between rows is never rebuilt.
        return (
          <Fragment key={columnKey(slot)}>
          <ErrorBoundary label="This chat">
            <ChatGroup slot={slot} chat={cols.slots[slot] ?? null} count={shown.length} focused={slot === cols.focus}
              width={g?.width ?? null} chatWidth={g?.chat ?? null} panesWidth={g?.panes ?? 0} paneCols={g?.cols ?? 0} owners={owners} chatTitles={chatTitles}
              twoRows={twoRows} topRow={!twoRows || slot < perRow} divider={multi && g && !rowEnd && k < shown.length - 1 ? (
                <ResizeHandle orientation="vertical" label={GROUPS.copy.resize(slot + 1, slot + 2)} direction={1}
                  value={g.width} min={GROUPS.chatMin} max={g.width + (row?.groups[slot + 1]?.width ?? 0) - GROUPS.chatMin}
                  defaultValue={g.width}
                  onChange={(v) => onDividerDrag(slot, v)}
                  onReset={() => actions.setColumnWeights(undefined)}
                  onDragChange={(d) => { if (d) frozen.current = row!.groups.map((x) => x.width); }}
                  // ticket 1487: inside the column's right edge. The column sheet is overflow-hidden (rounded corner, styles.css), so a handle centred on the edge (translate-x-1/2) lost its outer half and could be grabbed on 3 of 6 px.
                  className="app-no-drag absolute inset-y-0 right-0 layer-float" />
              ) : null} />
          </ErrorBoundary>
          {twoRows && rowEnd && k < shown.length - 1 ? <div aria-hidden data-row-break className="h-0 basis-full" /> : null}
          </Fragment>
        );
      })}
      </div>
    </ColumnsDropZone>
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

function ChatGroup({ slot, chat, count, focused, width, chatWidth, panesWidth, paneCols, owners, chatTitles, divider, twoRows, topRow }: {
  slot: number; chat: string | null; count: number; focused: boolean; width: number | null; chatWidth: number | null; panesWidth: number; paneCols: number; twoRows: boolean; topRow: boolean;
  owners: ReturnType<typeof liveOwners>; chatTitles: readonly string[]; divider: ReactNode;
}) {
  const actions = useActions();
  const take = () => { if (!focused) actions.focusColumn(slot); };
  const multi = count > 1;
  const el = useRef<HTMLElement>(null);
  // A group that takes focus (a click, ⌥⌘← / ⌥⌘→, Open beside) is brought into view when the row scrolls sideways.
  useEffect(() => { if (focused && multi) el.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: scrollGlide() }); }, [focused, multi]);
  const scope = useMemo(() => ({ sessionId: chat, focused, column: slot, columns: count, rail: false }), [chat, focused, slot, count]);
  return (
    <section ref={el} aria-label={multi ? `Chat ${slot + 1}` : 'Chat'} data-chat-column={slot} data-focused={focused || undefined} data-columns={count} data-top-row={(multi && topRow) || undefined}
      onPointerDownCapture={take} onFocusCapture={take}
      style={multi && width !== null ? { width } : undefined}
      className={cn('relative flex min-h-0 min-w-0', multi ? 'shrink-0 snap-start border-r border-separator last:border-r-0' : 'flex-1', twoRows && 'h-1/2 border-b')}>
      <ChatScopeProvider value={scope}>
        <div data-group-chat className="flex min-h-0 min-w-0 shrink-0 flex-col" style={multi && chatWidth !== null ? { width: chatWidth } : { flex: '1 1 0%' }}>
          <ChatView />
        </div>
        {multi && panesWidth > 0 ? <GroupPanes slot={slot} chat={chat} focused={focused} width={panesWidth} maxCols={paneCols} owners={owners} chatTitles={chatTitles} /> : null}
      </ChatScopeProvider>
      {divider}
    </section>
  );
}

/** A sidebar chat dragged over the chat area offers "Open beside" on the right edge; dropping opens it there. */
function ColumnsDropZone({ enabled, onRow, boxRef, overflow, multi, children }: { enabled: boolean; onRow: readonly (string | null)[]; boxRef: React.RefObject<HTMLDivElement | null>; overflow: boolean; multi: boolean; children: ReactNode }) {
  const actions = useActions();
  const over = useRef(0);
  const [zone, setZone] = useState<'off' | 'open' | 'already'>('off');
  const isChat = (e: React.DragEvent) => e.dataTransfer.types.includes(CHAT_DRAG_MIME);
  // ticket 1773: a chat already on the row cannot open beside itself, so the zone says so and takes no drop (never a silent no-op).
  const already = () => { const id = getDraggedChat(); return id !== null && onRow.includes(id); };
  const show = (on: boolean) => setZone(on ? (already() ? 'already' : 'open') : 'off');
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
    <div className="relative flex min-h-0 min-w-0 flex-1">
      {overflow && edges.left ? <RowEdge side="left" onStep={() => step(-1)} /> : null}
      {overflow && edges.right ? <RowEdge side="right" onStep={() => step(1)} /> : null}
      <div ref={boxRef} data-chat-columns data-chat-groups={multi || undefined} data-overflow={overflow || undefined} onScroll={overflow ? readEdges : undefined}
        className={cn('relative flex min-h-0 min-w-0 flex-1', overflow ? 'scroll-smooth snap-x snap-proximity overflow-x-auto overflow-y-hidden' : 'overflow-hidden')}
        onDragEnter={(e) => { if (enabled && isChat(e)) { over.current += 1; show(true); } }}
        onDragLeave={(e) => { if (enabled && isChat(e)) { over.current = Math.max(0, over.current - 1); if (over.current === 0) show(false); } }}
        onDragOver={(e) => { if (enabled && isChat(e) && !already()) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } }}
        onDrop={(e) => {
          if (!enabled || !isChat(e)) return;
          over.current = 0; show(false);
          if (already()) return;
          e.preventDefault();
          const id = e.dataTransfer.getData(CHAT_DRAG_MIME);
          if (id) actions.openInColumn(id);
        }}>
        {children}
      </div>
      <div aria-hidden data-on={zone !== 'off'} data-zone={zone} data-testid="column-drop-hint"
        className="pointer-events-none absolute inset-y-2 right-2 layer-popup hidden w-1/4 min-w-40 items-center justify-center rounded-lg border-2 border-dashed border-ring/60 bg-background/80 text-sm font-medium text-foreground data-[on=true]:flex data-[zone=already]:border-border data-[zone=already]:text-muted-foreground">
        {zone === 'already' ? GROUPS.copy.alreadyOpen : GROUPS.copy.dropBeside.right}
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
