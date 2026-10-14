import { cn } from '../lib/cn';
import { RENDERER } from '#config';
import { cloneElement, type ReactElement, useEffect, useId, useRef, useState } from 'react';
import { useFloating } from './floating';
import { hintShortcut } from '../keys/hints';
import { Kbd } from './Kbd';
import { Portal } from './Portal';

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
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  const show = (delayed: boolean) => {
    window.clearTimeout(timer.current);
    if (delayed) timer.current = window.setTimeout(() => setOpen(true), RENDERER.tooltipDelayMs);
    else setOpen(true);
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    setOpen(false);
  };
  return (
    <span ref={anchor} className={cn('inline-flex', className)} onPointerEnter={() => show(true)} onPointerLeave={hide} onFocus={() => show(false)} onBlur={hide} onClick={keys ? () => { hintShortcut(keys, label); } : undefined}>
      {cloneElement(children, { 'aria-describedby': open ? id : undefined })}
      {open ? (
        <Portal>
          <div
            ref={floating}
            id={id}
            role="tooltip"
            style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, maxHeight: pos?.maxHeight, maxWidth: pos ? `min(var(--idx-size-tooltip-max), ${pos.maxWidth}px)` : undefined, visibility: pos ? 'visible' : 'hidden' }}
            className="pointer-events-none fixed z-50 flex overflow-hidden animate-tooltip-in items-center gap-1.5 rounded-md bg-foreground px-2 py-1 text-xs text-background shadow-menu"
          >
            {label}
            {keys ? <Kbd keys={keys} /> : null}
          </div>
        </Portal>
      ) : null}
    </span>
  );
}
