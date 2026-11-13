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

/** Open popovers, oldest first. Esc and an outside press close only the last one. */
const popStack: number[] = [];
const popKeyHandlers = new Map<number, () => void>();
const popDownHandlers = new Map<number, (e: MouseEvent) => void>();
let popSeq = 0;
let popListening = false;

function onPopKey(e: KeyboardEvent): void {
  if (e.key !== 'Escape') return;
  const id = popStack.at(-1);
  const close = id === undefined ? undefined : popKeyHandlers.get(id);
  if (!close) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  close();
}

function onPopDown(e: MouseEvent): void {
  const id = popStack.at(-1);
  popDownHandlers.get(id ?? -1)?.(e);
}

function syncPopListeners(): void {
  const need = popStack.length > 0;
  if (need === popListening) return;
  if (need) {
    document.addEventListener('mousedown', onPopDown);
    document.addEventListener('keydown', onPopKey, true);
  } else {
    document.removeEventListener('mousedown', onPopDown);
    document.removeEventListener('keydown', onPopKey, true);
  }
  popListening = need;
}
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
  const stackId = useRef(0);
  const onOpenChangeRef = useRef(onOpenChange);
  const focusModeRef = useRef(focus);
  const initialFocusRefRef = useRef(initialFocusRef);
  const anchorRefRef = useRef(anchorRef);
  onOpenChangeRef.current = onOpenChange;
  focusModeRef.current = focus;
  initialFocusRefRef.current = initialFocusRef;
  anchorRefRef.current = anchorRef;
  // Register in render so a parent is under its child even when the child's effect runs first.
  if (open && stackId.current === 0) {
    const id = ++popSeq;
    stackId.current = id;
    popStack.push(id);
  } else if (!open && stackId.current !== 0) {
    const at = popStack.lastIndexOf(stackId.current);
    if (at >= 0) popStack.splice(at, 1);
    popKeyHandlers.delete(stackId.current);
    popDownHandlers.delete(stackId.current);
    stackId.current = 0;
  }
  useEffect(() => {
    if (!open) return;
    const id = stackId.current;
    popKeyHandlers.set(id, () => onOpenChangeRef.current(false));
    popDownHandlers.set(id, (e) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !anchorRefRef.current.current?.contains(t)) onOpenChangeRef.current(false);
    });
    syncPopListeners();
    prior.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const mode = focusModeRef.current;
    if (mode === 'in') (initialFocusRefRef.current?.current ?? (panel.current ? tabbables(panel.current)[0] : null) ?? panel.current)?.focus();
    return () => {
      const at = popStack.lastIndexOf(id);
      if (at >= 0) popStack.splice(at, 1);
      popKeyHandlers.delete(id);
      popDownHandlers.delete(id);
      if (stackId.current === id) stackId.current = 0;
      syncPopListeners();
      if (mode === 'in') prior.current?.focus?.();
    };
  }, [open]);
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
