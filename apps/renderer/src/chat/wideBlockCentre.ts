import { type RefObject, useLayoutEffect } from 'react';

/**
 * ticket 1259: a code block, table or diff wider than the prose column grows the same amount on each side of the column's centre. CSS gives
 * the block its width (fit-content, capped by `--wide-w`); this measures how far past the column it went and moves it left by half of that
 * (`--wide-shift`). The margin never changes the block's width, so one measure is enough and nothing loops. A block that fits is not moved.
 */
export function wideShift(blockPx: number, columnPx: number): number {
  return Math.max(0, Math.round((blockPx - columnPx) / 2));
}

export function centreWideBlocks(root: HTMLElement): void {
  const column = root.clientWidth;
  for (const el of root.querySelectorAll<HTMLElement>(':scope > [data-wide-block]')) {
    const shift = wideShift(el.offsetWidth, column);
    const next = shift > 0 ? `${shift}px` : '';
    if (el.style.getPropertyValue('--wide-shift') !== next) {
      if (next) el.style.setProperty('--wide-shift', next);
      else el.style.removeProperty('--wide-shift');
    }
  }
}

export function useWideBlockCentre(ref: RefObject<HTMLElement | null>, content: unknown): void {
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return undefined;
    centreWideBlocks(root);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => centreWideBlocks(root));
    ro.observe(root);
    for (const el of root.querySelectorAll<HTMLElement>(':scope > [data-wide-block]')) ro.observe(el);
    return () => ro.disconnect();
  }, [ref, content]);
}
