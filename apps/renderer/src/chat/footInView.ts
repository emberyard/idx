import { useSyncExternalStore } from 'react';

/**
 * ticket 632 (H2): is a chat's Background work list on screen right now? The header's running chip shows only while the list is scrolled
 * out of view, so the same count is never on screen twice. A tiny external store (no state in the app store): the list reports itself
 * through an IntersectionObserver, the chip reads it.
 */
const visible = new Map<string, boolean>();
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function setFootInView(sessionId: string, inView: boolean | null): void {
  const prev = visible.get(sessionId);
  if (inView === null) { if (prev === undefined) return; visible.delete(sessionId); }
  else { if (prev === inView) return; visible.set(sessionId, inView); }
  emit();
}

export function footInView(sessionId: string): boolean { return visible.get(sessionId) === true; }

export function useFootInView(sessionId: string): boolean {
  return useSyncExternalStore(subscribe, () => footInView(sessionId), () => false);
}
