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
  /** ticket 1178 (polish P8): false = no scrim; the layer separates by fill, border and shadow, and a click outside still closes it (the palette). */
  dim?: boolean;
  className?: string;
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** ticket 586: `danger` = a confirm that loses something (shield, a 4 px bar, Cancel focused first). */
  severity?: DialogSeverity;
  /** ticket 1164: `md` is the 480 dialog, `wide` the 720 one (the guide, a long form). `variant` says what the dialog is for; a `danger` severity is always `danger`. */
  size?: 'md' | 'wide';
  variant?: 'confirm' | 'form';
  /** A labelled close control, focused first when `closeRef` is also `initialFocusRef`. */
  closeLabel?: string;
  closeRef?: RefObject<HTMLButtonElement | null>;
  children: ReactNode;
}

/** Tailwind needs whole class names, so the colour token and shape of DIALOG_SEVERITY are looked up here. */
const BAR: Record<string, string> = { error: 'bg-error' };
/** ticket 1175 (polish O1): every dialog has the same corner (radius xl, 16); a danger dialog is told by its bar and its shield, not by square corners. */
const SHAPE: Record<string, string> = { rounded: 'rounded-xl', square: 'rounded-xl' };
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

/** ticket 1164: the contract's variants and widths (`size.dialog` 480, `size.dialog-wide` 720). */
export const DIALOG_VARIANTS = ['confirm', 'form', 'danger'] as const;
export const DIALOG_SIZE_TOKENS = { md: 'dialog', wide: 'dialog-wide' } as const;
export function Dialog({ open, onOpenChange, title, hideTitle = false, description, placement = 'center', dim = true, className, initialFocusRef, severity = DIALOG_SEVERITY.default, size = 'md', variant = 'form', closeLabel, closeRef, children }: DialogProps) {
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
        className={cn('app-no-drag fixed inset-0 z-50 flex justify-center px-4 pb-4 data-[closing]:pointer-events-none', dim ? 'dialog-backdrop animate-tooltip-in data-[closing]:animate-toast-out' : 'data-[behind]:invisible',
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
          data-kit="dialog" data-variant={danger ? 'danger' : variant} data-size={size}
          className={cn('relative flex max-h-full w-full flex-col', size === 'wide' ? 'max-w-dialog-wide' : 'max-w-dialog', ' overflow-y-auto overscroll-contain animate-popup-in in-data-[closing]:animate-popup-out border border-border bg-popover text-foreground shadow-dialog outline-none', SHAPE[level.shape], className)}
        >
          {level.token ? <span aria-hidden data-dialog-bar className={cn('absolute inset-y-0 left-0 w-1', BAR[level.token])} /> : null}
          <h2 id={titleId} className={hideTitle ? 'sr-only' : cn('section-title shrink-0 px-4 pt-4', closeLabel && 'pr-12', level.icon && 'flex items-center gap-2')}>
            {level.icon && !hideTitle ? <ShieldAlert aria-hidden data-dialog-icon className="size-icon shrink-0 text-error-foreground" /> : null}
            {title}
          </h2>
          {closeLabel ? (
            <button ref={closeRef} type="button" aria-label={closeLabel} data-dialog-close onClick={() => onOpenChange(false)}
              className="absolute right-4 top-3 flex size-control items-center justify-center rounded-control text-muted-foreground transition-quick hover:bg-overlay-hover hover:text-foreground active:bg-overlay-pressed focus-ring">
              <X aria-hidden className="size-icon" />
            </button>
          ) : null}
          {description ? <p id={descId} className="shrink-0 whitespace-pre-line px-4 pt-1 text-sm text-muted-foreground">{description}</p> : null}
          {children}
        </div>
      </div>
    </Portal>
  );
}
