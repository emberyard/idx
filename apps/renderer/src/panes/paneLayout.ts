import { PANES } from '#config';
import type { PanelTab } from '../host/rpc';
import { paneOfTab } from './filesViews';

/**
 * The right side as tiles: columns of stacks, each stack a set of tabs with one in front. Every tool (Details, Files, Browser,
 * Terminal) is one pane that lives in exactly one stack. Sizes are fractions (they always add up to 1), so a saved
 * layout fits any window. Pure functions only: every change returns a new layout and never mutates.
 *
 * What is SAVED is what the person arranged; what is SHOWN is that layout fitted to the room there is now (`fitLayout`), so a narrow
 * window folds columns into rows and tabs, and a wide window gets the person's own arrangement back.
 */
export type PaneKind = PanelTab;
export interface Stack { id: string; tabs: PaneKind[]; active: PaneKind; size: number }
export interface Column { id: string; stacks: Stack[]; size: number }
export interface PaneLayout { columns: Column[] }
export type DropZone = 'center' | 'left' | 'right' | 'top' | 'bottom';
export interface Limits { cols: number; rows: number }

export const EMPTY_LAYOUT: PaneLayout = { columns: [] };
/** A divider cannot make a column or a stack smaller than this share. */
export const MIN_SHARE: number = PANES.minShare;
/** A Details column's share next to one tool column (about 360 px beside 520). */
export const INFO_WEIGHT: number = PANES.infoWeight;

let seq = 0;
const nid = (p: string): string => `${p}${Date.now()}-${seq++}`;

const normal = <T extends { size: number }>(rows: T[]): T[] => {
  const sum = rows.reduce((n, r) => n + (r.size > 0 ? r.size : 0), 0);
  if (rows.length === 0) return rows;
  if (sum <= 0) return rows.map((r) => ({ ...r, size: 1 / rows.length }));
  return rows.map((r) => ({ ...r, size: (r.size > 0 ? r.size : 0) / sum }));
};

/** Drops empty stacks and columns, keeps `active` on a tab that exists, and makes every set of sizes add up to 1. */
export function tidy(l: PaneLayout): PaneLayout {
  const columns = l.columns
    .map((c) => ({ ...c, stacks: normal(c.stacks.filter((s) => s.tabs.length > 0).map((s) => ({ ...s, active: s.tabs.includes(s.active) ? s.active : s.tabs[0]! }))) }))
    .filter((c) => c.stacks.length > 0);
  return { columns: normal(columns) };
}

export const allPanes = (l: PaneLayout): PaneKind[] => l.columns.flatMap((c) => c.stacks.flatMap((s) => s.tabs));
export const hasPane = (l: PaneLayout, k: PaneKind): boolean => allPanes(l).includes(k);
/** Shown = in a stack and in front of it. */
export const isShown = (l: PaneLayout, k: PaneKind): boolean => l.columns.some((c) => c.stacks.some((s) => s.active === k));
export function findPane(l: PaneLayout, k: PaneKind): { col: number; stack: number } | null {
  for (let c = 0; c < l.columns.length; c++) {
    const st = l.columns[c]!.stacks;
    for (let s = 0; s < st.length; s++) if (st[s]!.tabs.includes(k)) return { col: c, stack: s };
  }
  return null;
}

/** Brings a pane to the front of its stack (no-op when it is not in the layout). */
export function activate(l: PaneLayout, k: PaneKind): PaneLayout {
  if (!hasPane(l, k)) return l;
  return { columns: l.columns.map((c) => ({ ...c, stacks: c.stacks.map((s) => (s.tabs.includes(k) ? { ...s, active: k } : s)) })) };
}

/**
 * Opens a pane: one already there comes to the front. A new one takes its own place while there is room (a new column first, Details
 * always to the left; then a new row in the column with fewest rows), else it becomes a tab of `near` (the stack the person last used)
 * or of the last stack.
 */
export function openPane(l: PaneLayout, k: PaneKind, lim: Limits, near?: PaneKind): PaneLayout {
  if (hasPane(l, k)) return activate(l, k);
  const stack = (): Stack => ({ id: nid('s'), tabs: [k], active: k, size: 1 });
  if (l.columns.length === 0) return tidy({ columns: [{ id: nid('c'), stacks: [stack()], size: 1 }] });
  if (l.columns.length < lim.cols) {
    // Details is a reading strip: a new Details column takes a smaller share than a tool column.
    const weight = k === 'info' ? INFO_WEIGHT : 1;
    const col: Column = { id: nid('c'), stacks: [stack()], size: weight / (l.columns.length + weight) };
    const scaled = l.columns.map((c) => ({ ...c, size: c.size * (1 - col.size) }));
    // Details reads beside the thread, so it opens at the left edge; every other tool opens at the far right.
    return tidy({ columns: k === 'info' ? [col, ...scaled] : [...scaled, col] });
  }
  // A new row goes in the column with the fewest rows (the rightmost on a tie), never under Details: that column stays a reading strip.
  let fewest = -1;
  l.columns.forEach((c, i) => {
    if (c.stacks.some((s) => s.tabs.includes('info')) && l.columns.length > 1) return;
    if (fewest < 0 || c.stacks.length <= l.columns[fewest]!.stacks.length) fewest = i;
  });
  if (fewest >= 0 && l.columns[fewest]!.stacks.length < lim.rows) {
    return tidy({ columns: l.columns.map((c, i) => (i !== fewest ? c : { ...c, stacks: [...c.stacks.map((s) => ({ ...s, size: s.size * (1 - 1 / (c.stacks.length + 1)) })), { ...stack(), size: 1 / (c.stacks.length + 1) }] })) });
  }
  const at = near ? findPane(l, near) : null;
  const col = at?.col ?? l.columns.length - 1;
  const st = at?.stack ?? l.columns[col]!.stacks.length - 1;
  return { columns: l.columns.map((c, ci) => (ci !== col ? c : { ...c, stacks: c.stacks.map((s, si) => (si !== st ? s : { ...s, tabs: [...s.tabs, k], active: k })) })) };
}

/** Takes a pane out. Its stack, then its column, close when empty, and the neighbours share the room. */
export function closePane(l: PaneLayout, k: PaneKind): PaneLayout {
  if (!hasPane(l, k)) return l;
  return tidy({
    columns: l.columns.map((c) => ({
      ...c,
      stacks: c.stacks.map((s) => {
        if (!s.tabs.includes(k)) return s;
        const i = s.tabs.indexOf(k);
        const tabs = s.tabs.filter((t) => t !== k);
        // The tab that took its place in the row comes to the front (the one after it, else the one before).
        return { ...s, tabs, active: s.active === k ? (tabs[i] ?? tabs[i - 1] ?? tabs[0]!) : s.active };
      }),
    })),
  });
}

/**
 * Moves a pane next to (or into) the stack `target`: center = a tab of it; top/bottom = a new row above/below it in its column; left/right =
 * a new column beside its column. Dropping a pane on its own lone stack changes nothing. Over the limits, an edge drop becomes a tab.
 */
/** The zone a drop will really use: an edge past the limits becomes a tab (the preview shows this, so it never promises a place it will not give). */
export function effectiveZone(l: PaneLayout, k: PaneKind, targetStack: string, zone: DropZone, lim: Limits): DropZone {
  if (zone === 'center') return zone;
  const without = closePane(l, k);
  const col = without.columns.find((c) => c.stacks.some((s) => s.id === targetStack));
  if (!col) return 'center';
  if ((zone === 'left' || zone === 'right') && without.columns.length >= lim.cols) return 'center';
  if ((zone === 'top' || zone === 'bottom') && col.stacks.length >= lim.rows) return 'center';
  return zone;
}

export function movePane(l: PaneLayout, k: PaneKind, targetStack: string, zone: DropZone, lim: Limits): PaneLayout {
  const from = findPane(l, k);
  if (!from) return l;
  const src = l.columns[from.col]!.stacks[from.stack]!;
  if (src.id === targetStack && (zone === 'center' || src.tabs.length === 1)) return l;
  const without = closePane(l, k);
  // Find the target again: closing may have removed the source stack or column (never the target, unless it was the source).
  let tc = -1; let ts = -1;
  without.columns.forEach((c, ci) => c.stacks.forEach((s, si) => { if (s.id === targetStack) { tc = ci; ts = si; } }));
  if (tc < 0) return l;
  const fresh = (size: number): Stack => ({ id: nid('s'), tabs: [k], active: k, size });
  const colCount = without.columns.length;
  const rowsHere = without.columns[tc]!.stacks.length;
  const z: DropZone = (zone === 'left' || zone === 'right') && colCount >= lim.cols ? 'center' : (zone === 'top' || zone === 'bottom') && rowsHere >= lim.rows ? 'center' : zone;
  if (z === 'center') {
    return { columns: without.columns.map((c, ci) => (ci !== tc ? c : { ...c, stacks: c.stacks.map((s, si) => (si !== ts ? s : { ...s, tabs: [...s.tabs, k], active: k })) })) };
  }
  if (z === 'top' || z === 'bottom') {
    return tidy({
      columns: without.columns.map((c, ci) => {
        if (ci !== tc) return c;
        const target = c.stacks[ts]!;
        const half = target.size / 2;
        const stacks = c.stacks.flatMap((s, si) => (si !== ts ? [s] : z === 'top' ? [fresh(half), { ...s, size: half }] : [{ ...s, size: half }, fresh(half)]));
        return { ...c, stacks };
      }),
    });
  }
  const target = without.columns[tc]!;
  const half = target.size / 2;
  const col: Column = { id: nid('c'), stacks: [fresh(1)], size: half };
  const columns = without.columns.flatMap((c, ci) => (ci !== tc ? [c] : z === 'left' ? [col, { ...c, size: half }] : [{ ...c, size: half }, col]));
  return tidy({ columns });
}

/** Drags the divider after column `i` (or after stack `i` in column `col`) by `delta` of the whole width (height); neither side goes under MIN_SHARE. */
export function resizeColumns(l: PaneLayout, i: number, delta: number, min = MIN_SHARE): PaneLayout {
  const a = l.columns[i]; const b = l.columns[i + 1];
  if (!a || !b) return l;
  const d = clampDelta(a.size, b.size, delta, min);
  return { columns: l.columns.map((c, ci) => (ci === i ? { ...c, size: a.size + d } : ci === i + 1 ? { ...c, size: b.size - d } : c)) };
}
export function resizeStacks(l: PaneLayout, col: number, i: number, delta: number, min = MIN_SHARE): PaneLayout {
  const c = l.columns[col];
  const a = c?.stacks[i]; const b = c?.stacks[i + 1];
  if (!c || !a || !b) return l;
  const d = clampDelta(a.size, b.size, delta, min);
  return { columns: l.columns.map((x, ci) => (ci !== col ? x : { ...x, stacks: x.stacks.map((s, si) => (si === i ? { ...s, size: a.size + d } : si === i + 1 ? { ...s, size: b.size - d } : s)) })) };
}
function clampDelta(a: number, b: number, d: number, min: number): number {
  const lo = Math.min(0, min - a);
  const hi = Math.max(0, b - min);
  return Math.min(hi, Math.max(lo, d));
}

/**
 * The layout as it can be shown in `lim`: columns past the limit fold into the last one as rows, rows past the limit fold into the last
 * row as tabs. Ids and fronts are kept, so the saved layout comes back as soon as there is room.
 */
export function fitLayout(l: PaneLayout, lim: Limits): PaneLayout {
  const cols = Math.max(1, lim.cols); const rows = Math.max(1, lim.rows);
  if (l.columns.length === 0) return l;
  let columns = l.columns.map((c) => ({ ...c, stacks: [...c.stacks] }));
  if (columns.length > cols) {
    const keep = columns.slice(0, cols);
    const last = keep[cols - 1]!;
    for (const extra of columns.slice(cols)) { last.stacks.push(...extra.stacks); last.size += extra.size; }
    columns = keep;
  }
  columns = columns.map((c) => {
    if (c.stacks.length <= rows) return c;
    const keep = c.stacks.slice(0, rows);
    const last = keep[rows - 1]!;
    const fold = c.stacks.slice(rows);
    keep[rows - 1] = { ...last, tabs: [...last.tabs, ...fold.flatMap((s) => s.tabs)], size: last.size + fold.reduce((n, s) => n + s.size, 0) };
    return { ...c, stacks: keep };
  });
  return tidy({ columns });
}

/** Room for columns and rows from the area the panes get (CSS px). Measured, never from the window name. */
export function limitsFor(width: number, height: number, opts: { colMin: number; rowMin: number; maxCols: number; maxRows: number }): Limits {
  return {
    cols: Math.max(1, Math.min(opts.maxCols, Math.floor(width / opts.colMin))),
    rows: Math.max(1, Math.min(opts.maxRows, Math.floor(height / opts.rowMin))),
  };
}

const KINDS: readonly PaneKind[] = ['info', 'diff', 'files', 'browser', 'reports', 'terminal', 'details', 'agents', 'work'];
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** A saved layout read back (untrusted: another build, a hand edit). Anything unknown is dropped; a pane listed twice keeps its first place. */
export function parseLayout(raw: unknown): PaneLayout {
  if (!raw || typeof raw !== 'object' || !Array.isArray((raw as PaneLayout).columns)) return EMPTY_LAYOUT;
  const seen = new Set<PaneKind>();
  const columns: Column[] = [];
  for (const c of (raw as { columns: unknown[] }).columns) {
    if (!c || typeof c !== 'object' || !Array.isArray((c as Column).stacks)) continue;
    const stacks: Stack[] = [];
    for (const s of (c as { stacks: unknown[] }).stacks) {
      if (!s || typeof s !== 'object' || !Array.isArray((s as Stack).tabs)) continue;
      const tabs: PaneKind[] = [];
      for (const raw of (s as Stack).tabs) {
        if (!KINDS.includes(raw)) continue;
        const t = paneOfTab(raw); // ticket 1930: an old Changes, Reports or Opened pane is Files now
        if (!seen.has(t)) { seen.add(t); tabs.push(t); }
      }
      if (tabs.length === 0) continue;
      const front = KINDS.includes((s as Stack).active) ? paneOfTab((s as Stack).active) : null;
      const active = front && tabs.includes(front) ? front : tabs[0]!;
      stacks.push({ id: typeof (s as Stack).id === 'string' ? (s as Stack).id : nid('s'), tabs, active, size: num((s as Stack).size) ? (s as Stack).size : 1 });
    }
    if (stacks.length > 0) columns.push({ id: typeof (c as Column).id === 'string' ? (c as Column).id : nid('c'), stacks, size: num((c as Column).size) ? (c as Column).size : 1 });
  }
  return tidy({ columns });
}

/**
 * Shares as drawn in `width` px: each column at least `minPx` (never more than an equal split), the rest in the saved proportions.
 * A folded layout keeps a column's saved share, which can fall under a readable width; this lifts it back without touching what is saved.
 */
export function drawnShares(sizes: readonly number[], width: number, minPx: number): number[] {
  const n = sizes.length;
  if (n === 0 || width <= 0) return [...sizes];
  const floor = Math.min(1 / n, minPx / width);
  let lifted = sizes.map((x) => Math.max(x, floor));
  for (let pass = 0; pass < n; pass++) {
    const fixed = lifted.map((x, i) => (sizes[i]! <= floor || x <= floor ? floor : null));
    const fixedSum = fixed.reduce<number>((a, x) => a + (x ?? 0), 0);
    const free = 1 - fixedSum;
    const restSum = sizes.reduce((a, x, i) => a + (fixed[i] === null ? x : 0), 0);
    const next = sizes.map((x, i) => fixed[i] ?? (restSum > 0 ? (x / restSum) * free : free / n));
    if (next.every((x) => x >= floor - 1e-9)) return next;
    lifted = next;
  }
  return lifted.map((x) => x / lifted.reduce((a, b) => a + b, 0));
}
