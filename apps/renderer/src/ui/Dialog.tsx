import { type ReactNode, type RefObject, useEffect, useId, useRef } from 'react';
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
  children: ReactNode;
}

export function Dialog({ open, onOpenChange, title, hideTitle = false, description, placement = 'center', className, initialFocusRef, children }: DialogProps) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();
  useOverlayRegistration(open);
  useFocusTrap(ref, open, initialFocusRef);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onOpenChange(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onOpenChange]);
  const { mounted, closing } = usePresence(open);
  if (!mounted) return null;
  return (
    <Portal>
      <div
        data-closing={closing || undefined}
        // ticket 82: the dialog never runs past the window. The backdrop pads it below the top bar (window buttons) and off
        // the bottom edge; the dialog caps to what is left (max-h-full) and scrolls inside.
        className={cn('dialog-backdrop app-no-drag fixed inset-0 z-50 flex animate-tooltip-in justify-center px-4 pb-4 data-[closing]:pointer-events-none data-[closing]:animate-toast-out',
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
          className={cn('glass flex max-h-full w-full max-w-dialog flex-col overflow-y-auto overscroll-contain animate-popup-in rounded-2xl in-data-[closing]:animate-popup-out border border-border text-foreground shadow-dialog outline-none', className)}
        >
          <h2 id={titleId} className={hideTitle ? 'sr-only' : 'shrink-0 px-4 pt-4 text-base font-semibold'}>{title}</h2>
          {description ? <p id={descId} className="shrink-0 px-4 pt-1 text-sm text-muted-foreground">{description}</p> : null}
          {children}
        </div>
      </div>
    </Portal>
  );
}
