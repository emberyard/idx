import { forwardRef, type ReactNode, type Ref, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { type FloatSide, useFloating } from './floating';
import { Portal } from './Portal';

/**
 * ticket 1339: a popup that belongs to a box (the composer's `/` and `@` menus and history search above the message box, the allow-all
 * confirmation under its button) drawn in the shared floating layer instead of inside the box, so no scrolling or `overflow: hidden`
 * ancestor can cut it. Its anchor is the element it is written in (its parent); it keeps that box's width (`match`), sits on `side` of
 * it (flipping when there is no room), stays inside the window, is capped to the room there (`children(maxHeight)`), and closes with
 * its anchor (unmounted by the owner; `onLost` when the anchor scrolls away).
 */
export const AnchoredLayer = forwardRef(function AnchoredLayer({ side = 'top', align = 'start', gap, match = true, className, onLost, children, ...data }: {
  side?: FloatSide;
  align?: 'start' | 'end';
  gap?: number;
  /** Take the anchor's width (a menu across the message box). */
  match?: boolean;
  className?: string;
  onLost?: () => void;
  children: (maxHeight: number | undefined) => ReactNode;
} & Record<`data-${string}`, string | undefined>, ref: Ref<HTMLDivElement | null>) {
  const marker = useRef<HTMLSpanElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => box.current as HTMLDivElement, []);
  const anchor = useMemo(() => ({
    get current() { return marker.current?.parentElement ?? null; },
    set current(_: HTMLElement | null) { /* read-only view */ },
  }), []);
  const pos = useFloating(anchor, box, true, { side, align, ...(gap === undefined ? {} : { gap }), ...(onLost ? { onLost } : {}) });
  const [width, setWidth] = useState<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (!match) return undefined;
    const el = anchor.current;
    const update = () => { const w = el?.getBoundingClientRect().width; setWidth(w ? w : undefined); };
    update();
    const ro = typeof ResizeObserver === 'undefined' || !el ? null : new ResizeObserver(update);
    if (ro && el) ro.observe(el);
    return () => ro?.disconnect();
  }, [anchor, match]);
  return (
    <>
      <span ref={marker} hidden />
      <Portal>
        <div ref={box} {...data} className={cn('app-no-drag fixed layer-menu', className)}
          style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, width, maxWidth: pos?.maxWidth, visibility: pos ? 'visible' : 'hidden' }}>
          {children(pos?.maxHeight)}
        </div>
      </Portal>
    </>
  );
});
