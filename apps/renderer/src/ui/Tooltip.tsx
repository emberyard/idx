import { cn } from '../lib/cn';
import { tuned } from '../theme/prefs';
import { RENDERER } from '#config';
import { cloneElement, type ReactElement, type ReactNode, type RefObject, useEffect, useId, useRef, useState } from 'react';
import { useFloating } from './floating';
import { hintShortcut } from '../keys/hints';
import { Kbd } from './Kbd';
import { Portal } from './Portal';
import { usePresence } from './presence';

/**
 * ticket 204: a menu hands focus back to its button when it closes; after a mouse click that must not pop the button's
 * tooltip up (it lingered until the next click). So focus shows a tooltip only when the last input was not a pointer.
 */
let pointerLast = false;
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => { pointerLast = true; }, true);
  window.addEventListener('keydown', () => { pointerLast = false; }, true);
}

/**
 * ticket 1175 (polish X10 / R8): tooltips warm up. When one closed less than `RENDERER.tooltipWarmMs` ago, the next opens at once, so moving the pointer
 * along a toolbar waits for the first tooltip only. Module state: one clock for the whole window.
 */
let lastClosedAt = -Infinity;
const warm = (): boolean => Date.now() - lastClosedAt < RENDERER.tooltipWarmMs;
/** Test hook: forget the last close. */
export function resetTooltipWarmth(): void { lastClosedAt = -Infinity; }

/**
 * Hover and keyboard-focus tooltip anchored to an element the caller already rendered (a truncating line, a status
 * glyph). No extra wrapper, so a flex child keeps the width it had. The bubble is the same kit tooltip as `Tooltip`.
 */
export function useAnchoredTooltip(label: string | undefined, anchor: RefObject<HTMLElement | null>, opts?: { side?: 'top' | 'bottom'; keys?: string }): {
  handlers: { onPointerEnter: () => void; onPointerLeave: () => void; onPointerDown: () => void; onFocus: () => void; onBlur: () => void };
  describedBy: string | undefined;
  node: ReactNode;
} {
  const [open, setOpen] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const floating = useRef<HTMLDivElement>(null);
  const id = useId();
  const side = opts?.side ?? 'top';
  const keys = opts?.keys;
  const live = useRef(label);
  live.current = label;
  const { mounted, closing } = usePresence(open && Boolean(label));
  const pos = useFloating(anchor, floating, mounted, { side, align: 'center' });
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => { if (!label) setOpen(false); }, [label]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const onDown = () => setOpen(false);
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown, true);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('pointerdown', onDown, true); };
  }, [open]);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) lastClosedAt = Date.now();
    wasOpen.current = open;
  }, [open]);
  const show = (delayed: boolean) => {
    if (!live.current) return;
    window.clearTimeout(timer.current);
    if (delayed && !warm()) timer.current = window.setTimeout(() => setOpen(true), tuned('tooltipDelayMs'));
    else setOpen(true);
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    setOpen(false);
  };
  const describedBy = open && label ? id : undefined;
  return {
    handlers: {
      onPointerEnter: () => show(true),
      onPointerLeave: hide,
      onPointerDown: hide,
      onFocus: () => { if (!pointerLast) show(false); },
      onBlur: hide,
    },
    describedBy,
    node: mounted && label ? (
      <Portal>
        <div
          ref={floating}
          id={id}
          role="tooltip"
          data-kit="tooltip" data-variant={keys ? 'label-key' : 'label'}
          style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, maxHeight: pos?.maxHeight, maxWidth: pos ? `min(var(--idx-size-tooltip-max), ${pos.maxWidth}px)` : undefined, visibility: pos ? 'visible' : 'hidden' }}
          data-closing={closing || undefined}
          className="pointer-events-none fixed z-50 flex overflow-hidden animate-tooltip-in items-center gap-2 rounded-sm border border-border bg-popover px-2 py-1 text-meta text-foreground shadow-menu data-[closing]:animate-tooltip-out"
        >
          {label}
          {keys ? <Kbd keys={keys} /> : null}
        </div>
      </Portal>
    ) : null,
  };
}

/**
 * ticket 1175 (polish X9): a tooltip is a floating layer like a menu: `popover` fill, a hairline, the menu shadow, radius sm (6), 13/18 text, the default
 * Kbd tone. It used to be the inverted foreground colour, the brightest object on screen in dark. It fades out (120, ease in) instead of vanishing.
 *
 * `className` styles the anchor wrapper, e.g. `min-w-0` so a truncating trigger can shrink inside a flex row. */
export const TOOLTIP_VARIANTS = ['label', 'label-key'] as const;
export function Tooltip({ label, keys, side = 'top', className, children }: { label: string; keys?: string; side?: 'top' | 'bottom'; className?: string; children: ReactElement<Record<string, unknown>> }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const tip = useAnchoredTooltip(label, anchor, { side, ...(keys ? { keys } : {}) });
  return (
    <span ref={anchor} className={cn('inline-flex', className)} {...tip.handlers} onClick={keys ? () => { hintShortcut(keys, label); } : undefined}>
      {cloneElement(children, { 'aria-describedby': tip.describedBy })}
      {tip.node}
    </span>
  );
}
