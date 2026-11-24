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

/** What `useAnchoredTooltip` hands back: handlers for the anchor, the bubble id while it is open, and the bubble itself (a portal). */
export interface AnchoredTooltip {
  handlers: { onPointerEnter: () => void; onPointerLeave: () => void; onPointerDown: () => void; onFocus: () => void; onBlur: () => void };
  describedBy: string | undefined;
  node: ReactNode;
}

/**
 * ticket 1191: the kit tooltip on an element the caller already renders (a truncating line, a status glyph, a fold header), with no
 * wrapper, so a flex child keeps its width. It replaces the browser `title=` hover text. An empty or missing label shows nothing, so a
 * line that fits (no tooltip owed) costs only the hook. Same bubble, delay, warmth and close rules as `Tooltip`.
 */
export function useAnchoredTooltip(label: string | undefined, anchor: RefObject<HTMLElement | null>, opts: { side?: 'top' | 'bottom'; keys?: string; gap?: number; show?: boolean } = {}): AnchoredTooltip {
  const { side = 'top', keys, gap, show: keep } = opts;
  const enabled = typeof label === 'string' && label.trim().length > 0;
  const [hovered, setOpen] = useState(false);
  const open = enabled && (hovered || keep === true);
  const timer = useRef<number | undefined>(undefined);
  const floating = useRef<HTMLDivElement>(null);
  const id = useId();
  const live = useRef(enabled);
  live.current = enabled;
  const { mounted, closing } = usePresence(open);
  // ticket 1339: a tip whose trigger scrolls away or is removed closes.
  const pos = useFloating(anchor, floating, mounted, { side, align: 'center', ...(gap === undefined ? {} : { gap }), onLost: () => setOpen(false) });
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => { if (!enabled) { window.clearTimeout(timer.current); setOpen(false); } }, [enabled]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    // ticket 218: a press anywhere (a menu row, the sidebar) ends it: it used to stay over whatever opened next
    const onDown = () => setOpen(false);
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown, true);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('pointerdown', onDown, true); };
  }, [open]);
  // Stamp the moment a tooltip stops being asked for (not when its fade ends): the next one reads "warm" from here.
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
  return {
    handlers: { onPointerEnter: () => show(true), onPointerLeave: hide, onPointerDown: hide, onFocus: () => { if (!pointerLast) show(false); }, onBlur: hide },
    describedBy: open ? id : undefined,
    node: mounted && enabled ? (
      <Portal>
        <div
          ref={floating}
          id={id}
          role="tooltip"
          data-kit="tooltip" data-variant={keys ? 'label-key' : 'label'}
          style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, maxHeight: pos?.maxHeight, maxWidth: pos ? `min(var(--idx-size-tooltip-max), ${pos.maxWidth}px)` : undefined, visibility: pos ? 'visible' : 'hidden' }}
          data-closing={closing || undefined}
          className="pointer-events-none fixed layer-tooltip flex overflow-hidden animate-tooltip-in items-center gap-2 rounded-md border border-popover-border bg-popover px-2 py-1 type-caption text-foreground shadow-menu data-[closing]:animate-tooltip-out"
        >
          <span className="whitespace-pre-line wrap-anywhere">{label}</span>
          {keys ? <Kbd keys={keys} /> : null}
        </div>
      </Portal>
    ) : null,
  };
}

/**
 * ticket 1175 (polish X9): a tooltip is a floating layer like a menu: `popover` fill, a hairline, the menu shadow.
 * Radius md, caption 12/500, padding 4×8. It fades out (120, ease in) instead of vanishing.
 *
 * `className` styles the anchor wrapper, e.g. `min-w-0` so a truncating trigger can shrink inside a flex row.
 * ticket 1191: a blank label is the old `title=""`: no layer, but the wrapper stays so a controlled field is not recreated when the label arrives. */
export const TOOLTIP_VARIANTS = ['label', 'label-key'] as const;
export function Tooltip({ label, keys, side = 'top', className, gap, show: keep, bare = false, children }: { label: string; keys?: string; side?: 'top' | 'bottom'; className?: string; /** Extra offset above the anchor, so a tip can clear a bar that already sits there. */ gap?: number; /** ticket 1370: shown while true, at once (a list row the keyboard is on: the row itself never takes focus). */ show?: boolean;
  /** ticket 1191: no wrapper; the child itself is the anchor (its own ref and handlers still run). For a child whose box the layout sizes (a flex-1 segment, a tab, a fold header). The child must take a ref and pointer events (not a disabled button). */ bare?: boolean; children: ReactElement<Record<string, unknown>> }) {
  const anchor = useRef<HTMLElement | null>(null);
  const tip = useAnchoredTooltip(label, anchor, { side, ...(keys ? { keys } : {}), ...(gap === undefined ? {} : { gap }), ...(keep === undefined ? {} : { show: keep }) });
  if (bare) {
    const own = children.props;
    const chain = (name: keyof AnchoredTooltip['handlers']) => (e: unknown) => { (own[name] as ((e: unknown) => void) | undefined)?.(e); tip.handlers[name](); };
    const ownRef = own.ref as ((el: HTMLElement | null) => void) | { current: HTMLElement | null } | null | undefined;
    const ref = (el: HTMLElement | null) => {
      anchor.current = el;
      if (typeof ownRef === 'function') ownRef(el);
      else if (ownRef) ownRef.current = el;
    };
    const describedBy = [own['aria-describedby'], tip.describedBy].filter(Boolean).join(' ') || undefined;
    return (
      <>
        {cloneElement(children, { ref, 'aria-describedby': describedBy, onPointerEnter: chain('onPointerEnter'), onPointerLeave: chain('onPointerLeave'), onPointerDown: chain('onPointerDown'), onFocus: chain('onFocus'), onBlur: chain('onBlur') })}
        {tip.node}
      </>
    );
  }
  return (
    <span ref={anchor as RefObject<HTMLSpanElement | null>} className={cn('inline-flex', className)} {...tip.handlers} onClick={keys ? () => { hintShortcut(keys, label); } : undefined}>
      {cloneElement(children, { 'aria-describedby': tip.describedBy })}
      {tip.node}
    </span>
  );
}
