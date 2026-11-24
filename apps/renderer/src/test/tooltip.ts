import { act } from '@testing-library/react';

/**
 * ticket 1191: the hover text of an element is the kit tooltip, not a `title` attribute. Opens it the way the keyboard does (focus shows it at once),
 * reads its words, and closes it again. Null when the element owes no tooltip (a line that fits).
 */
export function tipOf(el: Element): string | null {
  const before = new Set(document.querySelectorAll('[role="tooltip"]'));
  // A focus after a pointer press (a test that clicked a menu open) does not show a tooltip; a key press first makes it a keyboard focus again.
  act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' })); el.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); });
  const id = el.getAttribute('aria-describedby')?.split(' ').find((x) => document.getElementById(x)?.getAttribute('role') === 'tooltip');
  // An anchor with `describe: false` has no aria-describedby: its tooltip is the one this focus opened.
  const opened = id ? document.getElementById(id) : [...document.querySelectorAll('[role="tooltip"]')].find((n) => !before.has(n));
  const text = opened?.textContent ?? null;
  act(() => { el.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
  return text;
}

/** Every box reads as cut off (scroll size past client size), so a `Truncate` owes its tooltip in jsdom. Returns the undo. */
export function clipEverything(): () => void {
  const sw = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollWidth');
  const cw = Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth');
  Object.defineProperty(Element.prototype, 'scrollWidth', { configurable: true, get: () => 400 });
  Object.defineProperty(Element.prototype, 'clientWidth', { configurable: true, get: () => 100 });
  return () => {
    if (sw) Object.defineProperty(Element.prototype, 'scrollWidth', sw); else delete (Element.prototype as { scrollWidth?: number }).scrollWidth;
    if (cw) Object.defineProperty(Element.prototype, 'clientWidth', cw); else delete (Element.prototype as { clientWidth?: number }).clientWidth;
  };
}
