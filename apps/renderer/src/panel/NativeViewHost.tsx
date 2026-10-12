import { useLayoutEffect, useRef } from 'react';
import type { Bounds } from '../host/preload';
import { useOverlayStore } from '../ui';

export const rectToBounds = (r: DOMRect): Bounds => ({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) });

/**
 * A placeholder box whose screen rect the native WebContentsView tracks. Native views draw above all HTML, so the
 * page is placed only while this box is mounted, has a size, is rendered (not display:none) and the window is visible;
 * otherwise it is hidden (v0.1.6: a page left over Home after "New chat"). Under any DOM overlay (⌘K, menus, dialogs)
 * it hides too. `place(null)` hides.
 */
export function NativeViewHost({ place }: { place: (bounds: Bounds | null) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const overlays = useOverlayStore((s) => s.count);
  // The first `place` is kept for this host's life: callers key the host by what it places, so a cleanup always
  // hides the placement this host made, never a newer one.
  const placeRef = useRef(place);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Under an overlay the view stays hidden (the previous run's cleanup already hid it).
    if (overlays > 0) return;
    let shown = false;
    const sync = () => {
      const r = el.getBoundingClientRect();
      const visible = el.isConnected && document.visibilityState !== 'hidden'
        && (typeof el.checkVisibility !== 'function' || el.checkVisibility())
        && r.width >= 1 && r.height >= 1;
      if (visible) {
        placeRef.current(rectToBounds(r));
        shown = true;
        useOverlayStore.getState().setNativeLeft(r.left);
      } else if (shown) {
        placeRef.current(null);
        shown = false;
        useOverlayStore.getState().setNativeLeft(null);
      }
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    window.addEventListener('resize', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', sync);
      document.removeEventListener('visibilitychange', sync);
      placeRef.current(null);
      useOverlayStore.getState().setNativeLeft(null);
    };
  }, [overlays]);
  return <div ref={ref} data-testid="native-view-host" className="min-h-0 flex-1 bg-well" />;
}
