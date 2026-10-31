import { TILES } from '@idx/protocol/config-tiles';
import { addTile, EMPTY_TILES, focusTile, initialTiles, moveTile, parseTiles, reconcileTiles, removeTile, setDensity, stepFocus, type TileLayout } from '@idx/protocol/tiles';
import type { TileDensity } from '@idx/protocol/config-tiles';
import { create } from 'zustand';

/**
 * Ticket 519: this window's tile layout (Labs `windows.project-tiles`). One layout per window, kept in local storage under the
 * window's id (nothing goes to the host database), reconciled with the window's open projects every time they change.
 */
interface TilesStore { windowId: string | null; layout: TileLayout; loaded: boolean }
export const useTilesStore = create<TilesStore>(() => ({ windowId: null, layout: EMPTY_TILES, loaded: false }));

const storage = (): Storage | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };
const keyOf = (windowId: string) => `${TILES.storagePrefix}${windowId}`;

export function loadTiles(windowId: string): TileLayout | null {
  try { const raw = storage()?.getItem(keyOf(windowId)); return raw ? parseTiles(JSON.parse(raw)) : null; } catch { return null; }
}
export function saveTiles(windowId: string, layout: TileLayout): void {
  try { storage()?.setItem(keyOf(windowId), JSON.stringify(layout)); } catch { /* storage full or blocked: the layout still holds for this run */ }
}

function put(layout: TileLayout): void {
  const { windowId, layout: prev } = useTilesStore.getState();
  if (layout === prev) return;
  useTilesStore.setState({ layout });
  if (windowId) saveTiles(windowId, layout);
}

/** Called with the window's open projects (strip order) and the active one: restores the saved layout once, then keeps it in step. */
export function syncTiles(windowId: string, open: readonly string[], active: string | null): void {
  const st = useTilesStore.getState();
  if (!st.loaded || st.windowId !== windowId) {
    const saved = loadTiles(windowId);
    const base = saved ? reconcileTiles(saved, open) : initialTiles(open, active);
    useTilesStore.setState({ windowId, layout: base, loaded: true });
    if (!saved) saveTiles(windowId, base);
    return;
  }
  put(reconcileTiles(st.layout, open));
}

const act = (f: (l: TileLayout) => TileLayout) => put(f(useTilesStore.getState().layout));
export const tileActions = {
  focus: (id: string) => act((l) => focusTile(l, id)),
  step: (dir: -1 | 1) => act((l) => stepFocus(l, dir)),
  density: (id: string, d: TileDensity) => act((l) => setDensity(l, id, d)),
  add: (id: string) => act((l) => addTile(l, id)),
  remove: (id: string) => act((l) => removeTile(l, id)),
  move: (id: string, to: number) => act((l) => moveTile(l, id, to)),
};
/** The mime type a dragged tile header carries (the project id). */
export const TILE_DRAG_MIME = 'application/x-project-tile';
