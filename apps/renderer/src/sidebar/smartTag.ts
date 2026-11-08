import { useSyncExternalStore } from 'react';

/** One topic filter for the sidebar. Click the same tag again to clear it. */
let current: string | null = null;
const subs = new Set<() => void>();

export function smartTag(): string | null { return current; }

export function setSmartTag(next: string | null): void {
  current = current === next ? null : next;
  for (const fn of subs) fn();
}

export function useSmartTag(): string | null {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, smartTag, smartTag);
}
