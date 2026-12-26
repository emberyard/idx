import { type RefObject, useEffect } from 'react';
import { mayMoveFocus } from './focusPolicy';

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

export function useFocusTrap(ref: RefObject<HTMLElement | null>, active: boolean, initial?: RefObject<HTMLElement | null>, unasked = false) {
  useEffect(() => {
    if (!active) return;
    const root = ref.current;
    if (!root) return;
    const previous = document.activeElement as HTMLElement | null;
    const items = () => focusableIn(root);
    // ticket 1882: a dialog nobody pressed for does not take the keyboard from someone who is typing.
    if (!unasked || mayMoveFocus()) (initial?.current ?? items()[0] ?? root).focus();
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
      // A trap that lets go while focus already sits in another layer (a dialog opened over this one took it) leaves it there: handing it back
      // to this layer's opener pulled focus out of the newer dialog onto the message box.
      const now = document.activeElement;
      if (now instanceof HTMLElement && now !== document.body && !root.contains(now) && now.closest('[role="dialog"], [role="alertdialog"]')) return;
      if (unasked && !focusIsLost() && !(now && root.contains(now))) return; // the person is somewhere else: leave them there
      // ticket 1353: the opener, or the message box when the opener left with the menu that held it; never the page body.
      returnFocus(previous && previous !== document.body ? previous : null);
      returnFocusIfLost(previous);
    };
  }, [ref, active, initial, unasked]);
}

/**
 * ticket 1183 (R2-52): the focus ring is for the KEYBOARD. A text field always matches `:focus-visible`, so a field focused by the page on open
 * (Settings search, a palette) drew the ring with no key pressed. `data-focus-kbd` is set on <html> by Tab (the keyboard moving focus) and cleared by
 * any pointer press; styles.css hides the ring on text fields while it is absent. A field you click into shows its caret and border, not the ring.
 */
export const FOCUS_KBD_ATTR = 'data-focus-kbd';
const FOCUS_MOVING_KEYS: ReadonlySet<string> = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Enter', ' ']);
export function installFocusModality(doc: Document = document): () => void {
  const root = doc.documentElement;
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Tab') { root.setAttribute(FOCUS_KBD_ATTR, ''); return; }
    // Keys that move focus along a list (arrows, Home, End, paging) count as the keyboard too, except inside a text field, where they move the caret.
    if (!FOCUS_MOVING_KEYS.has(e.key)) return;
    const t = e.target;
    if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    root.setAttribute(FOCUS_KBD_ATTR, '');
  };
  const onPointer = () => root.removeAttribute(FOCUS_KBD_ATTR);
  doc.addEventListener('keydown', onKey, true);
  doc.addEventListener('pointerdown', onPointer, true);
  return () => { doc.removeEventListener('keydown', onKey, true); doc.removeEventListener('pointerdown', onPointer, true); };
}
if (typeof document !== 'undefined') installFocusModality();

/** ticket 1353: a place focus may go: on the page, drawn, enabled and not behind a modal or a closing layer. */
function canTake(el: Element | null | undefined): el is HTMLElement {
  if (!(el instanceof HTMLElement) || !el.isConnected || el === el.ownerDocument.body || el === el.ownerDocument.documentElement) return false;
  if (el.closest('[inert], [aria-hidden="true"], [data-closing]')) return false;
  if ((el as HTMLButtonElement).disabled) return false;
  // a document with no layout (tests) has no boxes at all: only the attributes above decide there
  return el.getClientRects().length > 0 || el.ownerDocument.body.getClientRects().length === 0;
}
/** True when nothing useful has focus: the body, the document, or an element that has just left the page. */
export function focusIsLost(doc: Document = document): boolean {
  const a = doc.activeElement;
  return !a || a === doc.body || a === doc.documentElement || !a.isConnected;
}
/** ticket 1551: the control a closing layer last gave focus back to, and when. */
let handedBack: { el: Element; at: number } | null = null;
/** How long after a hand-back the focus event still counts as that hand-back (the event comes in the same tick). */
const HANDED_BACK_MS = 200;
/**
 * ticket 1551: true when `el` has just got focus because a closing menu, popover or dialog gave it back (not because the person moved there). A tooltip
 * is for a control the person moved to; one that popped up on a hand-back stood over the Browser page and froze it as a still after Esc on More.
 */
export function wasJustHandedBack(el: EventTarget | null | undefined): boolean {
  const yes = !!handedBack && handedBack.el === el && Date.now() - handedBack.at <= HANDED_BACK_MS;
  if (yes) handedBack = null; // one focus event is one hand-back: reaching the control again by the keyboard is the person's own move
  return yes;
}
/** ticket 2049: focus the app moves for the person (a page opened by its key): the control is ready, and its tooltip stays away until they point or move to it. */
export function focusQuietly(el: HTMLElement): void {
  handedBack = { el, at: Date.now() };
  el.focus();
}
/**
 * ticket 1353: after a menu, popover, sheet or dialog closes, focus goes back to the control that opened it. When that control is gone (the row
 * it belonged to was archived, the menu that opened the dialog has closed), it goes to the message box; never to the page body.
 */
export function returnFocus(opener: HTMLElement | null | undefined, fallback?: HTMLElement | null): void {
  for (const el of [opener, fallback]) {
    if (!canTake(el)) continue;
    handedBack = { el, at: Date.now() };
    el.focus({ preventScroll: true });
    if (document.activeElement === el) return;
  }
  // ticket 2035: beside the Inbox list the keyboard stays free, so the page's keys and the next card go on; the message box takes it only when it is pressed.
  if (document.querySelector('[data-inbox-reader]')) return;
  const box = [...document.querySelectorAll<HTMLElement>('textarea[aria-label="Message"]')].find(canTake);
  if (box) { box.focus({ preventScroll: true }); return; }
  const main = document.querySelector<HTMLElement>('main [tabindex], main');
  if (canTake(main)) main.focus({ preventScroll: true });
}
/** The same, one frame later and only when focus was lost: a click away onto another control keeps that control's focus. */
export function returnFocusIfLost(opener: HTMLElement | null | undefined, fallback?: HTMLElement | null): void {
  const run = () => { if (focusIsLost()) returnFocus(opener, fallback); };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run); else setTimeout(run, 0);
}

/**
 * ticket 1353: when the control that has focus leaves the page (an approval card that was answered, a side panel that closed, a row that was
 * archived), the browser drops focus on the page body and the next key goes nowhere. The keeper notices that (the last focused element is gone and
 * nothing has focus) and gives focus to the message box. A layer that closes hands focus back to its own opener first; this only catches what is left.
 */
export function installFocusKeeper(doc: Document = document): () => void {
  if (typeof MutationObserver === 'undefined' || !doc.body) return () => {};
  let last: Element | null = null;
  const onIn = (e: FocusEvent) => { if (e.target instanceof HTMLElement && e.target !== doc.body) last = e.target; };
  doc.addEventListener('focusin', onIn, true);
  // ticket 1882: a click somewhere else since: the person has moved on, so nothing is handed back for the one they left.
  const onDown = (e: Event) => { if (last && !(e.target instanceof Node && last.contains(e.target))) last = null; };
  doc.addEventListener('pointerdown', onDown, true);
  const mo = new MutationObserver(() => {
    if (!last || last.isConnected || !focusIsLost(doc)) return;
    const gone = last;
    last = null;
    const run = () => { if (focusIsLost(doc) && !gone.isConnected) returnFocus(null); };
    // two frames: a layer that closed in the same commit hands focus to its own opener first (one frame), and that wins
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(run)); else setTimeout(run, 0);
  });
  mo.observe(doc.body, { childList: true, subtree: true });
  return () => { doc.removeEventListener('focusin', onIn, true); doc.removeEventListener('pointerdown', onDown, true); mo.disconnect(); };
}
if (typeof document !== 'undefined' && document.body) installFocusKeeper();
