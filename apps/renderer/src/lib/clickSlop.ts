import { TAB_DRAG } from '#config';

/**
 * ticket 603 (same cause as ticket 600): Chromium turns a press on a draggable element into a drag after about 4 px of pointer travel and then
 * fires no click, and a trackpad press wobbles that much. A drag that never travels `TAB_DRAG.clickSlopPx` (screen px) from where it began
 * is the click it was meant to be. One drag at a time, so one shared tracker serves every draggable row and tab.
 */
type Point = { screenX: number; screenY: number };
let drag: { x: number; y: number; far: boolean } | null = null;

export const dragSlop = {
  begin(e: Point) { drag = { x: e.screenX, y: e.screenY, far: false }; },
  /** Feed every `drag` and `dragend` event. The last drag event of a drag reports 0,0 and is ignored. */
  note(e: Point) {
    if (!drag || (e.screenX === 0 && e.screenY === 0)) return;
    if (Math.hypot(e.screenX - drag.x, e.screenY - drag.y) >= TAB_DRAG.clickSlopPx) drag.far = true;
  },
  /** True when the drag really moved (or none is tracked): only then may a drop reorder anything. */
  far(): boolean { return drag?.far ?? true; },
  /** Ends the drag; true when it never left the slop, i.e. it was a click. */
  end(e: Point): boolean {
    this.note(e);
    const click = drag !== null && !drag.far;
    drag = null;
    return click;
  },
};

/** Call from `onDragEnd`: a drag that stayed inside the slop clicks the pressed element (or `target`), which runs its own click handler. */
export function dragEndAsClick(e: Point & { currentTarget: HTMLElement }, target?: HTMLElement | null): void {
  if (dragSlop.end(e)) (target ?? e.currentTarget).click();
}
