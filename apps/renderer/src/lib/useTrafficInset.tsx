import { useEffect, useState } from 'react';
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

/** The gap that clears the window buttons (80 px), or nothing where there are none. */
export function TrafficInset() {
  return useTrafficInset() ? <div aria-hidden data-traffic-inset className="w-traffic-inset shrink-0" /> : null;
}
