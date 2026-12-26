import { PANES } from '#config';

/** Text width at an element's own font (CSS px); null where the page cannot measure (no canvas). */
export type TextWidth = (text: string, el: HTMLElement) => number | null;

let ctx: CanvasRenderingContext2D | null | undefined;
export const canvasTextWidth: TextWidth = (text, el) => {
  if (ctx === undefined) {
    try { ctx = document.createElement('canvas').getContext('2d'); } catch { ctx = null; }
  }
  if (!ctx) return null;
  const s = getComputedStyle(el);
  ctx.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
  return ctx.measureText(text).width + (Number.parseFloat(s.letterSpacing) || 0) * text.length;
};

const px = (v: string): number => Number.parseFloat(v) || 0;

/**
 * The width one tree row needs to show its whole name: its padding, every part beside the name (chevron, icon, changed mark) at its drawn
 * width, the gaps, and the name itself at its own font (a cut name reports only the width it was given).
 */
export function rowNaturalWidth(row: HTMLElement, textWidth: TextWidth = canvasTextWidth): number | null {
  const s = getComputedStyle(row);
  const parts = [...row.children] as HTMLElement[];
  let total = px(s.paddingLeft) + px(s.paddingRight) + px(s.columnGap) * Math.max(0, parts.length - 1);
  for (const part of parts) {
    if (part.dataset.kit === 'truncate') {
      const w = textWidth(part.dataset.fullName ?? part.textContent ?? '', part);
      if (w === null) return null;
      total += w;
    } else total += part.getBoundingClientRect().width;
  }
  return total;
}

/**
 * The panel width the shown tree needs: the widest row's natural width plus what sits left and right of the rows inside the panel
 * (`frame` is the panel), plus `PANES.filesFitPadPx`. Null when nothing is shown yet or the page cannot measure.
 */
export function treeWant(box: HTMLElement, frame: HTMLElement, textWidth: TextWidth = canvasTextWidth): number | null {
  const f = frame.getBoundingClientRect();
  let most: number | null = null;
  for (const row of box.querySelectorAll<HTMLElement>('[role=treeitem]')) {
    const r = row.getBoundingClientRect();
    if (r.width <= 0) continue;
    const need = rowNaturalWidth(row, textWidth);
    if (need === null) return null;
    const want = (r.left - f.left) + need + (f.right - r.right);
    most = most === null ? want : Math.max(most, want);
  }
  return most === null ? null : most + PANES.filesFitPadPx;
}
