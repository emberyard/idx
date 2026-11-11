import { FOCUS_NAV } from '#config';
import { type RefObject, useEffect } from 'react';

/**
 * ticket 1183 (UX-59, UX-60): the sidebar is ONE Tab stop. Up / Down / Home / End move between its controls, Enter or Space opens one (they are
 * buttons), typing a few letters jumps to the row whose title starts with them. Tab leaves the sidebar; Shift+Tab comes back to the row you left.
 *
 * It is done on the DOM, once for the whole sidebar (like the pointer-focus handler in Sidebar.tsx), so no row component carries a tabIndex and a
 * list of 200 rows costs nothing per row: the stops are the buttons that are not a row's hover actions (`[data-row-trailing]`) and not a
 * resize handle or other control marked `data-no-roving`. Those keep working with the mouse; a row's menu opens with Shift+F10 / the menu key.
 */
const STOP = 'button:not([disabled]), a[href], [role="button"]:not([aria-disabled="true"])';
const SKIP = '[data-row-trailing], [data-no-roving], [role="separator"], [data-roving-skip]';

/** Every control in the sidebar the arrow keys visit, in document order. Hidden ones (a collapsed fold, `hidden`) are left out. */
export function rovingStops(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(STOP)].filter((el) => !el.closest(SKIP) && !el.closest('[hidden], [aria-hidden="true"], [inert]') && !el.matches(SKIP));
}

/** The stop that holds the tab: the one last focused, else the open chat's row, else the first. */
function currentStop(root: HTMLElement, stops: HTMLElement[], last: HTMLElement | null): HTMLElement | null {
  if (last && stops.includes(last)) return last;
  return stops.find((el) => el.closest('[data-selected]') !== null) ?? stops[0] ?? null;
}

/** Make `current` the only stop in the Tab order. Everything else is -1 (still focusable by script and by the arrow keys). */
function applyTabStops(root: HTMLElement, last: HTMLElement | null): HTMLElement | null {
  const stops = rovingStops(root);
  const cur = currentStop(root, stops, last);
  for (const el of stops) { const want = el === cur ? '0' : '-1'; if (el.getAttribute('tabindex') !== want) el.setAttribute('tabindex', want); }
  // A hover action or a resize handle is never a Tab stop (it was one: two stops per row, plus two invisible handles).
  for (const skip of root.querySelectorAll<HTMLElement>(SKIP)) {
    for (const el of [...(skip.matches(STOP) ? [skip] : []), ...skip.querySelectorAll<HTMLElement>(STOP)]) if (el.getAttribute('tabindex') !== '-1') el.setAttribute('tabindex', '-1');
  }
  return cur;
}

/** The text a row's title says, for type-ahead. */
const stopText = (el: HTMLElement): string => (el.querySelector('[data-row-title]')?.textContent ?? el.getAttribute('aria-label') ?? el.textContent ?? '').trim().toLowerCase();

const isTyping = (t: EventTarget | null): boolean => t instanceof HTMLElement && (t.isContentEditable || t.matches('input, textarea, select'));

/** Where the sidebar's one Tab stop is right now (the region key F6 lands here). */
export function sidebarStop(root: HTMLElement | null): HTMLElement | null {
  if (!root) return null;
  const stops = rovingStops(root);
  return stops.find((el) => el.getAttribute('tabindex') === '0') ?? currentStop(root, stops, null);
}

export function useRovingSidebar(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let last: HTMLElement | null = null;
    let raf = 0;
    let typed = ''; let typedAt = 0;
    const sync = () => { raf = 0; last = applyTabStops(root, last) ?? last; };
    const queue = () => { if (!raf) raf = requestAnimationFrame(sync); };
    sync();
    const mo = new MutationObserver(queue);
    mo.observe(root, { childList: true, subtree: true });
    const onFocusIn = (e: FocusEvent) => {
      const t = e.target;
      if (!(t instanceof HTMLElement)) return;
      const stop = rovingStops(root).find((el) => el === t);
      if (stop) { last = stop; applyTabStops(root, last); }
    };
    const onKey = (e: KeyboardEvent) => {
      const t = e.target;
      if (!(t instanceof HTMLElement) || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTyping(t) || t.closest('[role="menu"], [role="listbox"], [role="dialog"]')) return;
      const stops = rovingStops(root);
      const at = stops.indexOf(t);
      if (at < 0) return;
      let to: HTMLElement | undefined;
      if (e.key === 'ArrowDown') to = stops[Math.min(stops.length - 1, at + 1)];
      else if (e.key === 'ArrowUp') to = stops[Math.max(0, at - 1)];
      else if (e.key === 'Home') to = stops[0];
      else if (e.key === 'End') to = stops[stops.length - 1];
      else if (e.key.length === 1 && e.key !== ' ' && !e.shiftKey) {
        // Type-ahead: letters typed within a second add up; the search starts after the current row (then wraps), a repeated letter cycles.
        const now = Date.now();
        typed = now - typedAt < FOCUS_NAV.typeAheadMs ? typed + e.key.toLowerCase() : e.key.toLowerCase();
        typedAt = now;
        const order = [...stops.slice(at + (typed.length === 1 ? 1 : 0)), ...stops.slice(0, at + (typed.length === 1 ? 1 : 0))];
        to = order.find((el) => stopText(el).startsWith(typed));
        if (!to) return;
      } else return;
      if (!to) return;
      e.preventDefault();
      to.focus();
      to.scrollIntoView?.({ block: 'nearest' });
    };
    root.addEventListener('focusin', onFocusIn);
    root.addEventListener('keydown', onKey);
    return () => { mo.disconnect(); if (raf) cancelAnimationFrame(raf); root.removeEventListener('focusin', onFocusIn); root.removeEventListener('keydown', onKey); };
  }, [ref]);
}
