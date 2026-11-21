/**
 * How a row of chat groups shares the width. A group is one chat and what it has open beside it: Details (a fixed column) and the pane area
 * (groups). Pure: the measured row width and what each group has open in, widths out.
 *
 * Minimums are never given up: chat column, Details and the pane area each keep theirs, so a group's minimum is the sum of what it has open.
 * When the row cannot fit every group at its minimum it is wider than the window and scrolls sideways; nothing is squeezed or overlaps.
 */
export interface GroupNeed {
  /** Details is open in this group (a fixed column). */
  details: boolean;
  /** At least one pane group (Browser, Terminal, Changes, Files…) is open. */
  panes: boolean;
}

export interface GroupPlan {
  /** The whole group (chat + Details + pane area), px. */
  width: number;
  chat: number;
  /** Details and the pane area together, px (0 = neither open). */
  panes: number;
  /** How many regions beside the chat it shows (0, 1 or 2). */
  cols: number;
  /** The least this group can be, px. */
  min: number;
}

export interface BudgetOpts { chatMin: number; detailsPx: number; paneMin: number; chatIdeal: number; colIdeal: number }

export interface RowPlan { groups: GroupPlan[]; /** The row is wider than the area: it scrolls sideways. */ overflow: boolean; width: number }

/** The least a group can be: its chat, plus Details when open, plus the pane area when any pane group is open. */
export const minOf = (n: GroupNeed, o: BudgetOpts): number => o.chatMin + (n.details ? o.detailsPx : 0) + (n.panes ? o.paneMin + 1 : 0);

/**
 * Group widths. Without `weights` every group gets its minimum plus an equal share of what is left; with `weights` (dragged on the
 * dividers, relative) the widths follow them, and a group the weights would push under its minimum is held at it.
 */
export function shareWidths(total: number, mins: readonly number[], weights?: readonly number[]): number[] {
  const n = mins.length;
  if (n === 0) return [];
  const minSum = mins.reduce((a, m) => a + m, 0);
  if (minSum >= total) return [...mins];
  if (!weights || weights.length !== n || weights.some((w) => !(w > 0))) {
    const extra = (total - minSum) / n;
    return mins.map((m) => m + extra);
  }
  // Water-fill: give by weight; whoever lands under its minimum is fixed there and the rest is shared again.
  const fixed: (number | null)[] = mins.map(() => null);
  for (let pass = 0; pass <= n; pass++) {
    const left = total - fixed.reduce<number>((a, f) => a + (f ?? 0), 0);
    const wSum = weights.reduce((a, w, i) => a + (fixed[i] === null ? w : 0), 0);
    let changed = false;
    weights.forEach((w, i) => {
      if (fixed[i] !== null) return;
      if ((left * w) / wSum < mins[i]!) { fixed[i] = mins[i]!; changed = true; }
    });
    if (!changed) return weights.map((w, i) => fixed[i] ?? (left * w) / wSum);
  }
  return [...mins];
}

/** Inside one group: Details keeps its width, the pane area takes its ideal (more when the chat does not need it), the chat keeps at least its minimum. */
export function splitGroup(width: number, need: GroupNeed, o: BudgetOpts): { chat: number; panes: number; cols: number } {
  const details = need.details ? o.detailsPx : 0;
  if (!need.details && !need.panes) return { chat: width, panes: 0, cols: 0 };
  let area = 0;
  if (need.panes) {
    const want = Math.max(o.colIdeal, width - details - o.chatIdeal);
    // +1: the pane area's own hairline is inside its width.
    const lo = o.paneMin + 1;
    const hi = Math.max(lo, width - details - o.chatMin);
    area = Math.round(Math.min(Math.max(want, lo), hi));
  }
  const panes = details + area;
  return { chat: width - panes, panes, cols: (need.details ? 1 : 0) + (need.panes ? 1 : 0) };
}

/** The whole row: share, split. Widths are whole px; the last group takes the rounding so the row fills the area exactly. */
export function planRow(total: number, needs: readonly GroupNeed[], _focus: number, o: BudgetOpts, weights?: readonly number[]): RowPlan {
  const mins = needs.map((n) => minOf(n, o));
  const raw = shareWidths(total, mins, weights);
  const widths = raw.map((w) => Math.floor(w));
  const overflow = mins.reduce((a, m) => a + m, 0) > total;
  if (!overflow && widths.length > 0) widths[widths.length - 1] = total - widths.slice(0, -1).reduce((a, w) => a + w, 0);
  const groups = widths.map((w, i) => ({ width: w, min: mins[i]!, ...splitGroup(w, needs[i]!, o) }));
  return { groups, overflow, width: overflow ? widths.reduce((a, w) => a + w, 0) : total };
}

/**
 * New weights after the divider between groups `i` and `i + 1` moves so group `i` is `leftPx` wide. Works from the widths at the start
 * of the drag (no compounding); only that pair changes, and neither goes under its minimum. Weights come back in px (relative).
 */
export function dragGroupWeights(startPx: readonly number[], mins: readonly number[], i: number, leftPx: number): number[] {
  const pair = (startPx[i] ?? 0) + (startPx[i + 1] ?? 0);
  const lo = mins[i] ?? 0; const hi = pair - (mins[i + 1] ?? 0);
  const left = Math.min(Math.max(leftPx, lo), Math.max(lo, hi));
  const next = [...startPx];
  next[i] = left;
  next[i + 1] = pair - left;
  return next;
}
