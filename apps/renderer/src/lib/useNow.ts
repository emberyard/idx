import { useEffect, useState } from 'react';

/** One interval per duration. Nothing ticks while the window is hidden. */
const subs = new Map<number, Set<() => void>>();
const timers = new Map<number, number>();

function start(ms: number): void {
  if (timers.has(ms) || document.visibilityState !== 'visible') return;
  timers.set(ms, window.setInterval(() => {
    const set = subs.get(ms);
    if (set) for (const fn of set) fn();
  }, ms));
}

function stopAll(): void {
  for (const id of timers.values()) window.clearInterval(id);
  timers.clear();
}

function onVis(): void {
  if (document.visibilityState === 'visible') {
    for (const [ms, set] of subs) {
      for (const fn of set) fn();
      start(ms);
    }
  } else stopAll();
}

if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVis);

export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!(intervalMs > 0)) return;
    const tick = (): void => setNow(Date.now());
    let set = subs.get(intervalMs);
    if (!set) { set = new Set(); subs.set(intervalMs, set); }
    set.add(tick);
    start(intervalMs);
    return () => {
      set!.delete(tick);
      if (set!.size === 0) {
        subs.delete(intervalMs);
        const id = timers.get(intervalMs);
        if (id !== undefined) { window.clearInterval(id); timers.delete(intervalMs); }
      }
    };
  }, [intervalMs]);
  return now;
}
