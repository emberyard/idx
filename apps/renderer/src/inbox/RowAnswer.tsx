import { APPROVALS } from '#config';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { type ReactNode, useEffect, useRef } from 'react';
import { setCardUndoVisible } from '../approval/PendingAllowWatch';
import { riskReason } from '../approval/riskWord';
import { useAnswerFlow } from '../approval/useAnswerFlow';
import { guardKeyboard, useArmed, type useSwapGuard } from '../chat/cardFocus';
import type { Permission } from '../host/rpc';
import { useNow } from '../lib/useNow';
import { Button } from '../ui';
import { decisionOfTarget, useAnswered } from './answered';

/**
 * ticket 2019: Deny and Allow on an Inbox line, for a Low or Medium command that is wholly on the line. The steps are the card's own
 * (`useAnswerFlow`): Low = Allow, then the Undo window; Medium = Allow, "Allow this?", Allow again. A High request never comes here
 * (the flow cannot allow one by a press either). The card's guards hold too: keys count only once armed, a request that just took
 * another's place takes no press, and a list that just moved takes none.
 */
export function RowAnswer({ permission, on, primary, disarmed, swap, more, otherwise, render }: {
  permission: Permission; /** The line may answer (the whole command is on it and its card is closed); else `otherwise` stands there. */ on: boolean; primary: boolean; disarmed: boolean; otherwise: ReactNode; /** The line's own swap guard: it outlives the request, so a press aimed at the one before answers nothing. */ swap: ReturnType<typeof useSwapGuard>; /** Opens the whole request card (Always allow, a note). */ more: ReactNode;
  render(answers: ReactNode): ReactNode;
}) {
  const flow = useAnswerFlow(permission);
  const { state } = flow;
  const armed = useArmed(permission.id);
  const note = useAnswered((s) => s.note);
  const clear = useAnswered((s) => s.clear);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!on || state !== 'undo') return;
    setCardUndoVisible(permission.id, true);
    return () => setCardUndoVisible(permission.id, false);
  }, [on, state, permission.id]);
  useNow(state === 'undo' ? APPROVALS.secondMs : 0);
  const press = (d: 'allow' | 'deny') => (e: { detail: number }) => guardKeyboard(armed, () => flow.press(d, undefined, e.detail === 0 ? 'key' : 'pointer'))(e);
  const deny = <Button size="sm" variant="secondary" data-testid="approval-deny" onClick={press('deny')}>{APPROVAL_FLOW.copy.deny}</Button>;
  const allow = <Button size="sm" variant={primary ? 'primary' : 'secondary'} data-testid="approval-allow" onClick={press('allow')}>{APPROVAL_FLOW.copy.allow}</Button>;
  const answers = state === 'undo' ? (
    <>
      {deny}
      <Button size="sm" variant="secondary" data-testid="approval-undo" onClick={flow.undo}>{APPROVAL_FLOW.copy.undo}</Button>
      <Button size="sm" variant="primary" data-testid="approval-send-now" onClick={(e) => guardKeyboard(armed, () => flow.sendNow(e.detail === 0 ? 'key' : 'pointer'))(e)}>{APPROVAL_FLOW.copy.sendNow}</Button>
    </>
  ) : state === 'sent' ? (
    <span data-testid="approval-sent" role="status" className="type-meta text-muted-foreground">{flow.decision === 'deny' ? APPROVAL_FLOW.copy.denied : APPROVAL_FLOW.copy.allowed}</span>
  ) : state === 'confirm' ? (
    <>
      <Button size="sm" variant="secondary" data-testid="approval-not-now" onClick={flow.cancel}>{APPROVAL_FLOW.copy.notNow}</Button>
      {allow}
    </>
  ) : <>{more}{deny}{allow}</>;
  const said = !on ? null : state === 'undo' ? APPROVAL_FLOW.copy.allowing(flow.secondsLeft(Date.now()))
    : state === 'confirm' ? APPROVAL_FLOW.copy.confirmTitle
    : state === 'failed' ? flow.error : flow.note;
  // The judge's reason is read before the second Allow, as on the card.
  const why = on && state === 'confirm' ? riskReason(permission) : null;
  return (
    <div ref={root}
      onClickCapture={(e) => {
        // The list just changed shape, or another request just took this one's place: a press aimed at the old row answers nothing.
        if (disarmed && (e.target as Element).closest('button')) { e.stopPropagation(); e.preventDefault(); return; }
        swap.block(e);
        if (swap.swapped()) return;
        const d = decisionOfTarget(e.target);
        if (d) note(permission.sessionId, d, root.current?.offsetHeight ?? 0);
        else if ((e.target as Element).closest('[data-testid="approval-undo"]')) clear(permission.sessionId);
      }}
      onPointerDownCapture={swap.block}>
      {/* The words stand with the buttons, never beside the command: they must not squeeze it off the line. */}
      {render(on ? <>{why ? <span data-testid="row-answer-reason" className="w-full text-right type-meta text-muted-foreground">{why}</span> : null}{said ? <span data-testid="row-answer-note" role="status" className="w-full text-right type-meta text-muted-foreground">{said}</span> : null}{answers}</> : otherwise)}
    </div>
  );
}
