import { FOCUS_NAV } from '#config';
import { sidebarStop } from '../sidebar/roving';
import { focusQuietly } from '../ui/focus';

/**
 * ticket 1183 (UX-59): F6 / Shift+F6 walk the window's areas, as Claude desktop does: the sidebar, the chat, the message box, the right panel.
 * Each area lands on one place (the sidebar's one Tab stop, the transcript, the message box, the panel). An area that is not on screen is skipped.
 */
export const REGIONS = ['sidebar', 'chat', 'composer', 'panel'] as const;
export type Region = (typeof REGIONS)[number];

const root = (r: Region): HTMLElement | null => {
  switch (r) {
    case 'sidebar': return document.querySelector<HTMLElement>('nav[data-sidebar-edge]');
    case 'chat': return document.querySelector<HTMLElement>('[data-transcript-scroller]');
    case 'composer': return document.querySelector<HTMLElement>('textarea[aria-label="Message"]');
    case 'panel': return document.querySelector<HTMLElement>('aside[aria-label="Panel"]');
  }
};

/** Which area holds this element (the message box is inside the chat column, so it is tested first). */
export function regionOf(el: Element | null): Region | null {
  if (!el) return null;
  for (const r of ['composer', 'sidebar', 'panel', 'chat'] as const) {
    const box = root(r);
    if (box && (box === el || box.contains(el))) return r;
  }
  // The rest of the chat column (header, find bar, the queue above the message box) counts as the chat.
  return el.closest('main, [data-chat-root]') ? 'chat' : null;
}

/** Put focus in an area. Returns false when the area is not on screen. */
export function focusRegion(r: Region): boolean {
  const el = root(r);
  if (!el || el.closest('[hidden], [inert]')) return false;
  let target: HTMLElement | null = el;
  if (r === 'sidebar') target = sidebarStop(el);
  else if (r === 'panel') target = el.querySelector<HTMLElement>('[role="tab"][aria-selected="true"], button:not([disabled]), [tabindex="0"]') ?? el;
  if (!target) return false;
  if (target.tabIndex < 0 && !target.matches('button, a, input, textarea, select')) target.setAttribute('tabindex', '-1');
  target.focus({ preventScroll: r === 'chat' });
  return document.activeElement === target;
}

/** The next (+1) or previous (-1) area from where focus is; wraps. With focus nowhere (the page body) it starts from the sidebar / the message box. */
export function stepRegion(dir: 1 | -1): Region | null {
  const here = regionOf(document.activeElement);
  const start = here ? REGIONS.indexOf(here) : dir === 1 ? -1 : 0;
  for (let i = 1; i <= REGIONS.length; i++) {
    const r = REGIONS[(start + dir * i + REGIONS.length * 2) % REGIONS.length]!;
    if (focusRegion(r)) return r;
  }
  return null;
}

/** The latest chase wins. An older one must not focus something after the person has asked for a different place. */
let focusSoonGen = 0;

/**
 * Wait until `find` returns an element, then focus it. Stops when a newer chase starts, or when focus has moved
 * off the element that held it at the start (a click or a key in between). Focus falling to the page (`body`) still
 * counts as "nowhere", so a control that unmounts does not cancel the chase.
 */
function chaseFocus(find: () => HTMLElement | null, frames: number, focus: (el: HTMLElement) => void): void {
  const gen = ++focusSoonGen;
  const start = document.activeElement;
  let tries = 0;
  const go = (): void => {
    if (gen !== focusSoonGen) return;
    const active = document.activeElement;
    if (active !== start && active !== document.body && active !== document.documentElement) return;
    const target = find();
    if (target) { focus(target); return; }
    if (++tries < frames) requestAnimationFrame(go);
  };
  requestAnimationFrame(go);
}

/**
 * ticket 1183 (UX-61): going to a view with its key (Inbox, Projects, Activity) puts focus in that view, not on the sidebar row it left behind
 * (the first card was about 15 Tabs away). Waits for the view to draw, then focuses its first control; a view with none keeps focus where it was.
 */
export function focusMainSoon(): void {
  chaseFocus(
    () => {
      const main = document.querySelector<HTMLElement>('main');
      // One selector at a time: a comma list picks the first in the page, which was the header's "Allow all safe" (Enter then started it).
      // ticket 2002: never a button that makes something (Return made a new folder on Projects): there the search field takes the keyboard.
      return main?.querySelector<HTMLElement>('[data-testid="home-needs-row"] [data-row-open]')
        ?? main?.querySelector<HTMLElement>('input[data-browser-search]')
        ?? main?.querySelector<HTMLElement>('button:not([disabled]):not([data-testid="allow-all-safe"]):not([data-makes]), a[href], input:not([disabled]), [tabindex="0"]')
        ?? null;
    },
    FOCUS_NAV.viewFocusFrames,
    focusQuietly,
  );
}

/**
 * ticket 1183 (UX-11, UX-62): opening a chat that waits on a request (from the Needs you group or the next-waiting key) puts focus on its card, so
 * 1 / 2 / 3 answer it at once. Focus stayed on the sidebar row and the keys did nothing until a click in the transcript. Gives up quietly after
 * about a second (a question or an error has no card; focus then stays where it was).
 */
export function focusWaitingCardSoon(): void {
  chaseFocus(
    // ticket 1953: a card that lost the slot above the box is hidden and cannot take focus.
    () => Array.from(document.querySelectorAll<HTMLElement>('main [data-permission-card]')).find((c) => !c.closest('[hidden], [inert]')) ?? null,
    FOCUS_NAV.cardFocusFrames,
    (card) => { if (!card.hasAttribute('tabindex')) card.setAttribute('tabindex', '-1'); card.focus({ preventScroll: true }); },
  );
}
