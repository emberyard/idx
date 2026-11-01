import { ATTENTION_STATE } from '#config';
import { TILES, type TileDensity } from '@idx/protocol/config-tiles';
import { densityOf, planGrid } from '@idx/protocol/tiles';
import { Plus, X } from 'lucide-react';
import { type DragEvent, type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { ChatView } from '../app/ChatView';
import { ErrorBoundary } from '../app/ErrorBoundary';
import { cn } from '../lib/cn';
import { useElementWidth } from '../lib/useElementWidth';
import { useAttentionByProject } from '../store/attention';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { projectChats, projectLabel, sessionLabel } from '../store/selectors';
import { tileActions, TILE_DRAG_MIME, syncTiles, useTilesStore } from '../store/tiles';
import { DropdownMenu, IconButton, type MenuEntry, Truncate } from '../ui';

/**
 * Ticket 519 (Labs `windows.project-tiles`): the window's projects side by side. The grid comes from `planGrid` (columns by width, never
 * a tile under `TILES.minTileWidth`). Exactly one tile is focused and owns the keyboard: pointing or tabbing into a tile focuses it
 * first (capture) and makes its project the window's active one, so every key, Send and Stop lands where the bar is. Only the
 * focused tile at Full density hosts the live chat (the store has one active project per window); other Full tiles show their
 * recent chats until focused. Dragging a header (or ⌥← / ⌥→ on it) reorders; nothing here opens, closes or moves a project or chat.
 */
export function TilesView() {
  const windowId = useIdx((s) => s.windowId);
  const open = useIdx((s) => s.windowProjectIds);
  const projects = useIdx((s) => s.projects);
  const active = useIdx((s) => s.activeProjectId);
  const layout = useTilesStore((s) => s.layout);
  const ready = useTilesStore((s) => s.loaded && s.windowId === windowId);
  const openKey = open.join(',');
  // Only real, listed projects (a quick chat never gets a tile); restored from storage once, then kept in step.
  const tileable = useMemo(() => open.filter((id) => projects[id] && !projects[id]!.quick), [openKey, projects]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { syncTiles(windowId, tileable, active); }, [windowId, tileable, active]);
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
    <article aria-label={name} data-tile={id} data-focused={focused || undefined} data-density={density} data-over={over || undefined}
      onPointerDownCapture={take} onFocusCapture={take}
      onDragOver={(e) => { if (e.dataTransfer.types.includes(TILE_DRAG_MIME)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(true); } }}
      onDragLeave={() => setOver(false)} onDrop={onDrop}
      className={cn('relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border bg-background', focused ? 'border-ring' : 'border-border', over && 'ring-2 ring-ring/60')}>
      <header draggable tabIndex={0} data-tile-header aria-label={TILES.copy.reorder(name)} onKeyDown={onKey}
        onDragStart={(e) => { e.dataTransfer.setData(TILE_DRAG_MIME, id); e.dataTransfer.effectAllowed = 'move'; }}
        className="flex h-control-md shrink-0 cursor-grab items-center gap-2 border-b border-border px-2">
        <Truncate text={name} className="min-w-0 flex-1 text-sm font-medium" />
        <StateWord id={id} />
        <DensityControl id={id} name={name} density={density} />
        <IconButton label={TILES.copy.remove(name)} size="sm" variant="ghost-muted" onClick={() => tileActions.remove(id)}><X /></IconButton>
      </header>
      {focused ? <span aria-hidden data-focus-bar className="pointer-events-none absolute inset-x-0 top-0 h-0.5 bg-ring" /> : null}
      <div className="flex min-h-0 flex-1 flex-col">
        {density === 'full' && focused ? (
          <ErrorBoundary label="This chat"><ChatView /></ErrorBoundary>
        ) : <TileSummary id={id} density={density} />}
      </div>
    </article>
  );
}

function StateWord({ id }: { id: string }) {
  const byProject = useAttentionByProject();
  const states = byProject.get(id) ?? [];
  const top = ATTENTION_STATE.order.find((st) => states.some((a) => a.state === st && ATTENTION_STATE.states[st].word));
  if (!top) return null;
  const { word, loud } = ATTENTION_STATE.states[top];
  return <span data-tile-state={top} className={cn('shrink-0 text-xs', loud ? 'font-medium text-warning-foreground' : 'text-muted-foreground')}>{word}</span>;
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

/** Glance: how many chats and the newest one. Compact: the newest chats. Full on a tile that is not focused: Compact plus the invitation. */
function TileSummary({ id, density }: { id: string; density: TileDensity }) {
  const actions = useActions();
  const store = useIdxStore();
  const sessions = useIdx((s) => s.sessions);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const chats = useMemo(() => projectChats({ sessions, pendingArchive }, id), [sessions, pendingArchive, id]);
  const shown = density === 'glance' ? chats.slice(0, 1) : chats.slice(0, TILES.compactChats);
  return (
    <div data-tile-summary className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2">
      <p className="text-xs text-muted-foreground">{TILES.copy.chatsCount(chats.length)}</p>
      {shown.length === 0 ? <p className="text-sm text-muted-foreground">{TILES.copy.noChats}</p> : (
        <ul className="flex flex-col gap-0.5">
          {shown.map((c) => (
            <li key={c.id}>
              <button type="button" data-tile-chat={c.id}
                onClick={() => { actions.selectSession(id, c.id); void actions.openProject(id); store.setState({ view: 'tiles' }); }}
                className="flex w-full min-w-0 items-center gap-2 rounded-control px-1.5 py-1 text-left text-sm hover:bg-hover">
                <Truncate text={sessionLabel(c)} className="min-w-0 flex-1" />
                {c.status === 'working' ? <span className="shrink-0 text-xs text-muted-foreground">{ATTENTION_STATE.states.running.word}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      )}
      {density === 'full' ? <p className="mt-auto text-xs text-muted-foreground">{TILES.copy.fullNotFocused}</p> : null}
    </div>
  );
}
