import { cn } from '../lib/cn';
import { tuned } from '../theme/prefs';
import { RENDERER } from '#config';
import { cloneElement, type ReactElement, useEffect, useId, useRef, useState } from 'react';
import { useFloating } from './floating';
import { hintShortcut } from '../keys/hints';
import { Kbd } from './Kbd';
import { Portal } from './Portal';

/**
 * ticket 204: a menu hands focus back to its button when it closes; after a mouse click that must not pop the button's
 * tooltip up (it lingered until the next click). So focus shows a tooltip only when the last input was not a pointer.
 */
let pointerLast = false;
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => { pointerLast = true; }, true);
  window.addEventListener('keydown', () => { pointerLast = false; }, true);
}

/** `className` styles the anchor wrapper, e.g. `min-w-0` so a truncating trigger can shrink inside a flex row. */
export function Tooltip({ label, keys, side = 'top', className, children }: { label: string; keys?: string; side?: 'top' | 'bottom'; className?: string; children: ReactElement<Record<string, unknown>> }) {
  const [open, setOpen] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const anchor = useRef<HTMLSpanElement>(null);
  const floating = useRef<HTMLDivElement>(null);
  const id = useId();
  const pos = useFloating(anchor, floating, open, { side, align: 'center' });
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    // ticket 218: a press anywhere (a menu row, the sidebar) ends it: it used to stay over whatever opened next
    const onDown = () => setOpen(false);
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown, true);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('pointerdown', onDown, true); };
  }, [open]);
  const show = (delayed: boolean) => {
    window.clearTimeout(timer.current);
    if (delayed) timer.current = window.setTimeout(() => setOpen(true), tuned('tooltipDelayMs'));
    else setOpen(true);
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    setOpen(false);
  };
  return (
    <span ref={anchor} className={cn('inline-flex', className)} onPointerEnter={() => show(true)} onPointerLeave={hide} onPointerDown={hide} onFocus={() => { if (!pointerLast) show(false); }} onBlur={hide} onClick={keys ? () => { hintShortcut(keys, label); } : undefined}>
      {cloneElement(children, { 'aria-describedby': open ? id : undefined })}
      {open ? (
        <Portal>
          <div
            ref={floating}
            id={id}
            role="tooltip"
            style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, maxHeight: pos?.maxHeight, maxWidth: pos ? `min(var(--idx-size-tooltip-max), ${pos.maxWidth}px)` : undefined, visibility: pos ? 'visible' : 'hidden' }}
            className="pointer-events-none fixed z-50 flex overflow-hidden animate-tooltip-in items-center gap-1.5 rounded-md bg-foreground px-2 py-1 text-xs text-background shadow-none"
          >
            {label}
            {keys ? <Kbd keys={keys} tone="on-inverse" /> : null}
          </div>
        </Portal>
      ) : null}
    </span>
  );
}
