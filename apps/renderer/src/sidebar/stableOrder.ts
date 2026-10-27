import { LISTS } from '#config';
import { createContext, type RefObject, useContext, useEffect, useRef, useState } from 'react';

/**
 * ticket 76 stable sidebar order. `merge` is the pure rule: rows that stay keep their current place, rows that left go,
 * and new rows are inserted at their wanted place (or, while the user is interacting, appended at the end so nothing
 * under the pointer moves). A full re-sort to `wanted` only happens through `useStableOrder` once the sidebar is idle.
 */
export function merge(current: readonly string[], wanted: readonly string[], holding: boolean): string[] {
  const want = new Set(wanted);
  const kept = current.filter((id) => want.has(id));
  const have = new Set(kept);
  const added = wanted.filter((id) => !have.has(id));
  if (added.length === 0) return kept;
  if (holding) return [...kept, ...added];
  const out = [...kept];
  for (const id of added) {
    // Insert after the nearest wanted predecessor already placed (gentle: existing rows keep their relative order).
    const at = wanted.indexOf(id);
    let pos = 0;
    for (let i = at - 1; i >= 0; i--) { const j = out.indexOf(wanted[i]!); if (j >= 0) { pos = j + 1; break; } }
    out.splice(pos, 0, id);
  }
  return out;
}

const sameOrder = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** True while the pointer or keyboard focus is in the sidebar, and for `LISTS.resortIdleMs` after it leaves. */
export const SidebarHold = createContext<boolean>(false);
export function useSidebarHold(ref: RefObject<HTMLElement | null>): boolean {
  const [hold, setHold] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const enter = () => { if (timer) clearTimeout(timer); timer = undefined; setHold(true); };
    const leave = () => {
      if (el.matches(':hover') || el.contains(document.activeElement)) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setHold(false), LISTS.resortIdleMs);
    };
    el.addEventListener('pointerenter', enter);
    el.addEventListener('pointerdown', enter);
    el.addEventListener('focusin', enter);
    el.addEventListener('pointerleave', leave);
    el.addEventListener('focusout', leave);
    return () => {
      if (timer) clearTimeout(timer);
      el.removeEventListener('pointerenter', enter);
      el.removeEventListener('pointerdown', enter);
      el.removeEventListener('focusin', enter);
      el.removeEventListener('pointerleave', leave);
      el.removeEventListener('focusout', leave);
    };
  }, [ref]);
  return hold;
}

/**
 * The order to render: starts as `wanted`; afterwards membership changes apply at once (see `merge`) and a re-sort of
 * rows that stayed waits until the sidebar is not held, then `LISTS.resortIdleMs` more. Clicking or focusing a row
 * never changes `wanted` (it sorts by genuine activity), and even when activity does, nothing moves under the pointer.
 */
export function useStableOrder(wanted: readonly string[], resetKey = ''): string[] {
  const holding = useContext(SidebarHold);
  const [order, setOrder] = useState<string[]>(() => [...wanted]);
  // ticket 298: a deliberate move (drag, key, menu) shows at once, hold or not. `resetKey` changes only then.
  const [seenKey, setSeenKey] = useState(resetKey);
  if (seenKey !== resetKey) { setSeenKey(resetKey); setOrder([...wanted]); }
  const merged = seenKey !== resetKey ? [...wanted] : merge(order, wanted, holding);
  const mergedRef = useRef(merged);
  mergedRef.current = merged;
  if (!sameOrder(merged, order)) setOrder(merged);
  const key = wanted.join('\n');
  // ticket 653: the hold already waited `LISTS.resortIdleMs` after the pointer / focus left, so a release applies the new order at once
  // (it used to wait the same delay a second time: 8 s after leaving). A change while nothing holds still waits the delay once.
  const wasHolding = useRef(holding);
  useEffect(() => {
    const released = wasHolding.current && !holding;
    wasHolding.current = holding;
    if (holding || sameOrder(mergedRef.current, wanted)) return;
    if (released) { setOrder([...wanted]); return; }
    const t = setTimeout(() => setOrder([...wanted]), LISTS.resortIdleMs);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is `wanted` by value
  }, [key, holding]);
  return merged;
}
