import { useEffect, useState } from 'react';

/** From this width (CSS px) the phone web app is a tablet: the chat list sits beside the open chat. */
export const TABLET_SPLIT_PX = 768;

export function tabletSplits(viewportPx: number): boolean {
  return viewportPx >= TABLET_SPLIT_PX;
}

export function useViewportWidth(): number {
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const on = () => setWidth(window.innerWidth);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return width;
}
