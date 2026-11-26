import { FOCUS_NAV } from '#config';
import { type RefObject, useEffect } from 'react';

/**
 * ticket 1183 (R3-06): the sidebar has two Tab stops and no more.
 * - Navigation (New chat, Search, Projects) is one stop. Up / Down / Home / End move between those rows.
 * - Chat rows are the other stop. The same keys move between chat rows only (type-ahead too).
 * Group headers, project lines and per-row actions are not in that order. The foot icons (Inbox, Activity, Memory, Settings, phone) are each an ordinary Tab stop
 * (`data-sidebar-footer`); they are plain buttons, not a roving group.
 * Right arrow from a chat row focuses its actions; another Right arrow focuses the group header.
 * Shift+F10 (handled on the row) opens the context menu. Tab leaves the sidebar.
 */
const BUTTON = 'button:not([disabled]), a[href], [role="button"]:not([aria-disabled="true"])';

export type RovingGroup = 'nav' | 'chat';

const visible = (el: HTMLElement): boolean => !el.closest('[hidden], [aria-hidden="true"], [inert]');

export function rovingStops(root: HTMLElement, group: RovingGroup): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(`[data-roving="${group}"]`)].filter(visible);
}

function currentOf(stops: HTMLElement[], last: HTMLElement | null): HTMLElement | null {
  if (last && stops.includes(last)) return last;
  return stops.find((el) => el.getAttribute('aria-current') === 'true' || el.closest('[data-selected]') !== null) ?? stops[0] ?? null;
}

function applyTabStops(root: HTMLElement, last: { nav: HTMLElement | null; chat: HTMLElement | null }): { nav: HTMLElement | null; chat: HTMLElement | null } {
  const nav = rovingStops(root, 'nav');
  const chat = rovingStops(root, 'chat');
  const cur = { nav: currentOf(nav, last.nav), chat: currentOf(chat, last.chat) };
  const keep = new Set([cur.nav, cur.chat].filter((el): el is HTMLElement => el !== null));
  for (const el of [...nav, ...chat]) {
    const want = keep.has(el) ? '0' : '-1';
    if (el.getAttribute('tabindex') !== want) el.setAttribute('tabindex', want);
  }
  for (const el of root.querySelectorAll<HTMLElement>(BUTTON)) {
    if (el.getAttribute('data-roving') === 'nav' || el.getAttribute('data-roving') === 'chat' || el.closest('[data-sidebar-footer]')) continue;
    if (el.getAttribute('tabindex') !== '-1') el.setAttribute('tabindex', '-1');
  }
  return cur;
}

const stopText = (el: HTMLElement): string => (el.querySelector('[data-row-title]')?.textContent ?? el.getAttribute('aria-label') ?? el.textContent ?? '').trim().toLowerCase();

const isTyping = (t: EventTarget | null): boolean => t instanceof HTMLElement && (t.isContentEditable || t.matches('input, textarea, select'));

const groupOf = (el: HTMLElement): RovingGroup | null => {
  const g = el.getAttribute('data-roving');
  return g === 'nav' || g === 'chat' ? g : null;
};

/** Where F6 lands: the open chat's row, else the chat stop, else the nav stop, else the first button (a sidebar with no rows). */
export function sidebarStop(root: HTMLElement | null): HTMLElement | null {
  if (!root) return null;
  const chat = rovingStops(root, 'chat');
  const selected = chat.find((el) => el.closest('[data-selected]') !== null);
  if (selected) return selected;
  const tabbed = chat.find((el) => el.getAttribute('tabindex') === '0');
  if (tabbed) return tabbed;
  if (chat[0]) return chat[0];
  const nav = rovingStops(root, 'nav');
  return nav.find((el) => el.getAttribute('tabindex') === '0') ?? nav[0] ?? root.querySelector<HTMLElement>(BUTTON);
}

function focusEl(el: HTMLElement): void {
  el.focus();
  el.scrollIntoView?.({ block: 'nearest' });
}

export function useRovingSidebar(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let last = { nav: null as HTMLElement | null, chat: null as HTMLElement | null };
    let raf = 0;
    let typed = ''; let typedAt = 0;
    const sync = () => { raf = 0; last = applyTabStops(root, last); };
    const queue = () => { if (!raf) raf = requestAnimationFrame(sync); };
    sync();
    const mo = new MutationObserver(queue);
    mo.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-selected', 'aria-current', 'hidden'] });
    const onFocusIn = (e: FocusEvent) => {
      const t = e.target;
      if (!(t instanceof HTMLElement)) return;
      const g = groupOf(t);
      if (!g) return;
      last = { ...last, [g]: t };
      applyTabStops(root, last);
    };
    const onKey = (e: KeyboardEvent) => {
      const t = e.target;
      if (!(t instanceof HTMLElement) || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTyping(t) || t.closest('[role="menu"], [role="listbox"], [role="dialog"]')) return;
      const fromAction = t.closest('[data-row-trailing]');
      if (fromAction && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        const row = t.closest('[data-chat-row], [data-needs-row]');
        if (e.key === 'ArrowLeft') {
          const back = row?.querySelector<HTMLElement>('[data-roving="chat"]');
          if (back) { e.preventDefault(); focusEl(back); }
        } else {
          const head = row?.closest('section, [data-sidebar-section], li')?.parentElement?.closest('section, [data-sidebar-section]')?.querySelector<HTMLElement>('[data-fold-head] button, [data-section-head] button')
            ?? root.querySelector<HTMLElement>('[data-section-head] button, [data-fold-head] button');
          if (head) { e.preventDefault(); focusEl(head); }
        }
        return;
      }
      const g = groupOf(t);
      if (!g) return;
      const stops = rovingStops(root, g);
      const at = stops.indexOf(t);
      if (at < 0) return;
      if (e.key === 'ArrowRight' && g === 'chat') {
        const row = t.closest('[data-chat-row], [data-needs-row]');
        const action = row?.querySelector<HTMLElement>('[data-row-trailing] button, [data-row-trailing] [role="button"]');
        const head = t.closest('[data-sidebar-section], section')?.querySelector<HTMLElement>('[data-fold-head] button, [data-section-head] button');
        const to = action ?? head;
        if (to) { e.preventDefault(); focusEl(to); }
        return;
      }
      let to: HTMLElement | undefined;
      if (e.key === 'ArrowDown') to = stops[Math.min(stops.length - 1, at + 1)];
      else if (e.key === 'ArrowUp') to = stops[Math.max(0, at - 1)];
      else if (e.key === 'Home') to = stops[0];
      else if (e.key === 'End') to = stops[stops.length - 1];
      else if (g === 'chat' && e.key.length === 1 && e.key !== ' ' && !e.shiftKey) {
        const now = Date.now();
        typed = now - typedAt < FOCUS_NAV.typeAheadMs ? typed + e.key.toLowerCase() : e.key.toLowerCase();
        typedAt = now;
        const order = [...stops.slice(at + (typed.length === 1 ? 1 : 0)), ...stops.slice(0, at + (typed.length === 1 ? 1 : 0))];
        to = order.find((el) => stopText(el).startsWith(typed));
        if (!to) return;
      } else return;
      if (!to || to === t) return;
      e.preventDefault();
      focusEl(to);
    };
    root.addEventListener('focusin', onFocusIn);
    root.addEventListener('keydown', onKey);
    return () => { mo.disconnect(); if (raf) cancelAnimationFrame(raf); root.removeEventListener('focusin', onFocusIn); root.removeEventListener('keydown', onKey); };
  }, [ref]);
}
