/**
 * ticket 1273: how a row of chat groups shares the width. A group is one chat and the pane columns that belong to it. Pure: the
 * measured row width and what each group wants in, widths out.
 *
 * Order of giving way when the row is too narrow (owner: "handle it very carefully", never crush):
 *  1. a group's pane columns fold into tabs, one column at a time, the group farthest from the focused one first;
 *  2. when every group is down to one pane column (or none), the row is wider than the window and scrolls sideways.
 * No chat goes under `chatMin`, no pane column under `paneMin`.
 */
export interface GroupNeed {
  /** Pane columns this group's saved layout has on screen (0 = no panes, or hidden). */
  cols: number;
  /** The first pane column is Details alone (it is happy narrower than a tool). */
  infoFirst: boolean;
}

export interface GroupPlan {
  /** The whole group (chat + panes), px. */
  width: number;
  chat: number;
  panes: number;
  /** Pane columns it shows (the rest are tabs). */
  cols: number;
}

export interface BudgetOpts { chatMin: number; paneMin: number; chatIdeal: number; colIdeal: number; infoIdeal: number }

export interface RowPlan { groups: GroupPlan[]; /** The row is wider than the area: it scrolls sideways. */ overflow: boolean; width: number }

const minOf = (cols: number, o: BudgetOpts): number => o.chatMin + cols * o.paneMin;

/** The pane columns each group shows, folded until the row fits (or nothing more can fold). */
export function foldCols(total: number, needs: readonly GroupNeed[], focus: number, o: BudgetOpts): number[] {
  const cols = needs.map((n) => Math.max(0, n.cols));
  const sum = () => cols.reduce((a, c) => a + minOf(c, o), 0);
  while (sum() > total) {
    // The group farthest from the focus with more than one pane column gives one up; ties go to the right one.
    let pick = -1; let far = -1;
    cols.forEach((c, i) => { const d = Math.abs(i - focus); if (c > 1 && d >= far) { pick = i; far = d; } });
    if (pick < 0) break;
    cols[pick] = cols[pick]! - 1;
  }
  return cols;
}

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

/** Inside one group: the panes take their ideal (tools may take what the chat does not need beyond `chatIdeal`), the chat the rest. */
export function splitGroup(width: number, need: GroupNeed, cols: number, o: BudgetOpts): { chat: number; panes: number } {
  if (cols <= 0) return { chat: width, panes: 0 };
  const ideal = need.infoFirst ? o.infoIdeal + (cols - 1) * o.colIdeal : cols * o.colIdeal;
  const want = need.infoFirst && cols === 1 ? ideal : Math.max(ideal, width - o.chatIdeal);
  const lo = cols * o.paneMin;
  const hi = Math.max(lo, width - o.chatMin);
  const panes = Math.round(Math.min(Math.max(want, lo), hi));
  return { chat: width - panes, panes };
}

/** The whole row: fold, share, split. Widths are whole px; the last group takes the rounding so the row fills the area exactly. */
export function planRow(total: number, needs: readonly GroupNeed[], focus: number, o: BudgetOpts, weights?: readonly number[]): RowPlan {
  const cols = foldCols(total, needs, focus, o);
  const mins = cols.map((c) => minOf(c, o));
  const raw = shareWidths(total, mins, weights);
  const widths = raw.map((w) => Math.floor(w));
  const overflow = mins.reduce((a, m) => a + m, 0) > total;
  if (!overflow && widths.length > 0) widths[widths.length - 1] = total - widths.slice(0, -1).reduce((a, w) => a + w, 0);
  const groups = widths.map((w, i) => ({ width: w, cols: cols[i]!, ...splitGroup(w, needs[i]!, cols[i]!, o) }));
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
