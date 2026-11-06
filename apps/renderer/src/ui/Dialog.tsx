import { DIALOG_SEVERITY, type DialogSeverity } from '#config';
import { ShieldAlert, X } from 'lucide-react';
import { type ReactNode, type RefObject, useEffect, useId, useMemo, useRef, useSyncExternalStore } from 'react';
import { cn } from '../lib/cn';
import { useFocusTrap } from './focus';
import { useOverlayRegistration } from './overlay';
import { Portal } from './Portal';
import { usePresence } from './presence';

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  hideTitle?: boolean;
  description?: string;
  placement?: 'center' | 'top';
  className?: string;
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** ticket 586: `danger` = a confirm that loses something (shield, heavy bar, square corners, Cancel focused first). */
  severity?: DialogSeverity;
  /** A labelled close control, focused first when `closeRef` is also `initialFocusRef`. */
  closeLabel?: string;
  closeRef?: RefObject<HTMLButtonElement | null>;
  children: ReactNode;
}

/** Tailwind needs whole class names, so the colour token and shape of DIALOG_SEVERITY are looked up here. */
const BAR: Record<string, string> = { error: 'bg-error' };
const SHAPE: Record<string, string> = { rounded: 'rounded-2xl', square: 'rounded-none' };
/** A danger dialog without its own initial focus starts on the button marked `data-dialog-cancel`. */
export const DIALOG_CANCEL_ATTR = 'data-dialog-cancel';

/** Open dialogs, oldest first. Esc closes only the last one. Dialogs under it are inert. */
const dialogStack: number[] = [];
let dialogSeq = 0;
let frontRev = 0;
const frontSubs = new Set<() => void>();
function pingFront() {
  frontRev += 1;
  for (const fn of frontSubs) fn();
}
function subscribeFront(fn: () => void) {
  frontSubs.add(fn);
  return () => { frontSubs.delete(fn); };
}

export function Dialog({ open, onOpenChange, title, hideTitle = false, description, placement = 'center', className, initialFocusRef, severity = DIALOG_SEVERITY.default, closeLabel, closeRef, children }: DialogProps) {
  const ref = useRef<HTMLDivElement>(null);
  const level = DIALOG_SEVERITY.levels[severity];
  const danger = severity === 'danger';
  const cancelFocus = useMemo<RefObject<HTMLElement | null>>(() => ({ get current() { return ref.current?.querySelector<HTMLElement>(`[${DIALOG_CANCEL_ATTR}]`) ?? null; } }), []);
  const titleId = useId();
  const descId = useId();
  const stackId = useRef(0);
  const front = useSyncExternalStore(subscribeFront, () => {
    void frontRev;
    const id = stackId.current;
    if (!open || id === 0) return true;
    return dialogStack.at(-1) === id;
  }, () => true);
  useOverlayRegistration(open);
  useFocusTrap(ref, open && front, initialFocusRef ?? (danger ? cancelFocus : undefined));
  useEffect(() => {
    if (!open) return;
    const id = ++dialogSeq;
    stackId.current = id;
    dialogStack.push(id);
    pingFront();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || dialogStack.at(-1) !== id) return;
      e.stopPropagation();
      onOpenChange(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      const at = dialogStack.lastIndexOf(id);
      if (at >= 0) dialogStack.splice(at, 1);
      if (stackId.current === id) stackId.current = 0;
      pingFront();
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onOpenChange]);
  const { mounted, closing } = usePresence(open);
  if (!mounted) return null;
  return (
    <Portal>
      <div
        data-closing={closing || undefined}
        data-behind={!front || undefined}
        inert={!front || undefined}
        // ticket 82: the dialog never runs past the window. The backdrop pads it below the top bar (window buttons) and off
        // the bottom edge; the dialog caps to what is left (max-h-full) and scrolls inside.
        className={cn('dialog-backdrop app-no-drag fixed inset-0 z-50 flex animate-tooltip-in justify-center px-4 pb-4 data-[closing]:pointer-events-none data-[closing]:animate-toast-out',
          !front && 'hidden',
          placement === 'top' ? 'items-start pt-palette-top' : 'items-center pt-topbar')}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onOpenChange(false);
        }}
      >
        <div
          ref={ref}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={description ? descId : undefined}
          tabIndex={-1}
          data-severity={severity}
          className={cn('glass relative flex max-h-full w-full max-w-dialog flex-col overflow-y-auto overscroll-contain animate-popup-in in-data-[closing]:animate-popup-out border border-border text-foreground shadow-dialog outline-none', SHAPE[level.shape], className)}
        >
          {level.token ? <span aria-hidden data-dialog-bar className={cn('absolute inset-y-0 left-0 w-1.5', BAR[level.token])} /> : null}
          <div className={cn('flex shrink-0 items-start gap-2 px-4 pt-4', hideTitle && !closeLabel && 'sr-only')}>
            <h2 id={titleId} className={cn('min-w-0 flex-1 text-left text-base font-semibold', hideTitle && 'sr-only', level.icon && !hideTitle && 'flex items-center gap-2')}>
              {level.icon && !hideTitle ? <ShieldAlert aria-hidden data-dialog-icon className="size-icon shrink-0 text-error-foreground" /> : null}
              {title}
            </h2>
            {closeLabel ? (
              <button ref={closeRef} type="button" aria-label={closeLabel} data-dialog-close onClick={() => onOpenChange(false)}
                className="flex size-control shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <X aria-hidden className="size-icon" />
              </button>
            ) : null}
          </div>
          {description ? <p id={descId} className="shrink-0 px-4 pt-1 text-sm text-muted-foreground">{description}</p> : null}
          {children}
        </div>
      </div>
    </Portal>
  );
}
