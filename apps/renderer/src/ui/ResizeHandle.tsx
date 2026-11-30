import { LAYOUT } from '#config';
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';

export interface ResizeHandleProps {
  /** `vertical` = a vertical bar between left/right panes (drags along x); `horizontal` = a bar between top/bottom (drags along y). */
  orientation: 'vertical' | 'horizontal';
  label: string;
  value: number;
  min: number;
  max: number;
  /** Double-click resets to this. */
  defaultValue: number;
  /** Double-click calls this instead of `onChange(defaultValue)` when the caller stores "not dragged" differently from the default number (the sidebar). */
  onReset?(): void;
  /** +1 when moving right/down grows the value (a left sidebar); -1 when it shrinks it (a right panel, a top edge). */
  direction: 1 | -1;
  /** Every change, clamped to [min, max]. */
  onChange(value: number): void;
  /** Drag started / ended (callers persist once, on end). */
  onDragChange?(dragging: boolean): void;
  className?: string;
  /** Fill the cross axis (`w-full` / `h-full`). Pass false when `className` positions it with insets (an inset handle plus `w-full` overran its box). */
  stretch?: boolean;
}

const clampTo = (v: number, min: number, max: number) => Math.round(Math.min(max, Math.max(min, v)));

/**
 * A drag-to-resize separator: hit area = the `resize-handle` size token, a hairline that lights up on hover, drag and
 * keyboard focus, arrow keys nudge by `LAYOUT.handleNudge`, Home/End jump to the bounds, double-click resets.
 */
export const RESIZE_HANDLE_VARIANTS = ['horizontal', 'vertical'] as const;
export function ResizeHandle({ orientation, label, value, min, max, defaultValue, direction, onChange, onReset, onDragChange, className, stretch = true }: ResizeHandleProps) {
  const drag = useRef<{ start: number; value: number; pointerId: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const onDragChangeRef = useRef(onDragChange);
  onDragChangeRef.current = onDragChange;
  const vertical = orientation === 'vertical';
  const pos = (e: PointerEvent) => (vertical ? e.clientX : e.clientY);
  useEffect(() => () => {
    if (!drag.current) return;
    drag.current = null;
    delete document.documentElement.dataset.resizing;
    onDragChangeRef.current?.(false);
  }, []);

  const end = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current || drag.current.pointerId !== e.pointerId) return;
    drag.current = null;
    setDragging(false);
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    delete document.documentElement.dataset.resizing;
    onDragChange?.(false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const grow = vertical ? 'ArrowRight' : 'ArrowDown';
    const shrink = vertical ? 'ArrowLeft' : 'ArrowUp';
    let next: number | null = null;
    if (e.key === grow) next = value + LAYOUT.handleNudge * direction;
    else if (e.key === shrink) next = value - LAYOUT.handleNudge * direction;
    else if (e.key === 'Home') next = min;
    else if (e.key === 'End') next = max;
    if (next === null) return;
    e.preventDefault();
    onChange(clampTo(next, min, max));
  };

  return (
    <div
      role="separator"
      data-kit="resize-handle" data-variant={orientation} data-dragging={dragging || undefined}
      aria-label={label}
      aria-orientation={orientation}
      aria-valuenow={clampTo(value, min, max)}
      aria-valuemin={min}
      aria-valuemax={max}
      // ticket 1183 (UX-60): not a Tab stop. It took focus with no visible ring (two dead Tabs per cycle). A click still focuses it, so the arrow keys nudge it after that.
      tabIndex={-1}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.focus();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        drag.current = { start: pos(e), value: clampTo(value, min, max), pointerId: e.pointerId };
        setDragging(true);
        document.documentElement.dataset.resizing = vertical ? 'col' : 'row';
        onDragChange?.(true);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || d.pointerId !== e.pointerId) return;
        onChange(clampTo(d.value + (pos(e) - d.start) * direction, min, max));
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={() => (onReset ? onReset() : onChange(clampTo(defaultValue, min, max)))}
      onKeyDown={onKeyDown}
      className={cn(
        'group/resize layer-float flex shrink-0 touch-none select-none items-center justify-center outline-none',
        vertical ? cn('w-resize-handle cursor-col-resize', stretch && 'h-full') : cn('h-resize-handle cursor-row-resize', stretch && 'w-full'),
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          'pointer-events-none bg-transparent transition-quick',
          // Owner issue 13: the edge has to read as grabbable. Hover lights it in the ring colour at the focus-ring width; a drag or focus keeps it lit.
          'group-hover/resize:bg-ring/70 group-active/resize:bg-ring group-focus-visible/resize:bg-ring group-data-[dragging]/resize:bg-ring',
          vertical ? 'h-full w-hairline group-hover/resize:w-focus-ring group-focus-visible/resize:w-focus-ring group-data-[dragging]/resize:w-focus-ring' : 'h-hairline w-full group-hover/resize:h-focus-ring group-focus-visible/resize:h-focus-ring group-data-[dragging]/resize:h-focus-ring',
        )}
      />
    </div>
  );
}
