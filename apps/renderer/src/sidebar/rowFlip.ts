import { type RefObject, useLayoutEffect, useRef } from 'react';
import { liveReorder } from '../lib/liveReorder';

/**
 * ticket 653: when a chat list re-sorts (a reply landed, then the pointer left the sidebar), each row slides from where it was to where it is
 * now (FLIP: measure, invert with a transform, play to none) instead of jumping, so the eye can follow the chat that moved. Transform only,
 * the motion tokens' `slow` duration and `out` curve; nothing under prefers-reduced-motion (rows jump), and nothing right after a drag (the
 * drag's own glide places the row). Rows are the `[data-chat-row]` elements inside `ref`; `orderKey` is the order shown.
 */
export function useRowFlip(ref: RefObject<HTMLElement | null>, orderKey: string, attr: 'chatRow' | 'quickChat' = 'chatRow'): void {
  const tops = useRef<Map<string, number>>(new Map());
  const lastKey = useRef(orderKey);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rows = [...el.querySelectorAll<HTMLElement>(attr === 'chatRow' ? '[data-chat-row]' : '[data-quick-chat]')];
    const idOf = (r: HTMLElement) => r.dataset[attr]!;
    const now = new Map(rows.map((r) => [idOf(r), r.offsetTop]));
    const moved = lastKey.current !== orderKey;
    const before = tops.current;
    lastKey.current = orderKey;
    tops.current = now;
    if (!moved || before.size === 0 || liveReorder.active() || liveReorder.moved()) return;
    if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const css = getComputedStyle(document.documentElement);
    const duration = Number.parseFloat(css.getPropertyValue('--idx-motion-slow')) || 0;
    const easing = css.getPropertyValue('--ease-out').trim() || 'ease-out';
    if (duration <= 0) return;
    for (const r of rows) {
      const was = before.get(idOf(r));
      const dy = was === undefined ? 0 : was - now.get(idOf(r))!;
      if (Math.abs(dy) < 1 || typeof r.animate !== 'function') continue;
      r.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration, easing });
    }
  }, [ref, orderKey, attr]);
}
