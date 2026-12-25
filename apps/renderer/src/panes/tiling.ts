import { PANES } from '#config';
import type { PaneKind, PaneLayout } from './paneLayout';
import { allPanes } from './paneLayout';

/**
 * The pane area as groups, one per kind of tool. Groups tile by how many are open and how wide the area is: no arrangement to manage, and the
 * Browser (when open) always comes first and takes the larger share. Only sizes are the person's: each divider keeps a weight per chat.
 * Details is not a group (it is a fixed column beside the chat), so it never appears here.
 */
export const GROUP_ORDER = ['browser', 'work', 'terminal', 'files'] as const satisfies readonly PaneKind[];
export type GroupKind = (typeof GROUP_ORDER)[number];
export const isGroupKind = (k: PaneKind): k is GroupKind => k !== 'info';

/** The groups an arrangement holds (what was open, wherever it sat): in the fixed order. Old mixed strips become one group per kind. */
export function groupKinds(l: PaneLayout): GroupKind[] {
  const open = new Set(allPanes(l));
  return GROUP_ORDER.filter((k) => open.has(k));
}

/** ticket 2006: how many groups an area can show at a usable size: two across only when both stay `groupMinW` wide, as many rows as `rowMin` allows. */
export const groupsThatFit = (width: number, height: number): number => Math.max(1, Math.floor(height / PANES.rowMin)) * (width >= PANES.groupMinW * 2 ? 2 : 1);

export interface TileRow { id: string; cells: GroupKind[] }
export interface TilePlan { id: string; rows: TileRow[] }

/** 1 = the whole area; 2 = stacked in a narrow area, side by side in a wide one; 3 = one on top, two below; 4 = 2×2; more = rows of two. */
export function planTiles(kinds: readonly GroupKind[], width: number): TilePlan | null {
  const n = kinds.length;
  if (n === 0) return null;
  if (n === 1) return { id: '1', rows: [{ id: 'r0', cells: [kinds[0]!] }] };
  if (n === 2) {
    return width < PANES.stackBelow
      ? { id: '2v', rows: [{ id: 'r0', cells: [kinds[0]!] }, { id: 'r1', cells: [kinds[1]!] }] }
      : { id: '2h', rows: [{ id: 'r0', cells: [kinds[0]!, kinds[1]!] }] };
  }
  if (n >= 3 && width < PANES.groupMinW * 2) return { id: `${n}v`, rows: kinds.map((k, i) => ({ id: `r${i}`, cells: [k] })) };
  if (n === 3) return { id: '3', rows: [{ id: 'r0', cells: [kinds[0]!] }, { id: 'r1', cells: [kinds[1]!, kinds[2]!] }] };
  const rows: TileRow[] = [];
  for (let i = 0; i < n; i += 2) rows.push({ id: `r${i / 2}`, cells: kinds.slice(i, i + 2) });
  return { id: String(n), rows };
}

/** A weight's storage key: the plan, then the row (`r0`) or the cell in a row (`r0.c1`). */
export const rowKey = (plan: TilePlan, i: number): string => `${plan.id}.${plan.rows[i]!.id}`;
export const cellKey = (plan: TilePlan, row: number, i: number): string => `${plan.id}.${plan.rows[row]!.id}.c${i}`;

/** The weight a divider side has until it is dragged: the Browser is the bigger one. */
export const defaultWeight = (hasBrowser: boolean): number => (hasBrowser ? PANES.bigShare : 1);

export interface Resolved { rows: { key: string; weight: number; cells: { kind: GroupKind; key: string; weight: number }[] }[] }

/** Every row and cell with its weight: the dragged one, else the default. Weights are relative inside their own row or column. */
export function resolveWeights(plan: TilePlan, saved: Readonly<Record<string, number>> | undefined): Resolved {
  const w = (key: string, fallback: number): number => {
    const v = saved?.[key];
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fallback;
  };
  return {
    rows: plan.rows.map((r, ri) => ({
      key: rowKey(plan, ri),
      weight: w(rowKey(plan, ri), r.cells.includes('browser') && plan.rows.length > 1 ? 2 : 1),
      cells: r.cells.map((kind, ci) => ({ kind, key: cellKey(plan, ri, ci), weight: w(cellKey(plan, ri, ci), defaultWeight(kind === 'browser' && r.cells.length > 1)) })),
    })),
  };
}

/**
 * A divider drag between two neighbours that were `a` and `b` px along the axis: the first becomes `a + delta`, neither under `min`.
 * Returns the two new weights (their sum is unchanged, so the rest of the row or column does not move).
 */
export function dragPair(wa: number, wb: number, a: number, b: number, delta: number, min: number): { a: number; b: number } {
  const total = a + b;
  const lo = Math.min(min, total / 2);
  const na = Math.min(total - lo, Math.max(lo, a + delta));
  const sum = wa + wb;
  return { a: (na / total) * sum, b: ((total - na) / total) * sum };
}
