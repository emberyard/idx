import { TILES, type TileDensity } from './config-tiles.js';

/**
 * IDX-519: the pure model of a window's tile layout. `projects` is the tile order (left to right, top to bottom), `density` is
 * per project (absent = the default), `focus` is the one tile that owns the keyboard. Every function returns a new layout (or the
 * same object when nothing changed) and never keeps an id that is not an open project of the window.
 */
export interface TileLayout { projects: string[]; density: Record<string, TileDensity>; focus: string | null }

export const EMPTY_TILES: TileLayout = { projects: [], density: {}, focus: null };

const isDensity = (x: unknown): x is TileDensity => typeof x === 'string' && (TILES.densities as readonly string[]).includes(x);

/** Brings a layout in line with the window's open projects: closed ones leave, the cap holds, focus is always on a tile (or null when empty). */
export function reconcileTiles(prev: TileLayout, open: readonly string[]): TileLayout {
  const openSet = new Set(open);
  const seen = new Set<string>();
  const projects = prev.projects.filter((id) => openSet.has(id) && !seen.has(id) && (seen.add(id), true)).slice(0, TILES.max);
  const kept = new Set(projects);
  const density = Object.fromEntries(Object.entries(prev.density).filter(([id, d]) => kept.has(id) && isDensity(d))) as Record<string, TileDensity>;
  const focus = prev.focus && kept.has(prev.focus) ? prev.focus : (projects[0] ?? null);
  const same = projects.length === prev.projects.length && projects.every((p, i) => p === prev.projects[i])
    && focus === prev.focus && Object.keys(density).length === Object.keys(prev.density).length;
  return same ? prev : { projects, density, focus };
}

/** The first layout for a window: its open projects in strip order, up to the cap, the active project focused. */
export function initialTiles(open: readonly string[], active: string | null): TileLayout {
  const projects = open.slice(0, TILES.max);
  return { projects, density: {}, focus: active && projects.includes(active) ? active : (projects[0] ?? null) };
}

export const densityOf = (l: TileLayout, id: string): TileDensity => l.density[id] ?? TILES.defaultDensity;

export function setDensity(l: TileLayout, id: string, d: TileDensity): TileLayout {
  if (!l.projects.includes(id) || !isDensity(d) || densityOf(l, id) === d) return l;
  return { ...l, density: { ...l.density, [id]: d } };
}

export function focusTile(l: TileLayout, id: string): TileLayout {
  return l.projects.includes(id) && l.focus !== id ? { ...l, focus: id } : l;
}

/** Focus moves to the neighbour (wraps); with no focus yet the first tile takes it. */
export function stepFocus(l: TileLayout, dir: -1 | 1): TileLayout {
  const n = l.projects.length;
  if (n === 0) return l;
  const at = l.focus ? l.projects.indexOf(l.focus) : -1;
  const next = at < 0 ? 0 : (at + dir + n) % n;
  return focusTile(l, l.projects[next]!);
}

/** Adds a project as the last tile and focuses it; refused (same layout) at the cap or for a repeat. */
export function addTile(l: TileLayout, id: string): TileLayout {
  if (l.projects.includes(id) || l.projects.length >= TILES.max) return l;
  return { ...l, projects: [...l.projects, id], focus: id };
}

export function removeTile(l: TileLayout, id: string): TileLayout {
  const at = l.projects.indexOf(id);
  if (at < 0) return l;
  const projects = l.projects.filter((p) => p !== id);
  const { [id]: _gone, ...density } = l.density;
  const focus = l.focus === id ? (projects[Math.min(at, projects.length - 1)] ?? null) : l.focus;
  return { projects, density, focus };
}

/** Moves a tile to index `to` (clamped); focus stays on the same project. */
export function moveTile(l: TileLayout, id: string, to: number): TileLayout {
  const from = l.projects.indexOf(id);
  if (from < 0) return l;
  const target = Math.min(Math.max(0, to), l.projects.length - 1);
  if (target === from) return l;
  const projects = [...l.projects];
  projects.splice(from, 1);
  projects.splice(target, 0, id);
  return { ...l, projects };
}

export interface GridPlan { cols: number; rows: number; tileWidth: number; tileHeight: number }

/**
 * Columns and rows for `count` tiles in a board of `width` x `height` CSS px: the preferred columns, fewer when a tile would fall
 * under `minTileWidth`; tile height shares the board, never under `minTileHeight` (the board scrolls instead).
 */
export function planGrid(width: number, height: number, count: number): GridPlan {
  const n = Math.min(Math.max(count, 1), TILES.max);
  const fit = Math.max(1, Math.floor(width / TILES.minTileWidth));
  const cols = Math.max(1, Math.min(TILES.preferredCols[n] ?? 3, fit, n));
  const rows = Math.ceil(n / cols);
  return { cols, rows, tileWidth: Math.floor(width / cols), tileHeight: Math.max(TILES.minTileHeight, Math.floor(height / rows)) };
}

/** A screen the window sits on. Two screens of the same size stay apart by `id`. */
export interface TileDisplay { id: string; width: number; height: number }

/** Storage slot: display id plus its size in px. A bad id still yields a stable slot. */
export function displaySlot(d: TileDisplay): string {
  const id = (d.id || 'screen').replace(/[^\w.-]/g, '').slice(0, 64) || 'screen';
  const w = Number.isFinite(d.width) ? Math.max(0, Math.round(d.width)) : 0;
  const h = Number.isFinite(d.height) ? Math.max(0, Math.round(d.height)) : 0;
  return `${id}.${w}x${h}`;
}

/** Glance never paints a stream. Full paints only while focused. Compact paints a short read-only tail. */
export function paintsStream(density: TileDensity, focused: boolean): boolean {
  if (density === 'glance') return false;
  if (density === 'full') return focused;
  return true;
}

/** The last `max` non-empty lines of a chat, for a Compact tile. */
export function tailLines(text: string, max: number): string[] {
  const n = Math.max(0, max);
  const lines = text.split('\n').filter((l) => l.trim() !== '');
  return lines.slice(-n);
}

/** One plain line for Glance, cut at `max` characters. */
export function glanceLine(text: string, max: number): string {
  const one = text.replace(/\s+/g, ' ').trim();
  if (one.length <= max) return one;
  return `${one.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/** Reads a stored layout defensively (any garbage = null). */
export function parseTiles(raw: unknown): TileLayout | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (!Array.isArray(o.projects) || !o.projects.every((p) => typeof p === 'string')) return null;
  const density: Record<string, TileDensity> = {};
  if (o.density && typeof o.density === 'object') for (const [k, v] of Object.entries(o.density)) if (isDensity(v)) density[k] = v;
  return { projects: (o.projects as string[]).slice(0, TILES.max), density, focus: typeof o.focus === 'string' ? o.focus : null };
}
