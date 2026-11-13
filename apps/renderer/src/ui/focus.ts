import { type RefObject, useEffect } from 'react';

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),textarea:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';

function isHiddenFromTrap(el: HTMLElement): boolean {
  if (el instanceof HTMLInputElement && el.type === 'hidden') return true;
  return el.closest('[hidden], [aria-hidden="true"]') !== null;
}

/** Focusable elements inside `root`, skipping hidden inputs and anything in a hidden or aria-hidden subtree. */
export function focusableIn(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !isHiddenFromTrap(el));
}

/** Tab stops in document order, skipping anything inside a menu that is about to close. */
export function tabbables(root: ParentNode = document.body): HTMLElement[] {
  return focusableIn(root).filter((el) => {
    if (el.closest('[role="menu"]')) return false;
    return el.tabIndex >= 0;
  });
}

/** After a menu closes on Tab: move to the next (or previous) stop after `from`. Stays on `from` at the ends. */
export function focusAfter(from: HTMLElement | null, backward: boolean): void {
  if (!from) return;
  const list = tabbables();
  const i = list.indexOf(from);
  if (i < 0) { from.focus(); return; }
  const next = list[i + (backward ? -1 : 1)];
  (next ?? from).focus();
}

export function useFocusTrap(ref: RefObject<HTMLElement | null>, active: boolean, initial?: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!active) return;
    const root = ref.current;
    if (!root) return;
    const previous = document.activeElement as HTMLElement | null;
    const items = () => focusableIn(root);
    (initial?.current ?? items()[0] ?? root).focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const list = items();
      if (list.length === 0) return;
      const first = list[0]!;
      const last = list[list.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    root.addEventListener('keydown', onKey);
    return () => {
      root.removeEventListener('keydown', onKey);
      previous?.focus();
    };
  }, [ref, active, initial]);
}

/**
 * ticket 1183 (R2-52): the focus ring is for the KEYBOARD. A text field always matches `:focus-visible`, so a field focused by the page on open
 * (Settings search, a palette) drew the ring with no key pressed. `data-focus-kbd` is set on <html> by Tab (the keyboard moving focus) and cleared by
 * any pointer press; styles.css hides the ring on text fields while it is absent. A field you click into shows its caret and border, not the ring.
 */
export const FOCUS_KBD_ATTR = 'data-focus-kbd';
export function installFocusModality(doc: Document = document): () => void {
  const root = doc.documentElement;
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Tab') root.setAttribute(FOCUS_KBD_ATTR, ''); };
  const onPointer = () => root.removeAttribute(FOCUS_KBD_ATTR);
  doc.addEventListener('keydown', onKey, true);
  doc.addEventListener('pointerdown', onPointer, true);
  return () => { doc.removeEventListener('keydown', onKey, true); doc.removeEventListener('pointerdown', onPointer, true); };
}
if (typeof document !== 'undefined') installFocusModality();
