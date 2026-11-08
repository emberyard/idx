import { TILES, type TileDensity } from '@idx/protocol/config-tiles';
import { densityOf, glanceLine, packTiles, planGrid, spanOf, tailLines, type TileDisplay, type TileSpan } from '@idx/protocol/tiles';
import { MoreHorizontal, Plus, X } from 'lucide-react';
import { type DragEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import type { Session } from '../host/rpc';
import { ChatColumns } from '../app/ChatColumns';
import { ErrorBoundary } from '../app/ErrorBoundary';
import { cn } from '../lib/cn';
import { useElementWidth } from '../lib/useElementWidth';

/** Board box. Width drives columns. Height sizes short tiles up to `TILES.shortMaxHeight`. */
function useBoardBox(ref: RefObject<HTMLElement | null>): { width: number | null; height: number | null } {
  const width = useElementWidth(ref);
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const apply = (h: number): void => { if (h > 0) setHeight(Math.round(h)); };
    apply(el.clientHeight);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect.height;
      apply(box && box > 0 ? box : el.clientHeight);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return { width, height };
}
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { activityAt, projectLabel, sessionLabel } from '../store/selectors';
import { tileActions, TILE_DRAG_MIME, runTileCommand, setTileDisplay, syncTiles, useTilesStore } from '../store/tiles';
import { loadMessages } from '../store/hydrate';
import { DropdownMenu, IconButton, type MenuEntry, Truncate } from '../ui';

/** The tile being dragged. A page can read this when the browser hides the drag payload from scripted drops. */
let draggingTile: string | null = null;

/**
 * Ticket 519: the window's projects side by side. Always on. The grid comes from `planGrid` (columns by width, never a tile
 * under `TILES.minTileWidth`). Exactly one tile is focused and owns the keyboard. Glance shows a name, a status dot and one
 * line. Compact shows the last few lines, read only. Only the focused Full tile hosts the live chat; every other tile pauses
 * that stream. The arrangement, including which tile is maximised, is remembered per display. Dragging a header onto
 * another tile swaps them. Dragging the right or bottom edge snaps the tile between 1x1, 2x1, 1x2 and 2x2.
 * Double-click the header, or Maximise, fills the board. Escape restores it.
 */
export function TilesView() {
  const windowId = useIdx((s) => s.windowId);
  const open = useIdx((s) => s.windowProjectIds);
  const projects = useIdx((s) => s.projects);
  const active = useIdx((s) => s.activeProjectId);
  const layout = useTilesStore((s) => s.layout);
  const display = useTilesStore((s) => s.display);
  const ready = useTilesStore((s) => s.loaded && s.windowId === windowId);
  const openKey = open.join(',');
  // Only real, listed projects (a quick chat never gets a tile); restored from storage once, then kept in step.
  const tileable = useMemo(() => open.filter((id) => projects[id] && !projects[id]!.quick), [openKey, projects]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { syncTiles(windowId, tileable, active); }, [windowId, tileable, active, display]);
  useEffect(() => {
    const bridge = (window as unknown as { idx?: { display?: { current?: () => Promise<TileDisplay>; onChanged?: (cb: (d: TileDisplay) => void) => () => void } } }).idx?.display;
    if (!bridge) return undefined;
    let stop = false;
    void bridge.current?.().then((d) => { if (!stop && d && d.id) setTileDisplay(d); }).catch(() => undefined);
    const off = bridge.onChanged?.((d) => { if (d?.id) setTileDisplay(d); }) ?? (() => {});
    return () => { stop = true; off(); };
  }, []);
  const box = useRef<HTMLDivElement>(null);
  const { width, height } = useBoardBox(box);
  const plan = planGrid(width ?? TILES.fallbackWidth, height ?? 0, layout.projects.length);
  const pack = packTiles(layout.projects, (id) => spanOf(layout, id), plan.cols);
  const addable = tileable.filter((id) => !layout.projects.includes(id));
  const maxId = layout.maximized && layout.projects.includes(layout.maximized) ? layout.maximized : null;
  // Full fills the window. Glance and Compact stay at most `shortMaxHeight`, and grow toward the board so a tall window is not a one-line strip.
  const fills = layout.projects.some((id) => densityOf(layout, id) === 'full');
  const shortTrack = Math.min(TILES.shortMaxHeight, Math.max(TILES.minTileHeight, height && pack.rows > 0 ? Math.floor(height / pack.rows) : TILES.minTileHeight));
  useEffect(() => {
    if (!maxId) return undefined;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      tileActions.restore();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [maxId]);
  // The measured box is always rendered (same element before and after `ready`), so its width is observed from the first paint.
  return (
    <section aria-label={TILES.copy.boardLabel} aria-busy={ready ? undefined : true} data-tiles-board data-cols={plan.cols} data-count={layout.projects.length} data-maximized={maxId ?? undefined} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div ref={box} className="flex min-h-0 flex-1 flex-col overflow-y-auto p-2">
        {!ready ? null : layout.projects.length === 0 ? <p className="p-4 text-sm text-muted-foreground">{TILES.copy.empty}</p> : maxId ? (
          <Tile id={maxId} index={layout.projects.indexOf(maxId)} focused density={densityOf(layout, maxId)} span={spanOf(layout, maxId)} place={null} cellWidth={TILES.minTileWidth} cellHeight={TILES.minTileHeight} />
        ) : (
          <div role="group" data-tile-rows={fills ? 'fill' : 'short'} data-short-track={fills ? undefined : shortTrack} className="grid h-full min-h-0 flex-1 content-start gap-2"
            style={{ gridTemplateColumns: `repeat(${pack.cols}, minmax(0, 1fr))`, gridTemplateRows: fills ? `repeat(${pack.rows}, minmax(${TILES.minTileHeight}px, 1fr))` : `repeat(${pack.rows}, ${shortTrack}px)` }}>
            {pack.cells.map((cell) => (
              <Tile key={cell.id} id={cell.id} index={layout.projects.indexOf(cell.id)} focused={layout.focus === cell.id} density={densityOf(layout, cell.id)} span={spanOf(layout, cell.id)} place={cell} cellWidth={Math.max(1, Math.floor((width ?? TILES.fallbackWidth) / pack.cols))} cellHeight={fills ? TILES.minTileHeight : shortTrack} hugShort={fills} />
            ))}
          </div>
        )}
      </div>
      {ready && addable.length > 0 ? <AddTile ids={addable} full={layout.projects.length >= TILES.max} /> : null}
    </section>
  );
}

function AddTile({ ids, full }: { ids: string[]; full: boolean }) {
  const projects = useIdx((s) => s.projects);
  const entries: MenuEntry[] = ids.map((id) => ({ kind: 'item', id, label: projectLabel(projects[id]), onSelect: () => tileActions.add(id) }));
  return (
    <div className="flex shrink-0 items-center gap-2 border-t border-border px-2 py-1">
      <DropdownMenu label={TILES.copy.add} entries={full ? [] : entries}
        trigger={(p) => <button {...p} type="button" disabled={full} data-tiles-add className="inline-flex h-control-sm items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:bg-hover hover:text-foreground disabled:opacity-100"><Plus aria-hidden className="size-icon-sm" />{TILES.copy.addProject}</button>} />
      <span data-testid="tiles-more" className="text-xs text-muted-foreground">{full ? TILES.copy.full(TILES.max) : TILES.copy.moreOffBoard(ids.length)}</span>
    </div>
  );
}

function Tile({ id, index, focused, density, span, place, cellWidth, cellHeight, hugShort = false }: { id: string; index: number; focused: boolean; density: TileDensity; span: TileSpan; place: { col: number; row: number; colSpan: number; rowSpan: number } | null; cellWidth: number; cellHeight: number; hugShort?: boolean }) {
  const actions = useActions();
  const store = useIdxStore();
  const project = useIdx((s) => s.projects[id]);
  const name = projectLabel(project);
  const [over, setOver] = useState(false);
  const take = () => {
    if (focused && store.getState().activeProjectId === id) return;
    tileActions.focus(id);
    // openProject makes the project the window's active one (and loads its chats); it also sets view 'chat', so the board is put back in the same tick.
    void actions.openProject(id);
    store.setState({ view: 'tiles' });
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault(); e.stopPropagation();
      tileActions.move(id, index + (e.key === 'ArrowLeft' ? -1 : 1));
    } else if (!e.altKey && !e.metaKey && !e.ctrlKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && e.target === e.currentTarget) {
      e.preventDefault();
      tileActions.step(e.key === 'ArrowLeft' ? -1 : 1);
    }
  };
  const onDrop = (e: DragEvent) => {
    const from = e.dataTransfer.getData(TILE_DRAG_MIME) || draggingTile;
    draggingTile = null;
    setOver(false);
    if (!from || from === id) return;
    e.preventDefault();
    tileActions.swap(from, id);
  };
  return (
    <article aria-label={name} data-tile={id} data-focused={focused || undefined} data-density={density} data-span={span}
      data-stream={density === 'full' ? (focused ? 'live' : 'paused') : density === 'compact' ? 'readonly' : 'off'}
      data-over={over || undefined}
      style={place ? { gridColumn: `${place.col} / span ${place.colSpan}`, gridRow: `${place.row} / span ${place.rowSpan}`, ...(density !== 'full' && hugShort ? { height: TILES.shortMaxHeight, maxHeight: TILES.shortMaxHeight } : {}) } : undefined}
      onPointerDownCapture={take} onFocusCapture={take}
      onDragOver={(e) => { if (e.dataTransfer.types.includes(TILE_DRAG_MIME)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(true); } }}
      onDragLeave={() => setOver(false)} onDrop={onDrop}
      className={cn('relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border bg-background', focused ? 'border-ring' : 'border-border', over && 'ring-2 ring-ring/60', !place && 'h-full', place && density !== 'full' && hugShort && 'self-start', place && density !== 'full' && !hugShort && 'h-full')}>
      <header draggable tabIndex={0} data-tile-header aria-label={TILES.copy.reorder(name)} onKeyDown={onKey}
        onDoubleClick={(e) => { if ((e.target as HTMLElement).closest('button')) return; tileActions.maximise(id); }}
        onDragStart={(e) => { draggingTile = id; e.dataTransfer.setData(TILE_DRAG_MIME, id); e.dataTransfer.effectAllowed = 'move'; }}
        onDragEnd={() => { draggingTile = null; }}
        className="flex h-control-md shrink-0 cursor-grab items-center gap-2 border-b border-border px-2">
        <Truncate text={name} className="min-w-0 flex-1 text-sm font-medium" />
        <StatusDot id={id} />
        <DensityControl id={id} name={name} density={density} />
        <TileMenu id={id} name={name} maximised={!place} />
        <IconButton label={TILES.copy.remove(name)} size="sm" variant="ghost-muted" onClick={() => tileActions.remove(id)}><X /></IconButton>
      </header>
      {place ? <ResizeEdges name={name} cellWidth={cellWidth} cellHeight={cellHeight} onStep={(axis, dir) => tileActions.resize(id, axis, dir)} /> : null}
      {focused ? <span aria-hidden data-focus-bar className="pointer-events-none absolute inset-x-0 top-0 h-0.5 bg-ring" /> : null}
      <div className="flex min-h-0 flex-1 flex-col">
        {density === 'full' && focused ? <LiveTile projectId={id} />
          : density === 'full' ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <p data-tile-paused className="shrink-0 px-3 py-2 text-center text-xs text-muted-foreground">{TILES.copy.fullNotFocused}</p>
              <CompactBody id={id} />
            </div>
          ) : density === 'glance' ? <GlanceBody id={id} />
            : <CompactBody id={id} />}
      </div>
    </article>
  );
}

function TileMenu({ id, name, maximised }: { id: string; name: string; maximised: boolean }) {
  const entries: MenuEntry[] = [
    { kind: 'item', id: 'move-screen', label: TILES.copy.moveScreen, onSelect: () => { tileActions.focus(id); void runTileCommand(TILES.commands.moveScreen, 'tiles'); } },
    { kind: 'item', id: 'swap-next', label: TILES.copy.swapNext, onSelect: () => { tileActions.focus(id); void runTileCommand(TILES.commands.swapNext, 'tiles'); } },
    { kind: 'item', id: 'max', label: maximised ? TILES.copy.restore : TILES.copy.maximise, onSelect: () => { tileActions.focus(id); void runTileCommand(maximised ? TILES.commands.restore : TILES.commands.maximise, 'tiles'); } },
    { kind: 'item', id: 'wider', label: TILES.copy.wider, onSelect: () => { tileActions.focus(id); void runTileCommand(TILES.commands.wider, 'tiles'); } },
    { kind: 'item', id: 'taller', label: TILES.copy.taller, onSelect: () => { tileActions.focus(id); void runTileCommand(TILES.commands.taller, 'tiles'); } },
  ];
  return (
    <DropdownMenu label={TILES.copy.tileMenu(name)} entries={entries}
      trigger={(p) => <IconButton {...p} label={TILES.copy.tileMenu(name)} size="sm" variant="ghost-muted" data-tile-menu><MoreHorizontal /></IconButton>} />
  );
}

function ResizeEdges({ name, cellWidth, cellHeight, onStep }: { name: string; cellWidth: number; cellHeight: number; onStep: (axis: 'x' | 'y', dir: -1 | 1) => void }) {
  const drag = (axis: 'x' | 'y') => (e: ReactPointerEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const unit = Math.max(1, axis === 'x' ? cellWidth : cellHeight) * TILES.spanSnap;
    let origin = axis === 'x' ? e.clientX : e.clientY;
    const onMove = (ev: PointerEvent) => {
      const at = axis === 'x' ? ev.clientX : ev.clientY;
      const delta = at - origin;
      if (Math.abs(delta) < unit) return;
      onStep(axis, delta > 0 ? 1 : -1);
      origin = at;
    };
    const stop = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', stop);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', stop);
  };
  const edge = 'absolute z-10 bg-transparent hover:bg-ring/30';
  return (
    <>
      <div role="separator" aria-orientation="vertical" aria-label={TILES.copy.resizeEdge(name, 'right')} data-tile-resize="e" onPointerDown={drag('x')} className={cn(edge, 'right-0 top-8 bottom-0 w-1.5 cursor-ew-resize')} />
      <div role="separator" aria-orientation="horizontal" aria-label={TILES.copy.resizeEdge(name, 'bottom')} data-tile-resize="s" onPointerDown={drag('y')} className={cn(edge, 'bottom-0 left-0 right-0 h-1.5 cursor-ns-resize')} />
    </>
  );
}

function StatusDot({ id }: { id: string }) {
  const status = useIdx((s) => frontSession(s.sessions, s.activeSessionByProject[id], id)?.status ?? 'idle');
  const tone = status === 'working' ? 'bg-warning-foreground' : status === 'error' ? 'bg-error-foreground' : 'bg-muted-foreground';
  const label = status === 'working' ? TILES.copy.status.working : status === 'error' ? TILES.copy.status.error : TILES.copy.status.idle;
  return <span data-status-dot={status} role="img" aria-label={label} className={cn('size-2 shrink-0 rounded-full', tone)} />;
}

/** The focused Full tile. The same chat columns as the single-project view, so every chat of this project is reachable. */
function LiveTile({ projectId }: { projectId: string }) {
  const client = useClient();
  const store = useIdxStore();
  const sessionId = useIdx((s) => s.activeSessionByProject[projectId] ?? null);
  useEffect(() => { if (sessionId) void loadMessages(client, store, sessionId); }, [client, store, sessionId]);
  return <ErrorBoundary label="This chat"><ChatColumns /></ErrorBoundary>;
}

/** The chat in front of a tile: its loaded text, else its preview, and its title. Messages load once so Glance and Compact are not blank. */
function useTileChat(id: string): { text: string; title: string } {
  const client = useClient();
  const store = useIdxStore();
  const sessionId = useIdx((s) => frontSession(s.sessions, s.activeSessionByProject[id], id)?.id ?? null);
  useEffect(() => {
    if (!sessionId) return;
    const st = store.getState();
    if (st.messages[sessionId] || st.messagesLoad[sessionId]) return;
    void loadMessages(client, store, sessionId);
  }, [client, store, sessionId]);
  const text = useIdx((s) => {
    const session = frontSession(s.sessions, s.activeSessionByProject[id], id);
    return chatText(s.sessions, s.activeSessionByProject[id], id, session ? s.messages[session.id] : undefined);
  });
  const title = useIdx((s) => {
    const session = frontSession(s.sessions, s.activeSessionByProject[id], id);
    return session ? sessionLabel(session) : '';
  });
  return { text, title };
}

function frontSession(sessions: Record<string, Session>, activeId: string | null | undefined, projectId: string): Session | undefined {
  if (activeId && sessions[activeId]?.projectId === projectId) return sessions[activeId];
  let best: (typeof sessions)[string] | undefined;
  for (const s of Object.values(sessions)) {
    if (s.projectId !== projectId) continue;
    if (!best || activityAt(s) > activityAt(best)) best = s;
  }
  return best;
}

function chatText(sessions: Record<string, Session>, activeId: string | null | undefined, projectId: string, messages: { role: string; parts: { type: string; text?: string }[] }[] | undefined): string {
  const fromMessages = (messages ?? []).flatMap((m) => m.parts.flatMap((p) => (p.type === 'text' && p.text ? [p.text] : []))).join('\n');
  if (fromMessages.trim()) return fromMessages;
  return frontSession(sessions, activeId, projectId)?.preview ?? '';
}

function DensityControl({ id, name, density }: { id: string; name: string; density: TileDensity }) {
  const actions = useActions();
  const store = useIdxStore();
  return (
    <div role="group" aria-label={`Density for ${name}`} className="flex shrink-0 overflow-hidden rounded-control border border-border">
      {TILES.densities.map((d) => (
        <button key={d} type="button" aria-pressed={density === d} aria-label={TILES.copy.densityLabel(name, TILES.copy.density[d])}
          title={TILES.copy.densityHint[d]} data-density-option={d} onClick={() => {
            tileActions.density(id, d);
            // Full is the live chat, and only the focused tile hosts it. Choosing Full focuses this tile.
            if (d === 'full') { tileActions.focus(id); void actions.openProject(id); store.setState({ view: 'tiles' }); }
          }}
          className={cn('px-2 text-xs transition-quick', density === d ? 'bg-hover text-foreground' : 'text-muted-foreground hover:bg-hover')}>
          {TILES.copy.density[d]}
        </button>
      ))}
    </div>
  );
}

/** Glance: one line of the last activity. No stream. */
function GlanceBody({ id }: { id: string }) {
  const { text, title } = useTileChat(id);
  const line = glanceLine(text || title, TILES.glanceChars);
  return <p data-glance-line className="px-2 py-2 text-sm text-muted-foreground">{line || TILES.copy.glanceEmpty}</p>;
}

/** Compact: the last few lines of the chat in front, read only, and live because its deltas still apply. */
function CompactBody({ id }: { id: string }) {
  const { text, title } = useTileChat(id);
  const lines = tailLines(text, TILES.compactFillLines);
  const shown = lines.length > 0 ? lines : title ? [title] : [];
  return (
    <div data-compact-lines aria-readonly="true" className="flex min-h-0 flex-1 flex-col justify-end gap-0.5 overflow-hidden px-2 py-2 font-mono text-xs">
      {shown.length === 0 ? <p className="text-muted-foreground">{TILES.copy.noChats}</p> : shown.map((l, i) => <p key={i} className="truncate">{l}</p>)}
    </div>
  );
}
