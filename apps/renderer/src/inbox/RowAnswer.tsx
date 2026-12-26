import { APPROVALS, WORDS } from '#config';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { describeCommand } from '@idx/protocol/command-steps';
import { type ReactNode, useEffect, useRef } from 'react';
import { confirmWord } from '../approval/ApprovalCard';
import { setCardUndoVisible } from '../approval/PendingAllowWatch';
import { riskReason } from '../approval/riskWord';
import { openOnReview, useAnswerFlow } from '../approval/useAnswerFlow';
import { guardKeyboard, useArmed, type useSwapGuard } from '../chat/cardFocus';
import { str } from '../chat/toolSteps';
import type { Permission } from '../host/rpc';
import { cn } from '../lib/cn';
import { useNow } from '../lib/useNow';
import { Button, Tooltip } from '../ui';
import { decisionOfTarget, useAnswered } from './answered';
import { RowLine } from './InboxRow';

const W = WORDS.request;

/**
 * ticket 2019, 2035: Deny and Allow on an Inbox row. The steps are the card's own (`useAnswerFlow`), never a second set: Low = Allow, then the short
 * way back; Medium = Allow…, then a second press that names what it lets through. Allow stands here only while the whole command is on the row
 * (`can`); High is Review, which opens the card and sends nothing (the flow cannot allow one by a press either). The card's guards hold too: keys
 * count only once armed, a request that just took another's place takes no press, and a list that just moved takes none.
 */
export function RowAnswer({ permission, can, alone, on, disarmed, swap, look, onWhole, render }: {
  permission: Permission;
  /** `allow`: the whole command is on the row. `review`: High risk. `whole`: it is not all here, so it is answered on its card. */
  can: 'allow' | 'review' | 'whole';
  /** It is the one request of a running chat. With others behind it, or in a chat that stopped, Deny too is on the card, which says which and what happens. */
  alone: boolean;
  /** The row answers (its chat is not open beside the list, where its card does). */
  on: boolean;
  disarmed: boolean;
  /** The row's own swap guard: it outlives the request, so a press aimed at the one before answers nothing. */
  swap: ReturnType<typeof useSwapGuard>;
  /** The buttons' look. */
  look: string;
  /** Opens the whole request. */
  onWhole(): void;
  render(answers: ReactNode, words: ReactNode): ReactNode;
}) {
  const flow = useAnswerFlow(permission);
  const { state } = flow;
  const armed = useArmed(permission.id);
  const note = useAnswered((s) => s.note);
  const clear = useAnswered((s) => s.clear);
  const root = useRef<HTMLDivElement>(null);
  const cancel = useRef(flow.cancel);
  cancel.current = flow.cancel;
  // Opened beside the list, the card asks from its first step: a half-given Allow on the row is taken back.
  useEffect(() => { if (!on) cancel.current(); }, [on]);
  useEffect(() => {
    if (!on || state !== 'undo') return;
    setCardUndoVisible(permission.id, true);
    return () => setCardUndoVisible(permission.id, false);
  }, [on, state, permission.id]);
  useNow(state === 'undo' ? APPROVALS.secondMs : 0);
  const press = (d: 'allow' | 'deny') => (e: { detail: number }) => guardKeyboard(armed, () => flow.press(d, undefined, e.detail === 0 ? 'key' : 'pointer'))(e);
  const deny = <Button size="sm" variant="secondary" look="card" className={look} data-testid="approval-deny" onClick={press('deny')}>{W.deny}</Button>;
  const whole = (): void => { if (can === 'review') openOnReview(permission.id); onWhole(); };
  const command = permission.tool === 'Bash' ? str(permission.input, 'command') : null;
  const answers = state === 'undo' ? (
    <>
      <Tooltip label={W.takeBackHelp}><Button size="sm" variant="secondary" look="card" className={look} data-testid="approval-undo" onClick={flow.undo}>{W.takeBack}</Button></Tooltip>
      {deny}
      <Button size="sm" variant="primary" look="action" className={look} data-testid="approval-send-now" onClick={(e) => guardKeyboard(armed, () => flow.sendNow(e.detail === 0 ? 'key' : 'pointer'))(e)}>{W.allowNow}</Button>
    </>
  ) : state === 'sent' ? (
    <span data-testid="approval-sent" role="status" className="type-meta text-muted-foreground">{flow.decision === 'deny' ? APPROVAL_FLOW.copy.denied : APPROVAL_FLOW.copy.allowed}</span>
  ) : state === 'confirm' && can === 'allow' ? (
    <>
      <Tooltip label={W.backHelp}><Button size="sm" variant="quiet" data-testid="approval-not-now" onClick={flow.cancel}>{W.back}</Button></Tooltip>
      {deny}
      <Button size="sm" variant="primary" look="action" className={look} data-testid="approval-allow" data-arming={flow.arming || undefined} onClick={press('allow')}>{confirmWord(permission, command ? describeCommand(command) : null)}</Button>
    </>
  ) : (
    <>
      {alone ? deny : null}
      {can === 'allow' ? <Button size="sm" variant="secondary" look="card" className={look} data-testid="approval-allow" onClick={press('allow')}>{flow.tier === 'medium' ? W.allowStep : W.allow}</Button>
        : can === 'review' ? <Tooltip label={W.reviewHelp}><Button size="sm" variant="danger" look="card" className={cn(look, 'border-danger')} data-testid="home-answer" onClick={whole}>{W.review}</Button></Tooltip>
        : <Button size="sm" variant="secondary" look="card" className={look} data-testid="home-answer" onClick={whole}>{WORDS.inbox.answer}</Button>}
    </>
  );
  // What the card says before the second Allow, and while the first one can still be taken back.
  const said = !on ? null : state === 'undo' ? APPROVAL_FLOW.copy.allowing(flow.secondsLeft(Date.now()))
    : state === 'confirm' ? [riskReason(permission), W.unknownUndo].filter(Boolean).map((x) => (/[.!?]$/.test(x!) ? x : `${x}.`)).join(' ')
    : state === 'failed' ? flow.error : flow.note;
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
      {render(on ? answers : null, said ? <RowLine testId="row-answer-note">{said}</RowLine> : null)}
    </div>
  );
}
