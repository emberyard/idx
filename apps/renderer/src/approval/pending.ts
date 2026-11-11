import { create } from 'zustand';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';

/**
 * ticket 1163: answers that have been pressed but not finished, keyed by permission id. The Low-risk Undo timer lives HERE, in a
 * module, so it is never sent twice. Undo before the timer ends cancels it, so nothing was ever sent. Once the answer has gone,
 * nothing can be taken back.
 * ticket 1183 (R3-04): a countdown lives only while a card showing that request is on screen (`holdCountdown`) and the app is in front:
 * the last card going away (leaving the chat or the Inbox), the window losing focus, or the request changing cancels it and sends
 * nothing. Nothing is ever sent for a person who is not looking at what they pressed.
 */
export type PendingState = 'undo' | 'sent' | 'failed';
export type PendingDecision = 'allow' | 'deny' | 'always';

export interface PendingEntry {
  id: string;
  sessionId: string;
  decision: PendingDecision;
  state: PendingState;
  /** When the Undo window ends (state `undo`). */
  until: number;
  /** True when the send came through the Undo window (so a late Undo can say it is too late). */
  viaUndo: boolean;
  error: string | null;
}

/** How a pending answer is carried out. `run` sends it; `stillPending` says whether the request is still waiting afterwards. */
export interface Sender { run: () => Promise<void>; stillPending: () => boolean; check: boolean }

export const usePending = create<{ entries: Readonly<Record<string, PendingEntry>> }>(() => ({ entries: {} }));

const timers = new Map<string, ReturnType<typeof setTimeout>>();
const senders = new Map<string, Sender>();

const put = (e: PendingEntry): void => usePending.setState((s) => ({ entries: { ...s.entries, [e.id]: e } }));
const patch = (id: string, f: Partial<PendingEntry>): void => usePending.setState((s) => (s.entries[id] ? { entries: { ...s.entries, [id]: { ...s.entries[id]!, ...f } } } : s));
const drop = (id: string): void => usePending.setState((s) => { const { [id]: _gone, ...rest } = s.entries; return { entries: rest }; });
const clearTimer = (id: string): void => { const t = timers.get(id); if (t !== undefined) clearTimeout(t); timers.delete(id); };

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Send now. Exactly once: the sender is taken out before it runs. */
function dispatch(id: string, sessionId: string, decision: PendingDecision, sender: Sender, viaUndo: boolean): void {
  clearTimer(id);
  senders.delete(id);
  put({ id, sessionId, decision, state: 'sent', until: 0, viaUndo, error: null });
  const done = (): void => { timers.set(id, setTimeout(() => { timers.delete(id); if (usePending.getState().entries[id]?.state === 'sent') drop(id); }, APPROVAL_FLOW.sentLineMs)); };
  void sender.run().then(() => {
    if (!sender.check) { done(); return; }
    // The request normally leaves the list on its own once the host has it. If it is still there after a moment, say so.
    timers.set(id, setTimeout(() => {
      timers.delete(id);
      if (usePending.getState().entries[id]?.state !== 'sent') return;
      if (sender.stillPending()) patch(id, { state: 'failed', error: APPROVAL_FLOW.copy.failed });
      else drop(id);
    }, APPROVAL_FLOW.confirmMs));
  }, (e: unknown) => patch(id, { state: 'failed', error: message(e) }));
}

/** Send an answer at once (Deny, a confirmed Medium Allow, a held High Allow, Always). False when this id is already being answered. */
export function sendAnswer(id: string, sessionId: string, decision: PendingDecision, sender: Sender): boolean {
  const cur = usePending.getState().entries[id];
  if (cur && cur.state !== 'failed') return false;
  dispatch(id, sessionId, decision, sender, false);
  return true;
}

/** Low risk Allow: hold the send for `ms`. Undo inside that time sends nothing. False when this id is already being answered. */
export function startUndo(id: string, sessionId: string, sender: Sender, ms: number = APPROVAL_FLOW.undoMs): boolean {
  const cur = usePending.getState().entries[id];
  if (cur && cur.state !== 'failed') return false;
  clearTimer(id);
  senders.set(id, sender);
  put({ id, sessionId, decision: 'allow', state: 'undo', until: Date.now() + ms, viaUndo: true, error: null });
  timers.set(id, setTimeout(() => { timers.delete(id); sendPendingNow(id); }, ms));
  return true;
}

/** Undo. 'cancelled' = nothing was sent; 'too-late' = it had already gone; 'none' = there was nothing to undo. */
export function cancelUndo(id: string): 'cancelled' | 'too-late' | 'none' {
  const e = usePending.getState().entries[id];
  if (!e) return 'none';
  if (e.state === 'undo' && senders.has(id)) {
    clearTimer(id);
    senders.delete(id);
    drop(id);
    return 'cancelled';
  }
  return e.state === 'sent' && e.viaUndo ? 'too-late' : 'none';
}

const holds = new Map<string, number>();

/**
 * ticket 1183: a card showing request `id` is on screen. The returned release says it left; when the last one for that id leaves, a
 * countdown for it is cancelled (nothing is sent). An answer already sent is not affected.
 */
export function holdCountdown(id: string): () => void {
  holds.set(id, (holds.get(id) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const n = (holds.get(id) ?? 1) - 1;
    if (n > 0) { holds.set(id, n); return; }
    holds.delete(id);
    cancelUndo(id);
  };
}

/** ticket 1183: the app lost focus (or was hidden): every countdown stops and nothing is sent. Returns the ids that were cancelled. */
export function cancelAllUndo(): string[] {
  const ids = Object.values(usePending.getState().entries).filter((e) => e.state === 'undo').map((e) => e.id);
  for (const id of ids) cancelUndo(id);
  return ids;
}

/** Send now (the Undo window's button), or the timer ending. */
export function sendPendingNow(id: string): void {
  const e = usePending.getState().entries[id];
  const sender = senders.get(id);
  if (!e || e.state !== 'undo' || !sender) return;
  dispatch(id, e.sessionId, e.decision, sender, true);
}

/** Forget a failed attempt so the card shows its buttons again. */
export const clearFailed = (id: string): void => { if (usePending.getState().entries[id]?.state === 'failed') drop(id); };

/** Tests: forget everything and stop every timer. */
export function resetPending(): void {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  senders.clear();
  holds.clear();
  usePending.setState({ entries: {} });
}
