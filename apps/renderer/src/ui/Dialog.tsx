import { DIALOG_SEVERITY, type DialogSeverity } from '#config';
import { X } from 'lucide-react';
import { type CSSProperties, type ReactNode, type RefObject, useEffect, useId, useMemo, useRef, useSyncExternalStore } from 'react';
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
  /** `palette` = the search box's own, higher top. */
  placement?: 'center' | 'top' | 'palette';
  style?: CSSProperties;
  /** ticket 1178 (polish P8): false = no scrim; the layer separates by fill, border and shadow, and a click outside still closes it (the palette). */
  dim?: boolean;
  className?: string;
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** ticket 586: `danger` = a confirm that loses something (shield, a 4 px bar, Cancel focused first). */
  severity?: DialogSeverity;
  /**
   * ticket 1164: `md` is the 480 dialog, `wide` the 720 one (the guide, a long form). `window` covers the whole window (Settings): no scrim, no
   * frame, its own header leaves room for the window buttons, and it scrolls inside its own panes. `variant` says what the dialog is for; a
   * `danger` severity is always `danger`.
   */
  size?: 'md' | 'wide' | 'window';
  variant?: 'confirm' | 'form';
  /** A labelled close control, focused first when `closeRef` is also `initialFocusRef`. */
  closeLabel?: string;
  closeRef?: RefObject<HTMLButtonElement | null>;
  /**
   * ticket 1356: a request from outside the app that only the owner can answer (a phone asking to pair). It stays in front of every other
   * dialog, even one opened after it: those wait behind it (inert), and Escape never reaches them while it is open.
   */
  inFront?: boolean;
  /** ticket 1882: opened by the app, not by a press: it never takes focus from someone who is typing. */
  unasked?: boolean;
  children: ReactNode;
}

/** Tailwind needs whole class names, so the colour token and shape of DIALOG_SEVERITY are looked up here. */
const BAR: Record<string, string> = { error: 'bg-error' };
/** ticket 1175 (polish O1): every dialog has the same corner (ticket 1259 r2: radius dialog, 14); a danger dialog is told by its bar and its shield, not by square corners. */
const SHAPE: Record<string, string> = { rounded: 'rounded-dialog', square: 'rounded-dialog' };
/** A danger dialog without its own initial focus starts on the button marked `data-dialog-cancel`. */
export const DIALOG_CANCEL_ATTR = 'data-dialog-cancel';

/** Open dialogs, oldest first. Esc closes only the front one. Dialogs under it are inert. */
const dialogStack: { id: number; inFront: boolean }[] = [];
/** The front dialog: the newest `inFront` one, else the newest. */
function frontId(): number | undefined {
  for (let i = dialogStack.length - 1; i >= 0; i -= 1) if (dialogStack[i]!.inFront) return dialogStack[i]!.id;
  return dialogStack.at(-1)?.id;
}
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

/** ticket 1164: the contract's variants and widths (`size.dialog` 480, `size.dialog-wide` 720). `window` has no width token: it is the window. */
export const DIALOG_VARIANTS = ['confirm', 'form', 'danger'] as const;
export const DIALOG_SIZE_TOKENS = { md: 'dialog', wide: 'dialog-wide' } as const;
export function Dialog({ open, onOpenChange, title, hideTitle = false, description, placement = 'center', dim = true, className, style, initialFocusRef, severity = DIALOG_SEVERITY.default, size = 'md', variant = 'form', closeLabel, closeRef, inFront = false, unasked = false, children }: DialogProps) {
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
    return frontId() === id;
  }, () => true);
  useOverlayRegistration(open);
  useFocusTrap(ref, open && front, initialFocusRef ?? (danger ? cancelFocus : undefined), unasked);
  useEffect(() => {
    if (!open) return;
    const id = ++dialogSeq;
    stackId.current = id;
    dialogStack.push({ id, inFront });
    pingFront();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || frontId() !== id) return;
      e.stopPropagation();
      onOpenChange(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      const at = dialogStack.findIndex((d) => d.id === id);
      if (at >= 0) dialogStack.splice(at, 1);
      if (stackId.current === id) stackId.current = 0;
      pingFront();
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onOpenChange, inFront]);
  const { mounted, closing } = usePresence(open);
  if (!mounted) return null;
  const whole = size === 'window';
  return (
    <Portal>
      <div
        data-closing={closing || undefined}
        data-behind={!front || undefined}
        inert={!front || undefined}
        // ticket 82: the dialog never runs past the window. The backdrop pads it below the top bar (window buttons) and off
        // the bottom edge; the dialog caps to what is left (max-h-full) and scrolls inside. ticket 1207: one definite row (grid-rows-1), or
        // max-h-full has no height to resolve against and the 805 px Settings dialog ran off any window shorter than that.
        // An `inFront` dialog sits one layer up (the menu layer), so a dialog opened after it is still painted beneath it.
        className={cn('app-no-drag fixed inset-0', inFront ? 'layer-menu' : 'layer-dialog', 'grid grid-rows-1 data-[closing]:pointer-events-none',
          whole ? '' : cn('px-4 pb-4', dim ? '' : 'data-[behind]:invisible', placement === 'palette' ? 'place-items-start justify-items-center pt-palette-top' : placement === 'top' ? 'place-items-start justify-items-center pt-dialog-top' : 'place-items-center pt-topbar'))}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onOpenChange(false);
        }}
      >
        {dim && !whole ? <div data-dialog-scrim data-size={size} className="dialog-backdrop absolute inset-0 layer-base animate-tooltip-in data-[closing]:animate-toast-out" data-closing={closing || undefined} onMouseDown={() => onOpenChange(false)} /> : null}
        <div
          ref={ref}
          style={style}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={description ? descId : undefined}
          tabIndex={-1}
          data-severity={severity}
          data-kit="dialog" data-variant={danger ? 'danger' : variant} data-size={size}
          className={cn('relative layer-sticky flex w-full flex-col text-foreground outline-none', whole
            ? 'h-full min-h-0 overflow-hidden bg-background animate-tooltip-in in-data-[closing]:animate-toast-out'
            : cn('max-h-full', size === 'wide' ? 'max-w-dialog-wide' : 'max-w-dialog', 'overflow-y-auto overscroll-contain animate-popup-in in-data-[closing]:animate-popup-out border border-border bg-popover shadow-dialog', SHAPE[level.shape]), className)}
        >
          {/* ticket 1183 r3: a danger dialog is told by its title and the button, not a rail or a shield. */}
          <h2 id={titleId} className={hideTitle ? 'sr-only' : cn('section-title min-w-0 shrink-0 break-words px-4 pt-4', closeLabel && 'pr-12')}>
            {title}
          </h2>
          {closeLabel ? (
            <button ref={closeRef} type="button" aria-label={closeLabel} data-dialog-close onClick={() => onOpenChange(false)}
              className="absolute right-4 top-3 flex size-control items-center justify-center rounded-md text-muted-foreground transition-quick hover:bg-overlay-hover hover:text-foreground active:bg-overlay-pressed focus-ring">
              <X aria-hidden className="size-icon" />
            </button>
          ) : null}
          {description ? <p id={descId} className="min-w-0 shrink-0 whitespace-pre-line break-words px-4 pt-1 text-sm text-muted-foreground">{description}</p> : null}
          {children}
        </div>
      </div>
    </Portal>
  );
}
