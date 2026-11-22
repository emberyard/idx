import { type FocusEvent, type KeyboardEvent, type ReactNode, type RefObject, useRef } from 'react';
import { cn } from '../lib/cn';
import { useFloating } from './floating';
import { Portal } from './Portal';
import { usePresence } from './presence';

/**
 * ticket 1339: a small interactive bar that a hovered thing shows next to itself (a chat link's actions), in the shared floating layer
 * (`layer-menu`). It sits against `anchor` with no gap; its own padding on the anchor's side is a transparent bridge, so the pointer can
 * travel from the anchor into it without leaving both. Flips above near the window's bottom, stays inside the window, never covers its
 * anchor, closes when the anchor scrolls away (`onLost`). The owner decides when it is open (hover intent, focus, leave delay).
 */
export function HoverLayer({ anchor, open, onLost, onPointerEnter, onPointerLeave, onFocus, onBlur, onKeyDown, layerRef, className, children, ...data }: {
  anchor: RefObject<HTMLElement | null>;
  open: boolean;
  onLost: () => void;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
  onFocus?: () => void;
  onBlur?: (e: FocusEvent<HTMLDivElement>) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
  layerRef?: RefObject<HTMLDivElement | null>;
  className?: string;
  children: ReactNode;
} & Record<`data-${string}`, string | undefined>) {
  const own = useRef<HTMLDivElement>(null);
  const box = layerRef ?? own;
  const { mounted, closing } = usePresence(open);
  const pos = useFloating(anchor, box, mounted, { side: 'bottom', align: 'end', gap: 0, onLost });
  if (!mounted) return null;
  return (
    <Portal>
      <div ref={box} {...data} data-closing={closing || undefined} data-side={pos?.side}
        style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, maxWidth: pos ? `min(var(--idx-size-menu-max), ${pos.maxWidth}px)` : undefined, visibility: pos ? 'visible' : 'hidden' }}
        className={cn('app-no-drag fixed layer-menu animate-tooltip-in data-[closing]:animate-tooltip-out data-[closing]:pointer-events-none', pos?.side === 'top' ? 'pb-1.5' : 'pt-1.5', className)}
        onPointerEnter={onPointerEnter} onPointerLeave={onPointerLeave} onFocus={onFocus} onBlur={onBlur} onKeyDown={onKeyDown}>
        {children}
      </div>
    </Portal>
  );
}
