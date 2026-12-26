import { errorMessage } from '../lib/useAsync';
import { APPROVALS } from '#config';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Permission, PermissionAnswerExtra } from '../host/rpc';
import { useStoppedChat } from '../chat/stoppedAsk';
import { useActions, useIdxStore } from '../store/context';
import { cancelPressed, cancelUndo, clearFailed, clearPressedNote, type PendingDecision, type Sender, sendAnswer, sendPendingNow, startUndo, usePending, usePressedNotes } from './pending';
import { PRESSED_ALLOW } from './pressedCopy';
import { riskTier, type RiskTier } from './riskWord';

/**
 * ticket 1163: the one answer flow behind every approval card. Friction scales with risk (the phone's rule):
 *   Low    press -> "Allowing in 5 s" (Undo / Send now) -> sent
 *   Medium press -> a second step that names what it lets through -> press again, `armMs` later at the earliest -> sent
 *   High   press -> Review (the whole command, in red) -> HOLD 1.2 s -> sent. A press can never allow a High request.
 * Deny is sent at once. Always allow (never for High) opens a step that says what it covers and sends nothing (ticket 2032); `grantAlways`, the
 * button of that step, is the ONLY way a rule is granted. `holdDone` is the ONLY way a High request is allowed and is called only by the Hold button.
 */
export type FlowState = 'idle' | 'confirm' | 'review' | 'always' | 'undo' | 'sent' | 'failed';
type LocalState = 'idle' | 'confirm' | 'review' | 'always';
export type PressHow = 'pointer' | 'key';

export interface AnswerFlow {
  state: FlowState;
  tier: RiskTier;
  /** What was pressed (while `undo` / `sent`). */
  decision: PendingDecision | null;
  /** `delivered` runs once the host has this answer (the words that went with it can leave the message box). */
  press(decision: PendingDecision, extra?: PermissionAnswerExtra, how?: PressHow, delivered?: () => void): void;
  /** The button of the Always allow step. Ignored unless that step is open and armed, and for High risk. */
  grantAlways(): void;
  /** The step just opened: its Allow takes no press yet, by mouse or by key. */
  arming: boolean;
  /** The Hold button finished its hold (High risk). Ignored unless Review is open. */
  holdDone(): void;
  undo(): void;
  /** A key sends only `armMs` after the press it follows, so a double tap does not skip the Undo window. */
  sendNow(how?: PressHow): void;
  /** Close an open second step (Back, Esc). Never answers. */
  cancel(): void;
  error: string | null;
  /** A plain sentence the card shows (an Undo that came too late). */
  note: string | null;
  /** Whole seconds left in the Undo window. */
  secondsLeft(now: number): number;
}

let reviewAsked: { id: string; at: number } | null = null;
/**
 * ticket 2035: Review pressed on an Inbox row: the card that opens for this request starts on its Review step. Nothing is sent; Allow is still the hold.
 * It holds for a moment, not for one card: a card is drawn in the thread first and then on the message box.
 */
export const openOnReview = (id: string): void => { reviewAsked = { id, at: Date.now() }; };
const askedNow = (id: string): boolean => reviewAsked?.id === id && Date.now() - reviewAsked.at < APPROVAL_FLOW.openOnReviewMs;

export function useAnswerFlow(permission: Permission, via?: 'sidebar'): AnswerFlow {
  const actions = useActions();
  const store = useIdxStore();
  const { id, sessionId } = permission;
  const entry = usePending((s) => s.entries[id]);
  const { stopped } = useStoppedChat(sessionId);
  const tier = riskTier(permission);
  const [local, setLocal] = useState<LocalState>(() => (tier === 'high' && askedNow(id) ? 'review' : 'idle'));
  const [arming, setArming] = useState(false);
  const [lateNote, setLateNote] = useState<string | null>(null);
  const pressedNote = usePressedNotes((s) => s.notes[id] ?? null);
  const stage = useRef(0);

  const sender = (decision: PendingDecision, extra?: PermissionAnswerExtra, delivered?: () => void): Sender => ({
    run: async () => { if (await actions.answerPermission(sessionId, id, decision, via ? { ...extra, via } : extra)) delivered?.(); },
    stillPending: () => (store.getState().permissions[sessionId] ?? []).some((p) => p.id === id),
    // A stopped chat resumes on this answer; the request may stay until it re-asks, so it is not checked.
    check: !stopped,
  });

  const state: FlowState = entry ? entry.state : local;
  const entryRef = useRef(entry);
  entryRef.current = entry;
  const localRef = useRef(local);
  localRef.current = local;
  const stoppedRef = useRef(stopped);
  stoppedRef.current = stopped;

  const go = useCallback((s: LocalState) => { stage.current = Date.now(); localRef.current = s; setLocal(s); setArming(s === 'confirm' || s === 'always'); }, []);
  useEffect(() => {
    if (!arming) return undefined;
    const t = window.setTimeout(() => setArming(false), APPROVALS.armMs);
    return () => window.clearTimeout(t);
  }, [arming, local]);

  // Ticket 1183: leaving the card, switching chats, or the window blurring does not cancel a press. The request changing under the card does:
  // what was pressed is not this command, so nothing is sent.
  const inputKey = JSON.stringify(permission.input ?? null);
  const seenInput = useRef(inputKey);
  useEffect(() => {
    if (seenInput.current === inputKey) return;
    seenInput.current = inputKey;
    cancelPressed(id, PRESSED_ALLOW.replaced);
    if (localRef.current !== 'idle') go('idle');
  }, [inputKey, id, go]);

  const press = (decision: PendingDecision, extra?: PermissionAnswerExtra, how: PressHow = 'pointer', delivered?: () => void): void => {
    const cur = entryRef.current;
    const settled = Date.now() - stage.current >= APPROVALS.armMs;
    const reArmed = how === 'pointer' || settled;
    if (cur?.state === 'undo') {
      // The last press wins. Deny cancels the Allow that is still waiting, and only Deny is sent.
      if (decision === 'deny') {
        cancelUndo(id);
        sendAnswer(id, sessionId, 'deny', sender('deny', extra, delivered));
        return;
      }
      if (decision === 'allow' && reArmed) sendPendingNow(id);
      return;
    }
    if (cur?.state === 'sent') return;
    if (cur?.state === 'failed') clearFailed(id);
    setLateNote(null);
    clearPressedNote(id);
    if (decision === 'deny') { sendAnswer(id, sessionId, 'deny', sender('deny', extra, delivered)); return; }
    if (decision === 'always') {
      if (tier !== 'high' && localRef.current !== 'always') go('always');
      return;
    }
    // decision === 'allow'. The Always allow step has its own button: an ordinary Allow never answers from there.
    if (localRef.current === 'always') return;
    if (tier === 'high') { if (localRef.current !== 'review') go('review'); return; }
    if (tier === 'medium') {
      if (localRef.current !== 'confirm') { go('confirm'); return; }
      // ticket 2032: a double click is not two decisions, so the mouse waits like a key does.
      if (!settled) return;
      go('idle'); // one that fails starts at the first step again
      sendAnswer(id, sessionId, 'allow', sender('allow', extra));
      return;
    }
    // Low risk. A stopped chat resumes on the answer, so it is not held back: the click already says what it does.
    if (stoppedRef.current) { sendAnswer(id, sessionId, 'allow', sender('allow', extra)); return; }
    stage.current = Date.now();
    const peers = (store.getState().permissions[sessionId] ?? []).map((p) => p.id).filter((pid) => pid !== id);
    startUndo(id, sessionId, sender('allow', extra), APPROVAL_FLOW.undoMs, inputKey, peers);
  };

  const holdDone = (): void => {
    if (tier !== 'high' || localRef.current !== 'review') return;
    const cur = entryRef.current;
    if (cur && cur.state !== 'failed') return;
    sendAnswer(id, sessionId, 'allow', sender('allow'));
  };

  const grantAlways = (): void => {
    if (tier === 'high' || localRef.current !== 'always' || Date.now() - stage.current < APPROVALS.armMs) return;
    const cur = entryRef.current;
    if (cur && cur.state !== 'failed') return;
    if (cur) clearFailed(id);
    go('idle');
    sendAnswer(id, sessionId, 'always', sender('always'));
  };

  const undo = (): void => {
    const r = cancelUndo(id);
    if (r === 'too-late') setLateNote(APPROVAL_FLOW.copy.tooLate);
    else if (r === 'cancelled') { setLateNote(null); go('idle'); }
  };

  return {
    state,
    tier,
    decision: entry?.decision ?? null,
    press,
    grantAlways,
    arming,
    holdDone,
    undo,
    sendNow: (how = 'pointer') => { if (how === 'pointer' || Date.now() - stage.current >= APPROVALS.armMs) sendPendingNow(id); },
    cancel: () => { if (localRef.current === 'idle') return; reviewAsked = null; go('idle'); },
    error: entry?.error ?? null,
    note: lateNote ?? pressedNote,
    secondsLeft: (now) => (entry?.state === 'undo' ? Math.max(0, Math.ceil((entry.until - now) / APPROVALS.secondMs)) : 0),
  };
}

/**
 * ticket 1166 (wave 5): the same friction for an action that is not a tool request (commit on a protected branch, push, open a pull request,
 * re-run checks, send a fix again). The tier comes from `shipDecision` (never from the interface); the steps are the approval card's:
 *   Low    one press runs it (the sheet was the review; the action has its own Undo afterwards)
 *   Medium press -> the whole command and "Allow this?" -> press again -> runs
 *   High   press -> Review -> HOLD 1.2 s -> runs. A press can never run a High action; `holdDone` is the only way and is called only by Hold.
 * A key press counts only `APPROVALS.armMs` after the step appeared (the same re-arm rule as `useAnswerFlow.press`). `run` is only ever called
 * from a press or a finished hold, never from an effect.
 */
export type TierFlowState = 'idle' | 'confirm' | 'review' | 'busy' | 'done' | 'failed';
export interface TierFlow {
  state: TierFlowState;
  tier: RiskTier;
  press(how?: PressHow): void;
  holdDone(): void;
  cancel(): void;
  error: string | null;
}

export function useTierFlow(tier: RiskTier, run: () => Promise<unknown>, onError?: (e: unknown) => string): TierFlow {
  const [state, setState] = useState<TierFlowState>('idle');
  const [error, setError] = useState<string | null>(null);
  const stage = useRef(0);
  const stateRef = useRef(state);
  stateRef.current = state;
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const go = useCallback((s: TierFlowState) => { stage.current = Date.now(); stateRef.current = s; setState(s); }, []);
  const exec = (): void => {
    go('busy');
    setError(null);
    run().then(
      () => { if (alive.current) go('done'); },
      (e: unknown) => { if (alive.current) { setError(onError ? onError(e) : errorMessage(e)); go('failed'); } },
    );
  };
  return {
    state,
    tier,
    error,
    press: (how = 'pointer') => {
      const cur = stateRef.current;
      if (cur === 'busy' || cur === 'done') return;
      const reArmed = how === 'pointer' || Date.now() - stage.current >= APPROVALS.armMs;
      if (tier === 'high') { if (cur !== 'review') go('review'); return; }
      if (tier === 'medium') {
        if (cur !== 'confirm') { go('confirm'); return; }
        if (!reArmed) return;
        exec();
        return;
      }
      exec();
    },
    holdDone: () => { if (tier === 'high' && stateRef.current === 'review') exec(); },
    cancel: () => { if (stateRef.current === 'confirm' || stateRef.current === 'review' || stateRef.current === 'failed') go('idle'); },
  };
}
