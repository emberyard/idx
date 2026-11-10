import { create } from 'zustand';

/**
 * ticket 1163: what the person just did to a row of Needs you, by chat id. The row keeps its height and says "Allowed" or "Denied" after the
 * host has taken the answer, then leaves (`HOME_PAGE.answeredLingerMs`). Written from a capture-phase click on the row's answer buttons
 * (testids `approval-allow`, `approval-deny`, ...), so it works for any card inside the row and needs nothing from it.
 */
export type Answered = 'allow' | 'deny';
interface State { by: Record<string, { decision: Answered; at: number }>; note(sessionId: string, decision: Answered): void; clear(sessionId: string): void }
export const useAnswered = create<State>((set) => ({
  by: {},
  note: (sessionId, decision) => set((s) => ({ by: { ...s.by, [sessionId]: { decision, at: Date.now() } } })),
  clear: (sessionId) => set((s) => { const { [sessionId]: _gone, ...rest } = s.by; return { by: rest }; }),
}));

/** The decision a click on this element means, if it is one of the card's answer buttons. */
export function decisionOfTarget(target: EventTarget | null): Answered | null {
  const el = target instanceof Element ? target.closest<HTMLElement>('[data-testid]') : null;
  const id = el?.getAttribute('data-testid');
  if (target instanceof Element && target.closest('[data-hold-allow]')) return 'allow';
  if (id === 'approval-deny' || id === 'inbox-deny') return 'deny';
  if (id === 'approval-allow' || id === 'approval-send-now' || id === 'approval-hold' || id === 'inbox-allow' || id === 'inbox-option') return 'allow';
  return null;
}
