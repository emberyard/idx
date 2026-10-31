import { DISPLAY, type DisplaySizeId } from '#config';

/** A fixed size (never `auto`): what a window actually runs at. */
export type FixedSize = Exclude<DisplaySizeId, 'auto'>;

export const scaleOf = (size: FixedSize): number => DISPLAY.scale[size];

/**
 * Auto: the size for a window `width` px wide (its real width: `outerWidth`, which zoom never changes). `prev` makes it
 * sticky around a threshold (±`DISPLAY.hysteresis`), so a window dragged along an edge does not flip between sizes.
 */
/** The Auto table in force: ticket 670 New look on = `DISPLAY.autoNewLook` (Large from 3200 px), else `DISPLAY.auto`. */
export type AutoRows = typeof DISPLAY.auto;
export const autoRows = (newLook: boolean): AutoRows => (newLook ? DISPLAY.autoNewLook : DISPLAY.auto);

export function autoSize(width: number, prev: FixedSize | null = null, table: AutoRows = DISPLAY.auto): FixedSize {
  const rows = [...table].sort((a, b) => b.minWidth - a.minWidth);
  const raw = rows.find((r) => width >= r.minWidth)?.size ?? DISPLAY.autoFallback;
  if (prev === null || prev === raw) return raw;
  const at = rows.findIndex((r) => r.size === prev);
  const floor = at >= 0 ? rows[at]!.minWidth - DISPLAY.hysteresis : Number.NEGATIVE_INFINITY;
  const above = at < 0 ? rows.at(-1) : rows[at - 1];
  const ceiling = above ? above.minWidth + DISPLAY.hysteresis : Number.POSITIVE_INFINITY;
  return width >= floor && width < ceiling ? prev : raw;
}

/** The size a window runs at: its own choice, else the global one; `auto` resolves from the width. */
export function resolveSize(own: DisplaySizeId | undefined, global: DisplaySizeId, width: number, prev: FixedSize | null = null, table: AutoRows = DISPLAY.auto): FixedSize {
  const id = own ?? global;
  return id === 'auto' ? autoSize(width, prev, table) : id;
}

/** One step bigger (+1) or smaller (-1) than `from`, stopping at the ends. */
export function stepSize(from: FixedSize, dir: 1 | -1): FixedSize {
  const at = DISPLAY.steps.indexOf(from);
  return DISPLAY.steps[Math.min(DISPLAY.steps.length - 1, Math.max(0, at + dir))]!;
}
