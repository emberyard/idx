import { type RefObject, useEffect } from 'react';
import { create } from 'zustand';

/** Where an open overlay is: its element (measured each frame), or null = it covers the whole window (a dialog's backdrop). */
export type OverlayArea = (() => Element | null) | null;

/**
 * Counts open DOM overlays (keys and focus rules read `count`). Each one also says where it is (`areas`), so a native
 * WebContentsView is frozen only when an overlay really covers it (ticket 556). `nativeLeft`: the left edge (CSS px) of a
 * native browser page on screen now, so toasts sit clear of it (nothing HTML can draw over a native view).
 */
export const useOverlayStore = create<{
  count: number;
  areas: ReadonlyMap<number, OverlayArea>;
  nativeLeft: number | null;
  push(area?: OverlayArea): number;
  pop(id?: number): void;
  setNativeLeft(x: number | null): void;
}>((set, get) => ({
  count: 0,
  areas: new Map(),
  nativeLeft: null,
  push: (area = null) => {
    const id = nextId++;
    set((s) => { const areas = new Map(s.areas); areas.set(id, area); return { areas, count: areas.size }; });
    return id;
  },
  pop: (id) => set((s) => {
    const areas = new Map(s.areas);
    // No id (older callers, tests): the newest registration goes.
    const key = id ?? [...areas.keys()].at(-1);
    if (key === undefined || !areas.delete(key)) return s;
    return { areas, count: areas.size };
  }),
  setNativeLeft: (x) => { if (get().nativeLeft !== x) set({ nativeLeft: x }); },
}));
let nextId = 1;

/** Registers an open overlay. `el` = the overlay's own box (a menu, a popover); without it the overlay covers the window. */
export function useOverlayRegistration(active: boolean, el?: RefObject<Element | null>) {
  useEffect(() => {
    if (!active) return;
    const id = useOverlayStore.getState().push(el ? () => el.current : null);
    return () => useOverlayStore.getState().pop(id);
  }, [active, el]);
}

export interface Box { left: number; top: number; right: number; bottom: number }

/** A shadow or a 1 px rounding next to the page is not "over" it; anything further in is. */
export const OVERLAP_SLACK_PX = 2;

export const overlaps = (a: Box, b: Box, slack = OVERLAP_SLACK_PX): boolean =>
  a.left < b.right - slack && a.right > b.left + slack && a.top < b.bottom - slack && a.bottom > b.top + slack;

/** An element that is on screen now (not closing, not hidden, has a size), as a box; else null. */
function boxOf(el: Element): Box | null {
  if (!el.isConnected || (el as HTMLElement).dataset?.closing !== undefined) return null;
  if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ visibilityProperty: true, opacityProperty: false })) return null;
  const r = el.getBoundingClientRect();
  return r.width >= 1 && r.height >= 1 ? r : null;
}

/**
 * ticket 556: does anything HTML that floats above the app cover `host` now? Registered overlays (an area-less one covers
 * everything), anything portalled to <body> (menus, tooltips, popovers, the palette, future ones) and toast cards.
 * Elements inside `host`'s own tree (the app root) are not overlays.
 */
export function overlayCovers(host: Element, areas: Iterable<OverlayArea> = useOverlayStore.getState().areas.values()): boolean {
  const target = boxOf(host);
  if (!target) return false;
  for (const a of areas) {
    if (a === null) return true;
    const el = a();
    const b = el ? boxOf(el) : null;
    if (b && overlaps(b, target)) return true;
  }
  const doc = host.ownerDocument;
  for (const el of [...doc.body.children, ...doc.querySelectorAll('[data-toast-region] > *')]) {
    if (el.contains(host) || el.tagName === 'SCRIPT' || el.tagName === 'STYLE') continue;
    const b = boxOf(el);
    if (b && overlaps(b, target)) return true;
  }
  return false;
}
