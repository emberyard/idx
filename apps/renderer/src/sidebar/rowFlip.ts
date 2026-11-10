import { type RefObject, useLayoutEffect, useRef } from 'react';
import { slide } from '../lib/flip';
import { liveReorder } from '../lib/liveReorder';

/**
 * ticket 653: when a chat list re-sorts (a reply landed, then the pointer left the sidebar), each row slides from where it was to where it is
 * now (FLIP: measure, invert with a transform, play to none) instead of jumping, so the eye can follow the chat that moved. Transform only,
 * the motion tokens' `base` duration and `standard` curve (the shared FLIP in lib/flip.ts); nothing under prefers-reduced-motion (rows jump), and nothing right after a drag (the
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
    for (const r of rows) {
      const was = before.get(idOf(r));
      const dy = was === undefined ? 0 : was - now.get(idOf(r))!;
      if (Math.abs(dy) < 1) continue;
      slide(r, { y: dy }, { ms: 'base', curve: 'standard' }); // list re-sort: base 180, standard (ticket 1181)
    }
  }, [ref, orderKey, attr]);
}
