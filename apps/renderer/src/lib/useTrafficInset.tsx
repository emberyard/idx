import { useEffect, useState } from 'react';
import { trafficGeometry } from '@idx/protocol/config-desktop';
import { preload } from '../host/preload';

/**
 * Whether the header must leave room for the native window buttons. Main knows (a Mac window that is not in native full screen: zoomed and tiled
 * windows keep the buttons); the page asks once and follows the change events. Until main answers, an app window assumes they are there; a page with
 * no app around it (the browser version) has none.
 */
export function useTrafficInset(): boolean {
  const [shown, setShown] = useState(() => typeof window !== 'undefined' && (window as { idx?: unknown }).idx !== undefined);
  useEffect(() => {
    let live = true;
    let api: ReturnType<typeof preload>['windowButtons'] | undefined;
    try { api = preload().windowButtons; } catch { return undefined; }
    if (!api) return undefined;
    void api.current().then((v) => { if (live) setShown(v); }, () => {});
    const off = api.onChange((v) => { if (live) setShown(v); });
    return () => { live = false; off(); };
  }, []);
  return shown;
}

const readZoom = (): number => {
  if (typeof document === 'undefined') return 1;
  const v = Number.parseFloat(document.documentElement.style.getPropertyValue('--idx-zoom'));
  return Number.isFinite(v) && v > 0 ? v : 1;
};

/** The page's Display size zoom (the `--idx-zoom` value the display hook sets); follows its change events. */
export function usePageZoom(): number {
  const [zoom, setZoom] = useState(readZoom);
  useEffect(() => {
    const on = (): void => setZoom(readZoom());
    on();
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return zoom;
}

/**
 * Ticket 1576: the gap that clears the window buttons. The buttons are native and keep their size when the page zooms, so the gap is
 * computed from their box and the zoom (`trafficGeometry`), never a fixed CSS width. Nothing where there are none.
 */
export function TrafficInset() {
  const shown = useTrafficInset();
  const zoom = usePageZoom();
  return shown ? <div aria-hidden data-traffic-inset style={{ width: trafficGeometry(zoom).insetCss }} className="shrink-0" /> : null;
}
