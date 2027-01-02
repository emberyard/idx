import { GROUPS, LAYOUT } from '#config';
import { shareWidths } from '../panes/groupBudget';
import { chatsPerRow } from '../shell/layout';
import type { ColumnsState } from './columns';

/**
 * Where the chats of a project stand in the chat area: splits side by side (`row`) or one above the other (`col`), each child with its
 * share of the room. A leaf carries no chat: the n-th leaf, read left to right and top to bottom, IS slot n of `ColumnsState.slots`. So the
 * slots stay the one list of open chats, a swap never touches the tree, and a build that does not know the tree still opens the record.
 */
export type Place = 'chat' | PlaceSplit;
export interface PlaceSplit { dir: 'row' | 'col'; kids: Place[]; sizes: number[] }
export type Edge = 'left' | 'right' | 'top' | 'bottom';
export type Spot = Edge | 'middle';
export type ArrangeMode = 'row' | 'col' | 'grid';
/** The chat area, px. A side of 0 is not measured yet and counts as roomy. */
export interface Area { width: number; height: number }
export interface Box { left: number; top: number; width: number; height: number }

const split = (dir: 'row' | 'col', kids: Place[], sizes?: number[]): Place => (kids.length === 1 ? kids[0]! : { dir, kids, sizes: sizes ?? kids.map(() => 1) });
const axis = (e: Edge): 'row' | 'col' => (e === 'left' || e === 'right' ? 'row' : 'col');
const before = (e: Edge): boolean => e === 'left' || e === 'top';
const sum = (l: readonly number[]): number => l.reduce((a, b) => a + b, 0);

export const leafCount = (p: Place): number => (p === 'chat' ? 1 : sum(p.kids.map(leafCount)));

/** A child split along its parent's own direction is part of the parent: joined, each part keeping the room it had. */
function tidy(p: Place): Place {
  if (p === 'chat') return p;
  const kids: Place[] = []; const sizes: number[] = [];
  p.kids.forEach((raw, i) => {
    const k = tidy(raw);
    if (k !== 'chat' && k.dir === p.dir) { const all = sum(k.sizes); k.kids.forEach((x, j) => { kids.push(x); sizes.push((p.sizes[i]! * k.sizes[j]!) / all); }); }
    else { kids.push(k); sizes.push(p.sizes[i]!); }
  });
  return split(p.dir, kids, sizes);
}

/** A new leaf at an edge of leaf `at`, taking half of its room. */
export function insertLeaf(p: Place, at: number, edge: Edge): Place {
  const walk = (n: Place, i: number): Place => {
    if (n === 'chat') return i === 0 ? { dir: axis(edge), kids: ['chat', 'chat'], sizes: [1, 1] } : n;
    let left = i;
    return { ...n, kids: n.kids.map((k) => { const c = leafCount(k); const mine = left >= 0 && left < c; const out = mine ? walk(k, left) : k; left -= c; return out; }) };
  };
  return tidy(walk(p, at));
}

/** Leaf `at` taken out; what is left shares its room. Null when it was the only one. */
export function removeLeaf(p: Place, at: number): Place | null {
  const walk = (n: Place, i: number): Place | null => {
    if (n === 'chat') return i === 0 ? null : n;
    let left = i;
    const kids: Place[] = []; const sizes: number[] = [];
    n.kids.forEach((k, j) => {
      const c = leafCount(k); const out = left >= 0 && left < c ? walk(k, left) : k; left -= c;
      if (out) { kids.push(out); sizes.push(n.sizes[j]!); }
    });
    return kids.length === 0 ? null : split(n.dir, kids, sizes);
  };
  const out = walk(p, at);
  return out && tidy(out);
}

/** `n` chats in rows of `perRow`. */
function rowsOf(n: number, perRow: number): Place {
  const rows: Place[] = [];
  for (let i = 0; i < n; i += perRow) rows.push(split('row', Array.from({ length: Math.min(perRow, n - i) }, (): Place => 'chat')));
  return tidy(split('col', rows));
}

export const arranged = (n: number, mode: ArrangeMode): Place => rowsOf(n, mode === 'row' ? n : mode === 'col' ? 1 : Math.ceil(Math.sqrt(n)));

/** The least a layout can be. `mins` = each leaf's least width (default: a chat alone). */
export function minSize(p: Place, mins?: readonly number[]): Area {
  let i = 0;
  const walk = (n: Place): Area => {
    if (n === 'chat') return { width: mins?.[i++] ?? GROUPS.placedMinWidth, height: GROUPS.chatMinHeight };
    const k = n.kids.map(walk);
    const w = k.map((x) => x.width); const h = k.map((x) => x.height);
    return n.dir === 'row' ? { width: sum(w), height: Math.max(...h) } : { width: Math.max(...w), height: sum(h) };
  };
  return walk(p);
}

export function fits(p: Place, area: Area): boolean {
  const m = minSize(p);
  return (area.width === 0 || m.width <= area.width) && (area.height === 0 || m.height <= area.height);
}

/** The layout as it is drawn now: the saved one, or rows of as many as fit across while the window is too small for it (the saved one comes back with the room). */
export function shownPlace(p: Place, area: Area): Place {
  if (fits(p, area)) return p;
  const n = leafCount(p);
  return rowsOf(n, Math.min(n, Math.max(1, area.width === 0 ? n : Math.floor(area.width / GROUPS.placedMinWidth))));
}

/** The tree that says what a project's chats look like now: its own, else the plain row (or two rows). */
export const basePlace = (cols: ColumnsState, area: Area): Place => shownPlace(cols.place ?? plainRows(cols, area), area);

function plainRows(cols: ColumnsState, area: Area): Place {
  const n = cols.slots.length;
  const per = chatsPerRow(n, area.width, area.height, GROUPS.chatMin);
  const w = cols.weights?.length === n ? cols.weights : undefined;
  const rows: Place[] = [];
  for (let i = 0; i < n; i += per) { const size = Math.min(per, n - i); rows.push(split('row', Array.from({ length: size }, (): Place => 'chat'), w?.slice(i, i + size))); }
  return tidy(split('col', rows));
}

export interface Divider { /** Child indexes from the root to the split. */ path: number[]; /** Between child `at` and the next one. */ at: number; dir: 'row' | 'col'; box: Box; /** Every child's size along the split, px. */ sizes: number[]; mins: number[] }

/** Every chat's box and every divider, in whole px. Nothing goes under its minimum: a layout that needs more than the area is larger than it (the area scrolls). */
export function placeBoxes(p: Place, area: Area, mins?: readonly number[]): { boxes: Box[]; dividers: Divider[]; overflow: boolean } {
  const boxes: Box[] = []; const dividers: Divider[] = [];
  const need = minSize(p, mins);
  const walk = (n: Place, b: Box, path: number[], from: number): void => {
    if (n === 'chat') { boxes.push(b); return; }
    const row = n.dir === 'row';
    const total = row ? b.width : b.height;
    let leaf = from;
    const least = n.kids.map((k) => { const c = leafCount(k); const m = minSize(k, mins?.slice(leaf, leaf + c)); leaf += c; return row ? m.width : m.height; });
    const px = shareWidths(total, least, n.sizes).map(Math.floor);
    px[px.length - 1] = total - sum(px.slice(0, -1));
    let pos = row ? b.left : b.top; leaf = from;
    n.kids.forEach((k, i) => {
      const box: Box = row ? { ...b, left: pos, width: px[i]! } : { ...b, top: pos, height: px[i]! };
      walk(k, box, [...path, i], leaf);
      pos += px[i]!; leaf += leafCount(k);
      if (i < n.kids.length - 1) dividers.push({ path, at: i, dir: n.dir, sizes: px, mins: least, box: row ? { left: pos, top: b.top, width: 0, height: b.height } : { left: b.left, top: pos, width: b.width, height: 0 } });
    });
  };
  walk(p, { left: 0, top: 0, width: Math.max(area.width, need.width), height: Math.max(area.height, need.height) }, [], 0);
  return { boxes, dividers, overflow: need.width > area.width || (area.height > 0 && need.height > area.height) };
}

/** New shares for the split at `path`. */
export function withSizes(p: Place, path: readonly number[], sizes: readonly number[]): Place {
  if (p === 'chat') return p;
  const [head, ...rest] = path;
  if (head === undefined) return sizes.length === p.kids.length ? { ...p, sizes: [...sizes] } : p;
  return { ...p, kids: p.kids.map((k, i) => (i === head ? withSizes(k, rest, sizes) : k)) };
}

/** A filled view and flat widths end with any change of place. */
export const plain = (cols: ColumnsState): ColumnsState => { const { full: _f, ...rest } = cols; return rest; };
const swapSlots = (cols: ColumnsState, a: number, b: number): ColumnsState => {
  const slots = [...cols.slots];
  [slots[a], slots[b]] = [slots[b]!, slots[a]!];
  return { ...plain(cols), slots, focus: b };
};
const build = (slots: (string | null)[], chat: string | null, place: Place): ColumnsState => ({ slots, focus: slots.indexOf(chat), ...(place === 'chat' ? {} : { place }) });
/** Where the leaf stands that `insertLeaf` made at leaf `at`. */
const newIndex = (at: number, edge: Edge): number => (before(edge) ? at : at + 1);

export type Refusal = 'same' | 'noRoom' | 'tooMany';

/**
 * `chat` dropped on slot `at`: at an edge it stands there (moved when it is already open), in the middle it swaps with that chat, or opens in its
 * place when it is not open. The result, or why not. It never makes a chat smaller than it can be.
 */
export function placeChatAt(cols: ColumnsState, area: Area, chat: string | null, at: number, spot: Spot): ColumnsState | Refusal {
  const from = cols.slots.indexOf(chat);
  if (from === at || at < 0 || at >= cols.slots.length) return 'same';
  if (spot === 'middle') {
    if (from >= 0) return swapSlots(cols, from, at);
    return { ...plain(cols), slots: cols.slots.map((x, i) => (i === at ? chat : x)), focus: at };
  }
  if (from < 0 && cols.slots.length >= LAYOUT.columns.max) return 'tooMany';
  const base = basePlace(cols, area);
  const without = from >= 0 ? removeLeaf(base, from)! : base;
  const slots = cols.slots.filter((_, i) => i !== from);
  const target = from >= 0 && from < at ? at - 1 : at;
  const place = insertLeaf(without, target, spot);
  if (!fits(place, area)) return 'noRoom';
  slots.splice(newIndex(target, spot), 0, chat);
  return build(slots, chat, place);
}

/** One more chat beside the focused one, where there is room: right of it, under it, else beside another. With no room it takes the place of the one farthest away (the layout stays). */
export function addChat(cols: ColumnsState, area: Area, chat: string | null): ColumnsState {
  const open = cols.slots.indexOf(chat);
  if (open >= 0) return open === cols.focus ? cols : { ...plain(cols), focus: open };
  const order = [cols.focus, ...cols.slots.map((_, i) => i).filter((i) => i !== cols.focus)];
  for (const at of order) for (const edge of ['right', 'bottom'] as const) {
    const r = placeChatAt(cols, area, chat, at, edge);
    if (typeof r !== 'string') return r;
  }
  let far = -1;
  cols.slots.forEach((_, i) => { if (i !== cols.focus && Math.abs(i - cols.focus) >= Math.abs((far < 0 ? cols.focus : far) - cols.focus)) far = i; });
  const at = far < 0 ? cols.focus : far;
  return { ...plain(cols), slots: cols.slots.map((x, i) => (i === at ? chat : x)), focus: at };
}

/** All chats in one of the quick shapes; null when it does not fit or is how they stand already. */
export function arrangeChats(cols: ColumnsState, area: Area, mode: ArrangeMode): ColumnsState | null {
  const n = cols.slots.length;
  if (n < 2) return null;
  const place = arranged(n, mode);
  // A plain row too long for the window scrolls sideways, so it is not a grid yet, even where a grid is what would be drawn for it.
  const now = cols.place ? shownPlace(cols.place, area) : plainRows(cols, area);
  if (!fits(place, area) || (!cols.full && JSON.stringify(now) === JSON.stringify(place))) return null;
  return { slots: cols.slots, focus: cols.focus, place };
}

/**
 * The keyboard's way to move slot `at`: it swaps with the chat on that side; with none there it takes that whole side of the view.
 * Null when it stands there already or there is no room.
 */
export function moveChat(cols: ColumnsState, area: Area, at: number, edge: Edge): ColumnsState | null {
  if (cols.slots.length < 2 || at < 0 || at >= cols.slots.length) return null;
  const base = basePlace(cols, area);
  const { boxes } = placeBoxes(base, area);
  const me = boxes[at]!;
  const row = axis(edge) === 'row';
  const overlap = (b: Box): number => (row ? Math.min(me.top + me.height, b.top + b.height) - Math.max(me.top, b.top) : Math.min(me.left + me.width, b.left + b.width) - Math.max(me.left, b.left));
  const touches = (b: Box): boolean => (edge === 'left' ? b.left + b.width === me.left : edge === 'right' ? me.left + me.width === b.left : edge === 'top' ? b.top + b.height === me.top : me.top + me.height === b.top);
  let next = -1; let most = 0;
  boxes.forEach((b, i) => { if (i !== at && touches(b) && overlap(b) > most) { most = overlap(b); next = i; } });
  if (next >= 0) return { ...swapSlots(cols, at, next), ...(cols.place ? { place: base } : {}) };
  const rest = removeLeaf(base, at)!;
  const one = 1 / leafCount(base);
  const place = tidy(split(axis(edge), before(edge) ? ['chat', rest] : [rest, 'chat'], before(edge) ? [one, 1 - one] : [1 - one, one]));
  const chat = cols.slots[at]!;
  const others = cols.slots.filter((_, i) => i !== at);
  const slots = before(edge) ? [chat, ...others] : [...others, chat];
  if (!fits(place, area) || (sameShape(place, base) && slots.every((x, i) => x === cols.slots[i]))) return null;
  return build(slots, chat, place);
}

export const sameShape = (a: Place, b: Place): boolean =>
  a === 'chat' || b === 'chat' ? a === b : a.dir === b.dir && a.kids.length === b.kids.length && a.kids.every((k, i) => sameShape(k, b.kids[i]!));

/** A saved tree (untrusted) for `n` chats, or nothing. */
export function placeFromSaved(v: unknown, n: number): Place | undefined {
  const walk = (x: unknown, depth: number): Place | null => {
    if (x === 'chat') return x;
    if (depth > LAYOUT.columns.max || typeof x !== 'object' || x === null) return null;
    const { dir, kids, sizes } = x as { dir?: unknown; kids?: unknown; sizes?: unknown };
    if ((dir !== 'row' && dir !== 'col') || !Array.isArray(kids) || kids.length < 2 || kids.length > LAYOUT.columns.max) return null;
    if (!Array.isArray(sizes) || sizes.length !== kids.length || !sizes.every((s) => typeof s === 'number' && Number.isFinite(s) && s > 0)) return null;
    const out = kids.map((k) => walk(k, depth + 1));
    return out.every((k) => k !== null) ? { dir, kids: out as Place[], sizes: [...sizes] as number[] } : null;
  };
  const p = walk(v, 0);
  return p && p !== 'chat' && leafCount(p) === n ? tidy(p) : undefined;
}
