import { TILES, type TileDensity } from '@idx/protocol/config-tiles';
import { densityOf, glanceLine, planGrid, tailLines, type TileDisplay } from '@idx/protocol/tiles';
import { Plus, X } from 'lucide-react';
import { type DragEvent, type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { Session } from '../host/rpc';
import { ChatView } from '../app/ChatView';
import { ErrorBoundary } from '../app/ErrorBoundary';
import { cn } from '../lib/cn';
import { useElementWidth } from '../lib/useElementWidth';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { activityAt, projectLabel, sessionLabel } from '../store/selectors';
import { tileActions, TILE_DRAG_MIME, setTileDisplay, syncTiles, useTilesStore } from '../store/tiles';
import { loadMessages } from '../store/hydrate';
import { DropdownMenu, IconButton, type MenuEntry, Truncate } from '../ui';

/**
 * Ticket 519: the window's projects side by side. Always on. The grid comes from `planGrid` (columns by width, never a tile
 * under `TILES.minTileWidth`). Exactly one tile is focused and owns the keyboard. Glance shows a name, a status dot and one
 * line. Compact shows the last few lines, read only. Only the focused Full tile hosts the live chat; every other tile pauses
 * that stream. The arrangement is remembered per display. Dragging a header (or ⌥← / ⌥→ on it) reorders.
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
  const width = useElementWidth(box);
  const plan = planGrid(width ?? TILES.fallbackWidth, 0, layout.projects.length);
  const addable = tileable.filter((id) => !layout.projects.includes(id));
  if (!ready) return <div data-tiles-board aria-busy className="flex-1" />;
  return (
    <section aria-label={TILES.copy.boardLabel} data-tiles-board data-cols={plan.cols} data-count={layout.projects.length} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div ref={box} className="min-h-0 flex-1 overflow-y-auto p-2">
        {layout.projects.length === 0 ? <p className="p-4 text-sm text-muted-foreground">{TILES.copy.empty}</p> : (
          <div role="group" className="grid h-full gap-2"
            style={{ gridTemplateColumns: `repeat(${plan.cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${plan.rows}, minmax(${TILES.minTileHeight}px, 1fr))` }}>
            {layout.projects.map((id, index) => <Tile key={id} id={id} index={index} focused={layout.focus === id} density={densityOf(layout, id)} />)}
          </div>
        )}
      </div>
      {addable.length > 0 ? <AddTile ids={addable} full={layout.projects.length >= TILES.max} /> : null}
    </section>
  );
}

function AddTile({ ids, full }: { ids: string[]; full: boolean }) {
  const projects = useIdx((s) => s.projects);
  const entries: MenuEntry[] = ids.map((id) => ({ kind: 'item', id, label: projectLabel(projects[id]), onSelect: () => tileActions.add(id) }));
  return (
    <div className="flex shrink-0 items-center gap-2 border-t border-border px-2 py-1">
      <DropdownMenu label={TILES.copy.add} entries={full ? [] : entries}
        trigger={(p) => <IconButton {...p} label={TILES.copy.add} size="sm" variant="ghost-muted" disabled={full} data-tiles-add><Plus /></IconButton>} />
      {full ? <span className="text-xs text-muted-foreground">{TILES.copy.full(TILES.max)}</span> : null}
    </div>
  );
}

function Tile({ id, index, focused, density }: { id: string; index: number; focused: boolean; density: TileDensity }) {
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
    const from = e.dataTransfer.getData(TILE_DRAG_MIME);
    setOver(false);
    if (!from || from === id) return;
    e.preventDefault();
    tileActions.move(from, index);
  };
  return (
    <article aria-label={name} data-tile={id} data-focused={focused || undefined} data-density={density}
      data-stream={density === 'full' ? (focused ? 'live' : 'paused') : density === 'compact' ? 'readonly' : 'off'}
      data-over={over || undefined}
      onPointerDownCapture={take} onFocusCapture={take}
      onDragOver={(e) => { if (e.dataTransfer.types.includes(TILE_DRAG_MIME)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(true); } }}
      onDragLeave={() => setOver(false)} onDrop={onDrop}
      className={cn('relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border bg-background', focused ? 'border-ring' : 'border-border', over && 'ring-2 ring-ring/60')}>
      <header draggable tabIndex={0} data-tile-header aria-label={TILES.copy.reorder(name)} onKeyDown={onKey}
        onDragStart={(e) => { e.dataTransfer.setData(TILE_DRAG_MIME, id); e.dataTransfer.effectAllowed = 'move'; }}
        className="flex h-control-md shrink-0 cursor-grab items-center gap-2 border-b border-border px-2">
        <Truncate text={name} className="min-w-0 flex-1 text-sm font-medium" />
        <StatusDot id={id} />
        <DensityControl id={id} name={name} density={density} />
        <IconButton label={TILES.copy.remove(name)} size="sm" variant="ghost-muted" onClick={() => tileActions.remove(id)}><X /></IconButton>
      </header>
      {focused ? <span aria-hidden data-focus-bar className="pointer-events-none absolute inset-x-0 top-0 h-0.5 bg-ring" /> : null}
      <div className="flex min-h-0 flex-1 flex-col">
        {density === 'full' && focused ? <LiveTile projectId={id} />
          : density === 'full' ? <p data-tile-paused className="m-auto px-3 text-center text-xs text-muted-foreground">{TILES.copy.fullNotFocused}</p>
            : density === 'glance' ? <GlanceBody id={id} />
              : <CompactBody id={id} />}
      </div>
    </article>
  );
}

function StatusDot({ id }: { id: string }) {
  const status = useIdx((s) => frontSession(s.sessions, s.activeSessionByProject[id], id)?.status ?? 'idle');
  const tone = status === 'working' ? 'bg-warning-foreground' : status === 'error' ? 'bg-error-foreground' : 'bg-muted-foreground';
  const label = status === 'working' ? TILES.copy.status.working : status === 'error' ? TILES.copy.status.error : TILES.copy.status.idle;
  return <span data-status-dot={status} role="img" aria-label={label} className={cn('size-2 shrink-0 rounded-full', tone)} />;
}

/** The focused Full tile. Mounting it is the resume: the host's latest page is loaded at once, and deltas paint again. */
function LiveTile({ projectId }: { projectId: string }) {
  const client = useClient();
  const store = useIdxStore();
  const sessionId = useIdx((s) => s.activeSessionByProject[projectId] ?? null);
  useEffect(() => { if (sessionId) void loadMessages(client, store, sessionId); }, [client, store, sessionId]);
  return <ErrorBoundary label="This chat"><ChatView /></ErrorBoundary>;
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
  const line = useIdx((s) => {
    const session = frontSession(s.sessions, s.activeSessionByProject[id], id);
    const text = session ? (session.preview || sessionLabel(session)) : '';
    return text ? glanceLine(text, TILES.glanceChars) : '';
  });
  return <p data-glance-line className="px-2 py-2 text-sm text-muted-foreground">{line || TILES.copy.glanceEmpty}</p>;
}

/** Compact: the last few lines of the chat in front, read only, and live because its deltas still apply. */
function CompactBody({ id }: { id: string }) {
  const text = useIdx((s) => {
    const session = frontSession(s.sessions, s.activeSessionByProject[id], id);
    return chatText(s.sessions, s.activeSessionByProject[id], id, session ? s.messages[session.id] : undefined);
  });
  const lines = tailLines(text, TILES.compactLines);
  return (
    <div data-compact-lines aria-readonly="true" className="flex min-h-0 flex-1 flex-col justify-end gap-0.5 overflow-hidden px-2 py-2 font-mono text-xs">
      {lines.length === 0 ? <p className="text-muted-foreground">{TILES.copy.noChats}</p> : lines.map((l, i) => <p key={i} className="truncate">{l}</p>)}
    </div>
  );
}
