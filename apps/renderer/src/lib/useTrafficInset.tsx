import { useEffect, useState } from 'react';

/** True when the native window fills the whole screen (macOS full screen): the window buttons are gone then. */
function fillsScreen(): boolean {
  const s = window.screen;
  return s.width > 0 && s.height > 0 && window.innerWidth >= s.width && window.innerHeight >= s.height;
}

const onMac = (): boolean => /Mac/i.test(navigator.platform || navigator.userAgent);

/** Whether the header must leave room for the macOS window buttons: on a Mac, outside full screen. Read again whenever the window resizes. */
export function useTrafficInset(): boolean {
  const [needed, setNeeded] = useState(() => onMac() && !fillsScreen());
  useEffect(() => {
    const on = (): void => setNeeded(onMac() && !fillsScreen());
    on();
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return needed;
}

/** The gap that clears the window buttons (80 px), or nothing where there are none. */
export function TrafficInset() {
  return useTrafficInset() ? <div aria-hidden data-traffic-inset className="w-traffic-inset shrink-0" /> : null;
}
