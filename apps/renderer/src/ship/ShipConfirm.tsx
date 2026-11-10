import { APPROVAL_FLOW, SERIOUS_APPROVAL } from '@idx/protocol/config-approval-card';
import { REVIEW, type ShipActionId, type ShipContext } from '@idx/protocol/config-review';
import { useRef, type ReactNode } from 'react';
import { AnswerRow, CardFrame, FrameHead } from '../approval/CardFrame';
import { useTierFlow } from '../approval/useAnswerFlow';
import { refocusCard, useArmed } from '../chat/cardFocus';
import { confirmFor } from './model';

/**
 * ticket 1166 (lane E): every confirmation in the ship flow. The level comes from `shipDecision(action, ctx)` through `confirmFor`, never from a
 * level written by the caller; the frame, the risk chip, the answer row with its fixed slots, the hold button and the steps (`useTierFlow`) are
 * the approval card's own. Low: the sheet was the review, one press runs it. Medium: the whole command and "Allow this?", then press again.
 * High: Review, then hold. Nothing runs from an effect, from Enter in a text field, or from a render: only `press` and a finished hold call `onConfirm`.
 */
export interface ShipConfirmProps {
  /** Names the action in `REVIEW.safety`. */
  action: ShipActionId;
  /** What makes it riskier (protected branch, secret finding, public repository, send number). */
  ctx?: ShipContext;
  /** One stable id per prompt (the keyboard re-arm timer restarts when it changes). */
  id: string;
  sessionId: string;
  /** The bold line of a Medium or High card ("Commit on main?"). */
  headline: string;
  /** What the owner is told in plain words, under the headline. */
  consequence?: ReactNode;
  /** Always visible on a Medium or High card: what will happen (files, message). */
  children?: ReactNode;
  /** Shown only after the first press (Medium) or in Review (High): the exact commands and "Allow this?". */
  detail?: ReactNode;
  /** The label of the rightmost slot before it is pressed ("Commit 3 files", "Push and open PR"). */
  label: string;
  /** Disables the rightmost slot with a reason shown by the caller. */
  disabled?: boolean;
  /** Runs the action. Called only from a press (or a finished hold). */
  onConfirm: () => Promise<unknown>;
  onNotNow: () => void;
  onDone?: () => void;
  notNowLabel?: string;
  /** Turns an error into the words shown under the row. */
  describeError?: (e: unknown) => string;
}

export function ShipConfirm(p: ShipConfirmProps) {
  const { tier, decision } = confirmFor(p.action, p.ctx);
  const flow = useTierFlow(tier, async () => { await p.onConfirm(); p.onDone?.(); }, p.describeError);
  const armed = useArmed(p.id);
  const ref = useRef<HTMLElement>(null);
  const open = flow.state === 'confirm' || flow.state === 'review';
  const busy = flow.state === 'busy';
  const rowState: 'idle' | 'confirm' | 'review' = open ? flow.state as 'confirm' | 'review' : 'idle';
  const notNow = (): void => { flow.cancel(); p.onNotNow(); refocusCard(ref.current); };
  const row = (
    <AnswerRow tier={tier} state={rowState} allowLabel={open && flow.state === 'confirm' ? APPROVAL_FLOW.copy.allow : p.label} armed={armed} disabled={busy} allowDisabled={p.disabled === true}
      {...(p.notNowLabel ? { notNowLabel: p.notNowLabel } : {})}
      onAllow={(how) => flow.press(how)} onNotNow={notNow} onHoldDone={flow.holdDone} />
  );
  const error = flow.error && flow.state === 'failed' ? <p data-testid="ship-error" role="alert" className="mt-2 text-right text-sm text-error-foreground">{flow.error}</p> : null;
  if (tier === 'low') {
    return <div data-testid="ship-confirm" data-action={p.action} data-risk={tier} data-state={flow.state} data-ship-card={p.sessionId}>{row}{error}</div>;
  }
  const high = tier === 'high';
  return (
    <CardFrame ref={ref} tier={tier} aria-label={REVIEW.safety[p.action].action} data-testid="ship-confirm" data-action={p.action} data-state={flow.state} data-ship-card={p.sessionId} className="mt-3">
      <FrameHead tier={tier} stateWord={REVIEW.safety[p.action].action} hint={decision.word} />
      <h3 data-headline className="mt-1 min-w-0 card-title">{p.headline}</h3>
      {p.consequence ? <div data-testid="ship-consequence" className={high ? 'mt-1 text-sm font-medium text-error-foreground' : 'mt-1 text-sm text-foreground'}>{p.consequence}</div> : null}
      {p.children}
      {open ? <div data-testid="ship-detail" className="mt-3">{p.detail}</div> : null}
      {flow.state === 'confirm' ? <p data-testid="approval-confirm" role="status" className="mt-3 text-sm font-medium text-foreground">{APPROVAL_FLOW.copy.confirmTitle}</p> : null}
      {flow.state === 'review' ? <p data-serious-title className="mt-3 text-sm font-medium text-foreground">{SERIOUS_APPROVAL.copy.title}</p> : null}
      {row}
      {flow.state === 'review' ? <p data-hold-hint className="mt-2 text-right type-caption text-muted-foreground">{SERIOUS_APPROVAL.copy.holdCaption}</p> : null}
      {error}
    </CardFrame>
  );
}
