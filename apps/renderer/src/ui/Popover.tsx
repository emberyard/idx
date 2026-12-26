import { layout } from '@idx/tokens';
import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from 'react';
import { useEdgeFadeY } from '../lib/useEdgeFade';
import { cn } from '../lib/cn';
import { returnFocus, returnFocusIfLost, tabbables } from './focus';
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
/** A dialog popover keeps Tab inside its panel (focus 'in'); the top popover's handler runs. */
const popTabHandlers = new Map<number, (e: KeyboardEvent) => void>();
let popSeq = 0;
let popListening = false;

function onPopKey(e: KeyboardEvent): void {
  if (e.key === 'Tab') { const tid = popStack.at(-1); if (tid !== undefined) popTabHandlers.get(tid)?.(e); return; }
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
  /** A menu that opens from its own button, with the menu's gap, over whatever box holds the button (the model list, the context popover). */
  fromAnchor?: boolean;
}
export function Popover({ open, onOpenChange, anchorRef, label, side = 'bottom', align = 'start', focus = 'in', initialFocusRef, className, id, children, role = 'dialog', matchAnchorWidth = false, fromAnchor = false }: PopoverProps) {
  const panel = useRef<HTMLDivElement>(null);
  const { mounted, closing } = usePresence(open);
  const { fade, onScroll } = useEdgeFadeY(panel, mounted);
  const fallbackId = useId();
  const pos = useFloating(anchorRef, panel, mounted, { side, align, ...(fromAnchor ? { gap: layout.menuFromButton } : { avoid: true }), onLost: () => { if (open) onOpenChange(false); } });
  useOverlayRegistration(open, panel);
  const [anchorWidth, setAnchorWidth] = useState<number | undefined>(undefined);
  useEffect(() => { if (open && matchAnchorWidth) setAnchorWidth(anchorRef.current?.getBoundingClientRect().width); }, [open, matchAnchorWidth, anchorRef]);
  const prior = useRef<HTMLElement | null>(null);
  const stackId = useRef(0);
  const onOpenChangeRef = useRef(onOpenChange);
  const anchorRefRef = useRef(anchorRef);
  const focusModeRef = useRef(focus);
  const roleRef = useRef(role);
  onOpenChangeRef.current = onOpenChange;
  anchorRefRef.current = anchorRef;
  focusModeRef.current = focus;
  roleRef.current = role;
  // Register in render so a parent is under its child even when the child's effect runs first.
  if (open && stackId.current === 0) {
    const sid = ++popSeq;
    stackId.current = sid;
    popStack.push(sid);
  } else if (!open && stackId.current !== 0) {
    const at = popStack.lastIndexOf(stackId.current);
    if (at >= 0) popStack.splice(at, 1);
    popKeyHandlers.delete(stackId.current);
    popDownHandlers.delete(stackId.current);
    popTabHandlers.delete(stackId.current);
    stackId.current = 0;
  }
  useEffect(() => {
    if (!open) return;
    const sid = stackId.current;
    popKeyHandlers.set(sid, () => onOpenChangeRef.current(false));
    popDownHandlers.set(sid, (e) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !anchorRefRef.current.current?.contains(t)) onOpenChangeRef.current(false);
    });
    if (focusModeRef.current === 'in' && roleRef.current === 'dialog') {
      popTabHandlers.set(sid, (e) => {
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
      });
    }
    syncPopListeners();
    prior.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const mode = focusModeRef.current;
    return () => {
      const at = popStack.lastIndexOf(sid);
      if (at >= 0) popStack.splice(at, 1);
      popKeyHandlers.delete(sid);
      popDownHandlers.delete(sid);
      popTabHandlers.delete(sid);
      if (stackId.current === sid) stackId.current = 0;
      syncPopListeners();
      // ticket 1353: back to what had focus; when that is gone (or a click away left focus on nothing), the anchor, then the message box.
      if (mode === 'in') { const back = prior.current?.isConnected ? prior.current : anchorRefRef.current.current; returnFocus(back, anchorRefRef.current.current); }
      returnFocusIfLost(prior.current, anchorRefRef.current.current);
    };
  }, [open]);
  // ticket 1353: focus moves in once the panel is placed (before that it is `visibility: hidden` and cannot take focus).
  const placed = pos !== null && pos !== undefined;
  const tookFocus = useRef(false);
  useEffect(() => {
    if (!open) { tookFocus.current = false; return; }
    if (focus !== 'in' || !placed || tookFocus.current) return;
    tookFocus.current = true;
    (initialFocusRef?.current ?? (panel.current ? tabbables(panel.current)[0] : null) ?? panel.current)?.focus({ preventScroll: true });
  }, [open, placed]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!mounted) return null;
  return (
    <Portal>
      <div
        ref={panel} id={id ?? fallbackId} role={role} aria-label={role === 'dialog' ? label : undefined} tabIndex={-1}
        data-kit="popover" data-variant="anchored" data-side={pos?.side} data-fade={fade === 'none' ? undefined : fade} data-closing={closing || undefined} aria-hidden={closing || undefined}
        onScroll={onScroll}
        style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, maxHeight: pos?.maxHeight, maxWidth: pos ? `${pos.maxWidth}px` : undefined, minWidth: anchorWidth, visibility: pos ? 'visible' : 'hidden' }}
        className={cn('app-no-drag edge-fade-y fixed layer-menu min-w-menu-min animate-popup-in overscroll-contain overflow-y-auto rounded-lg border border-popover-border bg-popover text-foreground shadow-menu outline-none data-[closing]:pointer-events-none data-[closing]:animate-popup-out', className)}
      >
        {children}
      </div>
    </Portal>
  );
}
