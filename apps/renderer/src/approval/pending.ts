import { errorMessage } from '../lib/useAsync';
import { create } from 'zustand';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { isChatStopped } from '../chat/stoppedAsk';
import type { IdxState } from '../store/store';
import { PRESSED_ALLOW } from './pressedCopy';

/**
 * ticket 1163: answers that have been pressed but not finished, keyed by permission id. The Low-risk Undo timer lives HERE, in a
 * module, so it is never sent twice. Undo before the timer ends cancels it, so nothing was ever sent. Once the answer has gone,
 * nothing can be taken back.
 * Ticket 1183: a pressed Allow is sent once when the window ends, even if the card is gone, another chat is open, or the window
 * is blurred or hidden. It is dropped (nothing sent) only when that request is gone or replaced, its chat is stopped or archived,
 * the host connection drops, or the app is quitting. Nothing is ever sent without a press.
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
const batchOf = new Map<string, string | null>();
const inputOf = new Map<string, string>();
/** Other permission ids in the same chat when Allow was pressed, so a later new id is a replacement. */
const peersOf = new Map<string, ReadonlySet<string>>();
let closed = false;
let batchSeq = 0;

/** Why a pressed Allow was dropped. The card reads this and shows it as a quiet line. */
export const usePressedNotes = create<{ notes: Readonly<Record<string, string>> }>(() => ({ notes: {} }));
const setNote = (id: string, why: string): void => usePressedNotes.setState((s) => ({ notes: { ...s.notes, [id]: why } }));
export const clearPressedNote = (id: string): void => usePressedNotes.setState((s) => {
  if (s.notes[id] === undefined) return s;
  const { [id]: _gone, ...rest } = s.notes;
  return { notes: rest };
});

const put = (e: PendingEntry): void => usePending.setState((s) => ({ entries: { ...s.entries, [e.id]: e } }));
const patch = (id: string, f: Partial<PendingEntry>): void => usePending.setState((s) => (s.entries[id] ? { entries: { ...s.entries, [id]: { ...s.entries[id]!, ...f } } } : s));
const drop = (id: string): void => usePending.setState((s) => { const { [id]: _gone, ...rest } = s.entries; return { entries: rest }; });
const clearTimer = (id: string): void => { const t = timers.get(id); if (t !== undefined) clearTimeout(t); timers.delete(id); };

const message = (e: unknown): string => (errorMessage(e));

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

const armed = (id: string): boolean => {
  const cur = usePending.getState().entries[id];
  return !!cur && cur.state !== 'failed';
};

/** Low risk Allow: hold the send for `ms`. Undo inside that time sends nothing. False when this id is already being answered, or the store is closed. */
export function startUndo(id: string, sessionId: string, sender: Sender, ms: number = APPROVAL_FLOW.undoMs, inputKey = '', peerIds: readonly string[] = []): boolean {
  if (closed || id === '' || sessionId === '' || armed(id)) return false;
  clearTimer(id);
  senders.set(id, sender);
  batchOf.set(id, null);
  inputOf.set(id, inputKey);
  peersOf.set(id, new Set(peerIds));
  put({ id, sessionId, decision: 'allow', state: 'undo', until: Date.now() + ms, viaUndo: true, error: null });
  timers.set(id, setTimeout(() => { timers.delete(id); sendPendingNow(id); }, ms));
  return true;
}

/**
 * Arm every listed request under one undo window. Ids already armed are left as they are.
 * Returns the batch id, or null when nothing new was armed.
 */
export function startUndoAll(items: readonly { id: string; sessionId: string; sender: Sender; inputKey?: string }[], ms: number = APPROVAL_FLOW.undoMs): string | null {
  const fresh = items.filter((item) => !closed && item.id !== '' && item.sessionId !== '' && !armed(item.id));
  if (fresh.length === 0) return null;
  const batchId = `batch-${++batchSeq}`;
  for (const item of fresh) {
    clearTimer(item.id);
    senders.set(item.id, item.sender);
    batchOf.set(item.id, batchId);
    inputOf.set(item.id, item.inputKey ?? '');
    put({ id: item.id, sessionId: item.sessionId, decision: 'allow', state: 'undo', until: Date.now() + ms, viaUndo: true, error: null });
    timers.set(item.id, setTimeout(() => { timers.delete(item.id); sendPendingNow(item.id); }, ms));
  }
  return fresh.some((item) => batchOf.get(item.id) === batchId) ? batchId : null;
}

const forgetArmed = (id: string): void => {
  clearTimer(id);
  senders.delete(id);
  batchOf.delete(id);
  inputOf.delete(id);
  peersOf.delete(id);
  drop(id);
};

/** Undo. A batch undo cancels every request in that batch. 'cancelled' = nothing was sent; 'too-late' = it had already gone; 'none' = there was nothing to undo. */
export function cancelUndo(id: string): 'cancelled' | 'too-late' | 'none' {
  const e = usePending.getState().entries[id];
  if (!e) return 'none';
  if (e.state === 'undo' && senders.has(id)) {
    const batch = batchOf.get(id);
    if (batch) {
      const ids = [...batchOf.entries()].filter(([, b]) => b === batch).map(([row]) => row);
      for (const row of ids) forgetArmed(row);
    } else forgetArmed(id);
    return 'cancelled';
  }
  return e.state === 'sent' && e.viaUndo ? 'too-late' : 'none';
}

/** Drop one pressed Allow and remember why, so the card can say so. Nothing is sent. */
export function cancelPressed(id: string, why: string): 'cancelled' | 'too-late' | 'none' {
  const result = cancelUndo(id);
  if (result === 'cancelled') setNote(id, why);
  return result;
}

/** Drop every pressed Allow. Send nothing. With a reason, each card can say why. */
export function dropPressed(why?: string): string[] {
  const ids = Object.values(usePending.getState().entries).filter((e) => e.state === 'undo').map((e) => e.id);
  for (const id of ids) {
    forgetArmed(id);
    if (why) setNote(id, why);
  }
  return ids;
}

/** Same as `dropPressed`, and refuse any later press. The app is closing. */
export function closePressed(): void {
  closed = true;
  dropPressed(PRESSED_ALLOW.quitting);
}

/** Why this pressed Allow can no longer be sent. Null means it still stands. */
export function pressedDropReason(st: Pick<IdxState, 'connection' | 'sessions' | 'pendingArchive' | 'permissions' | 'live' | 'liveKnown'>, id: string): string | null {
  const e = usePending.getState().entries[id];
  if (!e || e.state !== 'undo') return null;
  if (st.connection === 'closed') return PRESSED_ALLOW.disconnected;
  if (st.pendingArchive[e.sessionId] || st.sessions[e.sessionId]?.archived) return PRESSED_ALLOW.archived;
  if (isChatStopped(st, e.sessionId)) return PRESSED_ALLOW.stopped;
  // No list yet: the card may be the only copy. A list that no longer contains this id means the request is gone.
  const list = st.permissions[e.sessionId];
  if (list === undefined) return null;
  const current = list.find((p) => p.id === id);
  if (!current) {
    const peers = peersOf.get(id) ?? new Set<string>();
    const next = list.find((p) => p.id !== id && !peers.has(p.id));
    if (next) {
      setNote(next.id, PRESSED_ALLOW.replaced);
      return PRESSED_ALLOW.replaced;
    }
    return PRESSED_ALLOW.gone;
  }
  if ((inputOf.get(id) ?? '') !== JSON.stringify(current.input ?? null)) return PRESSED_ALLOW.replaced;
  return null;
}

/** Look at the store and drop any pressed Allow whose request is no longer the one that was pressed. */
export function reconcilePressed(st: IdxState): string[] {
  const dropped: string[] = [];
  for (const e of Object.values(usePending.getState().entries)) {
    if (e.state !== 'undo') continue;
    const why = pressedDropReason(st, e.id);
    if (!why) continue;
    if (cancelPressed(e.id, why) === 'cancelled') dropped.push(e.id);
  }
  return dropped;
}

/** Send now (the Undo window's button, or Run now), or the timer ending. False when it was not armed. */
export function sendPendingNow(id: string): boolean {
  const e = usePending.getState().entries[id];
  const sender = senders.get(id);
  if (!e || e.state !== 'undo' || !sender || closed) return false;
  dispatch(id, e.sessionId, e.decision, sender, true);
  batchOf.delete(id);
  inputOf.delete(id);
  peersOf.delete(id);
  return true;
}

/** Forget a failed attempt so the card shows its buttons again. */
export const clearFailed = (id: string): void => { if (usePending.getState().entries[id]?.state === 'failed') drop(id); };

/** Tests: forget everything and stop every timer. */
export function resetPending(): void {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  senders.clear();
  batchOf.clear();
  inputOf.clear();
  peersOf.clear();
  closed = false;
  usePending.setState({ entries: {} });
  usePressedNotes.setState({ notes: {} });
}
