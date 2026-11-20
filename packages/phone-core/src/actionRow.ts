/**
 * How a row of decisions lays out. A button never shrinks below the width of its words: a row that cannot hold
 * the next label wraps, and a label that cannot fit even on two lines moves into the overflow menu.
 * Widths are points. The glyph width is deliberately wide so a row is never marked as fitting when it does not.
 */
export const ACTION_GLYPH_PT = 11;
export const ACTION_PAD_PT = 32;
export const ACTION_GAP_PT = 12;
/** Two lines of a headline button. A label wider than this at the given row width goes to the menu. */
export const ACTION_MAX_LINES = 2;

export interface ActionItem {
  id: string;
  label: string;
  /** Drawn on its own line, after the others (the bottom of the card, where a thumb rests). */
  primary?: boolean;
}

export interface ActionPlan {
  rows: string[][];
  menu: string[];
}

/** `fontScale` is the Dynamic Type scale in force (1 = default). Words grow with it; the padding does not. */
export const labelMinPt = (label: string, fontScale = 1): number => Math.ceil(label.length * ACTION_GLYPH_PT * Math.max(1, fontScale) + ACTION_PAD_PT);

export function planActions(items: readonly ActionItem[], width: number, fontScale = 1): ActionPlan {
  const rows: string[][] = [];
  const menu: string[] = [];
  const fitsSlot = (item: ActionItem, count: number): boolean => {
    const slot = (width - ACTION_GAP_PT * (count - 1)) / count;
    return labelMinPt(item.label, fontScale) <= slot * ACTION_MAX_LINES;
  };
  const rest = items.filter((item) => !item.primary);
  let row: ActionItem[] = [];
  const flush = () => { if (row.length) { rows.push(row.map((item) => item.id)); row = []; } };
  for (const item of rest) {
    if (labelMinPt(item.label, fontScale) > width * ACTION_MAX_LINES) { flush(); menu.push(item.id); continue; }
    const trial = [...row, item];
    if (trial.every((entry) => fitsSlot(entry, trial.length))) row = trial;
    else { flush(); row = [item]; }
  }
  flush();
  // The main action is last, on its own line, at the bottom of the card where a thumb rests.
  for (const item of items) {
    if (!item.primary) continue;
    if (labelMinPt(item.label, fontScale) > width * ACTION_MAX_LINES) menu.push(item.id);
    else rows.push([item.id]);
  }
  return { rows, menu };
}
