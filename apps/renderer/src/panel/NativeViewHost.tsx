import { useLayoutEffect, useRef } from 'react';
import { type Bounds, preload } from '../host/preload';
import { useOverlayStore } from '../ui';

export const rectToBounds = (r: DOMRect): Bounds => ({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) });

/** A placeholder box whose screen rect the native WebContentsView tracks. */
export function NativeViewHost({ projectId }: { projectId: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const overlays = useOverlayStore((s) => s.count);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const api = preload().browser;
    // Under an overlay the view stays hidden (the previous run's cleanup already hid it).
    if (overlays > 0) return;
    const bounds = () => rectToBounds(el.getBoundingClientRect());
    api.show(projectId, bounds());
    const sync = () => api.setBounds(projectId, bounds());
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    window.addEventListener('resize', sync);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', sync);
      api.hide(projectId);
    };
  }, [projectId, overlays]);
  return <div ref={ref} data-testid="native-view-host" className="min-h-0 flex-1 bg-card" />;
}
