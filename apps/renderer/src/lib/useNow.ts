import { useEffect, useState } from 'react';

/** One interval per duration. A hidden window does not tick (sidebar, header and live rows used to keep firing). */
const buckets = new Map<number, { timer: number; subs: Set<() => void> }>();

function bucketFor(ms: number): { timer: number; subs: Set<() => void> } {
  let bucket = buckets.get(ms);
  if (!bucket) {
    const subs = new Set<() => void>();
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      for (const fn of subs) fn();
    }, ms);
    bucket = { timer, subs };
    buckets.set(ms, bucket);
  }
  return bucket;
}

export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const bucket = bucketFor(intervalMs);
    const tick = (): void => setNow(Date.now());
    bucket.subs.add(tick);
    const onVis = (): void => { if (document.visibilityState === 'visible') tick(); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      bucket.subs.delete(tick);
      document.removeEventListener('visibilitychange', onVis);
      if (bucket.subs.size === 0) {
        window.clearInterval(bucket.timer);
        buckets.delete(intervalMs);
      }
    };
  }, [intervalMs]);
  return now;
}
