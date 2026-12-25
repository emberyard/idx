import { useCallback, useSyncExternalStore } from 'react';

/*
 * ticket 1813: the question card sits docked on top of the message box. The message box registers an empty slot per chat
 * (the element directly above its surface); the card, which the transcript mounts, draws itself into that slot through a portal.
 * No slot (a chat with no message box, a test) means the card draws where it was mounted.
 */
const slots = new Map<string, HTMLElement>();
// ticket 1949: approvals, plans and forms are drawn above the box the same way, into the chat's one slot (chat/slot).
const requests = new Map<string, HTMLElement>();
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

function register(map: Map<string, HTMLElement>, sessionId: string, el: HTMLElement | null): void {
  if (el) { if (map.get(sessionId) === el) return; map.set(sessionId, el); } else if (!map.delete(sessionId)) return;
  emit();
}
export const registerQuestionDock = (sessionId: string, el: HTMLElement | null): void => register(slots, sessionId, el);

const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
function useDock(map: Map<string, HTMLElement>, sessionId: string): HTMLElement | null {
  return useSyncExternalStore(subscribe, () => map.get(sessionId) ?? null, () => null);
}
export const useQuestionDock = (sessionId: string): HTMLElement | null => useDock(slots, sessionId);
export const useRequestDock = (sessionId: string): HTMLElement | null => useDock(requests, sessionId);

/** The empty slot above a message box (its surface sits right after it). Hidden while nothing is drawn into it. */
export function QuestionDockSlot({ sessionId }: { sessionId: string }) {
  const ref = useCallback((el: HTMLDivElement | null) => registerQuestionDock(sessionId, el), [sessionId]);
  return <div ref={ref} data-question-dock className="empty:hidden" />;
}

/** ticket 1949: where the message box's chat draws its requests. It scrolls when a card is taller than its share of the window. */
export function RequestDockSlot({ sessionId }: { sessionId: string }) {
  const ref = useCallback((el: HTMLDivElement | null) => register(requests, sessionId, el), [sessionId]);
  return <div ref={ref} data-request-dock className="flex max-h-[55dvh] has-[[data-tall]]:max-h-[85dvh] min-h-0 flex-col overflow-y-auto overscroll-contain empty:hidden [&>[data-slot-item]]:flex [&>[data-slot-item]]:min-h-0 [&>[data-slot-item]]:flex-col [&>[data-slot-item]]:pb-2" />;
}
