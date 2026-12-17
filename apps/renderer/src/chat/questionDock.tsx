import { useCallback, useSyncExternalStore } from 'react';

/*
 * ticket 1813: the question card sits docked on top of the message box. The message box registers an empty slot per chat
 * (the element directly above its surface); the card, which the transcript mounts, draws itself into that slot through a portal.
 * No slot (a chat with no message box, a test) means the card draws where it was mounted.
 */
const slots = new Map<string, HTMLElement>();
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

export function registerQuestionDock(sessionId: string, el: HTMLElement | null): void {
  if (el) { if (slots.get(sessionId) === el) return; slots.set(sessionId, el); } else if (!slots.delete(sessionId)) return;
  emit();
}

export function useQuestionDock(sessionId: string): HTMLElement | null {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    () => slots.get(sessionId) ?? null,
    () => null,
  );
}

/** The empty slot above a message box (its surface sits right after it). Hidden while nothing is drawn into it. */
export function QuestionDockSlot({ sessionId }: { sessionId: string }) {
  const ref = useCallback((el: HTMLDivElement | null) => registerQuestionDock(sessionId, el), [sessionId]);
  return <div ref={ref} data-question-dock className="empty:hidden" />;
}
