import { LAYOUT } from '#config';
import { type ReactNode, useCallback, useEffect, useMemo, useRef } from 'react';
import { cn } from '../lib/cn';
import { useElementWidth } from '../lib/useElementWidth';
import { columnPlan, dragWeights } from '../shell/layout';
import { CHAT_DRAG_MIME, visibleSlots } from '../store/columns';
import { selectActiveSessionId } from '../store/selectors';
import { ChatScopeProvider } from '../store/chatScope';
import { useActions, useIdx } from '../store/context';
import { usePrefs } from '../theme/prefs';
import { ResizeHandle } from '../ui';
import { ApprovalsRail } from './ApprovalsRail';
import { ChatView } from './ChatView';
import { ErrorBoundary } from './ErrorBoundary';

/**
 * ticket 217: the chat area. One project, one window, as ever: with room (`LAYOUT.columns.minWidth` each) it is a row of
 * up to `LAYOUT.columns.max` live chats of that project side by side; as the window narrows the count steps down and
 * the focused chat stays (the others wait in the sidebar, remembered). Placement rules (misclicks, attention):
 *  - one column is focused: a firm bar over its header; every window key, Send, Stop and the caret belong to it;
 *  - pointing or tabbing into a column focuses it first (capture phase), so a click can never act on the other chat;
 *  - closing a column is non-destructive (the chat keeps running, ⌘⇧T brings it back) and sits at the far end of its header,
 *    away from the chat menu; destructive actions stay in menus.
 * Settings ▸ General ▸ Chat columns turns it off (a single chat again).
 */
export function ChatColumns() {
  const projectId = useIdx((s) => s.activeProjectId);
  const enabled = usePrefs((p) => p.chatColumns);
  const box = useRef<HTMLDivElement>(null);
  const width = useElementWidth(box);
  const actions = useActions();
  const plan = columnPlan(width, enabled && projectId !== null, true);
  useEffect(() => { actions.setColumnFit(plan.fit); }, [actions, plan.fit]);
  const saved = useIdx((s) => (s.activeProjectId ? s.columns[s.activeProjectId] : undefined));
  const active = useIdx(selectActiveSessionId);
  const cols = useMemo(() => saved ?? { slots: [active], focus: 0 }, [saved, active]);
  const shown = projectId ? visibleSlots(cols, plan.fit) : [0];
  const multi = shown.length > 1;
  const rail = plan.rail && cols.slots.length > 1;
  // Each shown column's current width, by slot; a divider drag works from the widths at its start (no compounding).
  const widths = useRef<number[]>([]);
  const frozen = useRef<number[]>([]);

  const onDividerDrag = useCallback((slot: number, leftPx: number) => {
    const weights = cols.weights && cols.weights.length === cols.slots.length ? cols.weights : cols.slots.map(() => 1);
    actions.setColumnWeights(dragWeights(weights, frozen.current, slot, leftPx));
  }, [actions, cols]);

  return (
    <ColumnsDropZone enabled={plan.fit > 1} boxRef={box}>
      {shown.map((slot, k) => (
        <ErrorBoundary key={k} label="This chat">
          <ChatColumn slot={slot} chat={cols.slots[slot] ?? null} count={shown.length} focused={slot === cols.focus} weight={cols.weights?.[slot] ?? 1}
            widths={widths} rail={rail}
            divider={multi && k < shown.length - 1 ? (w) => (
              <ColumnDivider slot={slot} width={w} total={width ?? 0} count={shown.length} onStart={() => { frozen.current = [...widths.current]; }} onDrag={onDividerDrag} />
            ) : null} />
        </ErrorBoundary>
      ))}
      {rail && projectId ? <ApprovalsRail projectId={projectId} /> : null}
    </ColumnsDropZone>
  );
}

function ChatColumn({ slot, chat, count, focused, weight, widths, rail, divider }: {
  slot: number; chat: string | null; count: number; focused: boolean; weight: number; widths: { current: number[] }; rail: boolean; divider: ((width: number | null) => ReactNode) | null;
}) {
  const actions = useActions();
  const el = useRef<HTMLElement>(null);
  const width = useElementWidth(el);
  useEffect(() => { if (width !== null) widths.current[slot] = width; }, [widths, slot, width]);
  // Pointing or tabbing into a column focuses it before anything inside it reacts (capture), so Send / Stop / an answer
  // always land on this column's chat; a column that already has focus costs nothing.
  const take = () => { if (!focused) actions.focusColumn(slot); };
  const multi = count > 1;
  return (
    <section ref={el} aria-label={multi ? `Chat column ${slot + 1}` : 'Chat'} data-chat-column={slot} data-focused={focused || undefined} data-columns={count}
      onPointerDownCapture={take} onFocusCapture={take}
      style={multi ? { flexGrow: weight, flexBasis: 0 } : undefined}
      className={cn('relative flex min-h-0 min-w-0 flex-col', multi ? 'basis-0 not-first:border-l not-first:border-border' : 'flex-1')}>
      <ChatScopeProvider value={{ sessionId: chat, focused, column: slot, columns: count, rail }}>
        <ChatView />
      </ChatScopeProvider>
      {/* The focus bar sits over the column's top edge; nothing else lives there. */}
      {multi ? <span aria-hidden data-focus-bar className={cn('pointer-events-none absolute inset-x-0 top-0 h-0.5 transition-quick', focused ? 'bg-ring' : 'bg-transparent')} /> : null}
      {divider ? divider(width) : null}
    </section>
  );
}

/** The seam between two columns: drag to share their width (never under the column minimum), double-click for equal. */
function ColumnDivider({ slot, width, total, count, onStart, onDrag }: { slot: number; width: number | null; total: number; count: number; onStart: () => void; onDrag: (slot: number, leftPx: number) => void }) {
  const { minWidth } = LAYOUT.columns;
  return (
    <ResizeHandle orientation="vertical" label={`Resize chat columns ${slot + 1} and ${slot + 2}`} direction={1}
      value={width ?? Math.round(total / count)} min={minWidth} max={Math.max(minWidth, total - minWidth * (count - 1))}
      defaultValue={Math.round(total / count)}
      onChange={(v) => onDrag(slot, v)}
      onDragChange={(d) => { if (d) onStart(); }}
      className="app-no-drag absolute inset-y-0 right-0 translate-x-1/2" />
  );
}

/** A sidebar chat dragged over the chat area offers "Open in a new column" on the right edge; dropping opens it there. */
function ColumnsDropZone({ enabled, boxRef, children }: { enabled: boolean; boxRef: React.RefObject<HTMLDivElement | null>; children: ReactNode }) {
  const actions = useActions();
  const over = useRef(0);
  const hint = useRef<HTMLDivElement>(null);
  const isChat = (e: React.DragEvent) => e.dataTransfer.types.includes(CHAT_DRAG_MIME);
  const show = (on: boolean) => { if (hint.current) hint.current.dataset.on = on ? 'true' : 'false'; };
  return (
    <div ref={boxRef} data-chat-columns className="relative flex min-h-0 min-w-0 flex-1"
      onDragEnter={(e) => { if (enabled && isChat(e)) { over.current += 1; show(true); } }}
      onDragLeave={(e) => { if (enabled && isChat(e)) { over.current = Math.max(0, over.current - 1); if (over.current === 0) show(false); } }}
      onDragOver={(e) => { if (enabled && isChat(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } }}
      onDrop={(e) => {
        if (!enabled || !isChat(e)) return;
        e.preventDefault();
        over.current = 0; show(false);
        const id = e.dataTransfer.getData(CHAT_DRAG_MIME);
        if (id) actions.openInColumn(id);
      }}>
      {children}
      <div ref={hint} aria-hidden data-on="false" data-testid="column-drop-hint"
        className="pointer-events-none absolute inset-y-2 right-2 z-30 hidden w-1/4 min-w-40 items-center justify-center rounded-2xl border-2 border-dashed border-ring/60 bg-background/80 text-sm font-medium text-foreground data-[on=true]:flex">
        Open in a new column
      </div>
    </div>
  );
}
