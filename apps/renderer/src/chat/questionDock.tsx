import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';

/*
 * ticket 1949, 2032: a request, a question, a plan or a form is drawn on top of the message box, as one surface with it. The message box registers
 * an empty slot per chat; the transcript, which mounts the cards, draws them into it through a portal. No slot (a chat with no message box) means
 * the card draws where it was mounted.
 */
const requests = new Map<string, HTMLElement>();
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

function register(sessionId: string, el: HTMLElement | null): void {
  if (el) { if (requests.get(sessionId) === el) return; requests.set(sessionId, el); } else if (!requests.delete(sessionId)) return;
  emit();
}

const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
export const useRequestDock = (sessionId: string): HTMLElement | null => useSyncExternalStore(subscribe, () => requests.get(sessionId) ?? null, () => null);

/** True on a card that stands on its chat's own message box: the words typed there can go with the answer. */
export const OnBox = createContext(false);
export const useOnBox = (): boolean => useContext(OnBox);

/** Where the message box's chat draws its requests. It scrolls when a card is taller than its share of the window. */
export function RequestDockSlot({ sessionId }: { sessionId: string }) {
  const ref = useCallback((el: HTMLDivElement | null) => register(sessionId, el), [sessionId]);
  return <div ref={ref} data-request-dock className="flex max-h-[55dvh] min-h-0 flex-col overflow-y-auto overscroll-contain empty:hidden [&>[data-slot-item]]:flex [&>[data-slot-item]]:min-h-0 [&>[data-slot-item]]:flex-col" />;
}
