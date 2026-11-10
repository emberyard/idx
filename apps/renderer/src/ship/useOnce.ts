import { useEffect } from 'react';

/**
 * ticket 1166 (lane E): a plan is read from the host once per time a sheet opens. A development double-mount (React StrictMode) would ask twice and the
 * host keeps only the last plan it issued, so the first token the sheet holds would be refused as "not the one IDX made". One request per key, shared by
 * both mounts; the entry goes a tick after the sheet leaves, so opening it again reads a new plan.
 */
const inflight = new Map<string, Promise<unknown>>();

export function once<T>(key: string, fn: () => Promise<T>): Promise<T> {
  let p = inflight.get(key) as Promise<T> | undefined;
  if (!p) { p = fn(); inflight.set(key, p); }
  return p;
}

export function useReleaseOnce(key: string): void {
  useEffect(() => () => { window.setTimeout(() => inflight.delete(key), 0); }, [key]);
}
