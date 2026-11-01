import { TILES } from '@idx/protocol/config-tiles';
import { addTile, displaySlot, EMPTY_TILES, focusTile, initialTiles, moveTile, parseTiles, reconcileTiles, removeTile, setDensity, stepFocus, type TileDisplay, type TileLayout } from '@idx/protocol/tiles';
import type { TileDensity } from '@idx/protocol/config-tiles';
import { create } from 'zustand';

/**
 * Ticket 519: this window's tile layout. Always on. The arrangement (order and focus) is remembered per display
 * (id and size). Density is remembered per project and shared by every display. Nothing goes to the host database.
 */
interface TilesStore { windowId: string | null; display: TileDisplay | null; layout: TileLayout; loaded: boolean }
export const useTilesStore = create<TilesStore>(() => ({ windowId: null, display: null, layout: EMPTY_TILES, loaded: false }));

const storage = (): Storage | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };
const keyOf = (windowId: string) => `${TILES.storagePrefix}${windowId}`;
const slotKey = (d: TileDisplay) => `${TILES.displayPrefix}${displaySlot(d)}`;

export function loadTiles(windowId: string): TileLayout | null {
  try { const raw = storage()?.getItem(keyOf(windowId)); return raw ? parseTiles(JSON.parse(raw)) : null; } catch { return null; }
}
export function loadDisplayTiles(d: TileDisplay): TileLayout | null {
  try { const raw = storage()?.getItem(slotKey(d)); return raw ? parseTiles(JSON.parse(raw)) : null; } catch { return null; }
}
function readDensity(): Record<string, TileDensity> {
  try {
    const raw = storage()?.getItem(TILES.densityKey);
    const parsed = raw ? parseTiles({ projects: [], density: JSON.parse(raw), focus: null }) : null;
    return parsed?.density ?? {};
  } catch { return {}; }
}
function writeDensity(density: TileLayout['density']): void {
  try { storage()?.setItem(TILES.densityKey, JSON.stringify(density)); } catch { /* the layout still holds for this run */ }
}
export function saveTiles(windowId: string, layout: TileLayout): void {
  try { storage()?.setItem(keyOf(windowId), JSON.stringify(layout)); } catch { /* storage full or blocked */ }
}
const ADOPT = 'idx.tiles.adopted';
/** The first screen this window is seen on keeps the layout saved before displays existed. Later screens start fresh. */
function adoptWindowLayout(windowId: string, d: TileDisplay): TileLayout | null {
  try {
    if (storage()?.getItem(ADOPT)) return null;
    const legacy = loadTiles(windowId);
    storage()?.setItem(ADOPT, displaySlot(d));
    return legacy;
  } catch { return null; }
}
function saveSlot(d: TileDisplay, layout: TileLayout): void {
  try { storage()?.setItem(slotKey(d), JSON.stringify(layout)); } catch { /* storage full or blocked */ }
}

function withDensity(layout: TileLayout): TileLayout {
  const density = { ...layout.density, ...readDensity() };
  const same = Object.keys(density).length === Object.keys(layout.density).length
    && Object.entries(density).every(([k, v]) => layout.density[k] === v);
  return same ? layout : { ...layout, density };
}

function put(layout: TileLayout): void {
  const st = useTilesStore.getState();
  if (layout === st.layout) return;
  useTilesStore.setState({ layout });
  writeDensity(layout.density);
  if (st.display) saveSlot(st.display, layout);
  if (st.windowId) saveTiles(st.windowId, layout);
}

/**
 * The window moved to another screen. The current arrangement is kept for the screen it left; the next `syncTiles`
 * restores the arrangement remembered for this screen. Density stays with the projects.
 */
export function setTileDisplay(d: TileDisplay): void {
  const st = useTilesStore.getState();
  if (st.display && displaySlot(st.display) === displaySlot(d)) return;
  if (st.loaded && st.display) saveSlot(st.display, st.layout);
  writeDensity(st.layout.density);
  useTilesStore.setState({ display: d, loaded: false });
}

/** Called with the window's open projects (strip order) and the active one: restores the saved layout once, then keeps it in step. */
export function syncTiles(windowId: string, open: readonly string[], active: string | null): void {
  const st = useTilesStore.getState();
  if (!st.loaded || st.windowId !== windowId) {
    const saved = st.display ? loadDisplayTiles(st.display) ?? adoptWindowLayout(windowId, st.display) : loadTiles(windowId);
    const base = withDensity(saved ? reconcileTiles(saved, open) : initialTiles(open, active));
    useTilesStore.setState({ windowId, layout: base, loaded: true });
    writeDensity(base.density);
    if (st.display) saveSlot(st.display, base);
    else if (!saved) saveTiles(windowId, base);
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
