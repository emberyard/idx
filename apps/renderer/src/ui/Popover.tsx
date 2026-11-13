import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { tabbables } from './focus';
import { useFloating } from './floating';
import { useOverlayRegistration } from './overlay';
import { Portal } from './Portal';
import { usePresence } from './presence';

/**
 * ticket 1164 (wave 3 kit): an anchored panel for content that is not a menu (a form, a picker with its own controls, a preview). It hangs under (or over) `anchorRef`,
 * moves focus inside when it opens (`focus="in"`, the default) and gives it back to what had it when it closes. Esc closes the top layer and stops there (so a
 * dialog under it stays); a press outside closes it. `focus="stay"` is for a listbox that keeps focus on its trigger (`Select`). Fill and hairline from the
 * popover tokens, the menu shadow, enter 180 out 120 (the shared presence). Built on the kit's own floating, overlay and presence primitives.
 */
export const POPOVER_VARIANTS = ['anchored'] as const;
export interface PopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorRef: RefObject<HTMLElement | null>;
  /** Names the panel for a screen reader. */
  label: string;
  side?: 'top' | 'bottom';
  align?: 'start' | 'end' | 'center';
  focus?: 'in' | 'stay';
  initialFocusRef?: RefObject<HTMLElement | null>;
  className?: string;
  /** Pass the id when something else (a trigger's `aria-controls`) must point at the panel. */
  id?: string;
  children: ReactNode;
  /** `presentation` when the panel only frames a widget that has its own role (a listbox). */
  role?: 'dialog' | 'presentation';
  /** The panel is at least as wide as its anchor (a `Select`'s list). */
  matchAnchorWidth?: boolean;
}
export function Popover({ open, onOpenChange, anchorRef, label, side = 'bottom', align = 'start', focus = 'in', initialFocusRef, className, id, children, role = 'dialog', matchAnchorWidth = false }: PopoverProps) {
  const panel = useRef<HTMLDivElement>(null);
  const fallbackId = useId();
  const { mounted, closing } = usePresence(open);
  const pos = useFloating(anchorRef, panel, mounted, { side, align, avoid: true });
  useOverlayRegistration(open, panel);
  const [anchorWidth, setAnchorWidth] = useState<number | undefined>(undefined);
  useEffect(() => { if (open && matchAnchorWidth) setAnchorWidth(anchorRef.current?.getBoundingClientRect().width); }, [open, matchAnchorWidth, anchorRef]);
  const prior = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!open) return;
    prior.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (focus === 'in') (initialFocusRef?.current ?? (panel.current ? tabbables(panel.current)[0] : null) ?? panel.current)?.focus();
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !anchorRef.current?.contains(t)) onOpenChange(false);
    };
    // Esc is read in the capture phase so the top layer closes first and nothing beneath it (a dialog's own handler) sees the key.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab' && focus === 'in' && role === 'dialog') {
        const root = panel.current;
        if (!root) return;
        const list = tabbables(root);
        if (list.length === 0) { e.preventDefault(); return; }
        const first = list[0]!;
        const last = list[list.length - 1]!;
        const active = document.activeElement;
        const inside = active instanceof Node && root.contains(active);
        if (!inside || (e.shiftKey && active === first) || (!e.shiftKey && active === last)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        }
        return;
      }
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onOpenChange(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
      if (focus === 'in') prior.current?.focus?.();
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!mounted) return null;
  return (
    <Portal>
      <div
        ref={panel} id={id ?? fallbackId} role={role} aria-label={role === 'dialog' ? label : undefined} tabIndex={-1}
        data-kit="popover" data-variant="anchored" data-closing={closing || undefined} aria-hidden={closing || undefined}
        style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, maxHeight: pos?.maxHeight, maxWidth: pos ? `${pos.maxWidth}px` : undefined, minWidth: anchorWidth, visibility: pos ? 'visible' : 'hidden' }}
        className={cn('app-no-drag fixed z-50 min-w-menu-min animate-popup-in overscroll-contain overflow-y-auto rounded-lg border border-border bg-popover text-foreground shadow-menu outline-none data-[closing]:pointer-events-none data-[closing]:animate-popup-out', className)}
      >
        {children}
      </div>
    </Portal>
  );
}
