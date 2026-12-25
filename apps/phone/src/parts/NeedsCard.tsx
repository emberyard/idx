import { useEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import { bindOutbox, sendQueue } from '../outbox';
import { flushSync } from 'react-dom';
import { commandClippedOnCard, riskKind, swipeApprovable } from '@idx/phone-core';
import { GLOSSARY, PHONE_REMOTE, RESTART_RESUME } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { ChatResult, Permission } from '@idx/protocol/schemas';
import type { NeedsYouRow } from '../store';
import { go, hrefOf, useConn } from '../app';
import { usePhone } from '../store';
import { questionsOf, requestDetail } from '../steps';
import { requestTitle } from './requestTitle';
import { PrChip } from './PrChip';
import { usePr } from '../ship';
import { lastSentByPerson, phoneShip } from '@idx/phone-core';
import { filesLine } from './ResultCard';
import { RiskPill, RiskReason, ToolActions } from './Approve';
import { useStillReading } from '../stillReading';
import { CliMark, when } from './ui';
import { BareButton, Button, Notice, RiskChip, RowMeta } from '../kit';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';

const A = PHONE_REMOTE.app;
const N = PHONE_WEB.copy.needs;
const A2 = PHONE_REMOTE.app.triage;
/** How many of a question's options its Inbox card lists (the rest are "+N more"; the chat has them all). */
const QUESTION_OPTIONS_SHOWN = 3;

/**
 * IDX-922: one chat that waits on you, as a card (the iPhone app's Inbox card): who and when with the risk in words, the title, what it
 * asks, the command in a well, and the answer right there. Low and medium risk tool requests get Later · Deny · Allow (the same rules as
 * in the chat: Undo for low, a confirm sheet for medium). High risk shows Review, which opens the chat to read the whole command first.
 * A question says Answer, a plan or a form says Open, and a chat that stopped with an error says Open. Later snoozes until it replies.
 */
export function NeedsCard({ row, now, quiet = false, current = false, result, compact = false, onExpand, onCollapse }: { row: NeedsYouRow; now: number; quiet?: boolean; current?: boolean; result?: ChatResult | undefined; /** IDX-1592: with 2+ waiting, one row: badge, one line, one primary button. A tap on the row opens the full card (`onExpand`). */ compact?: boolean; onExpand?: () => void; onCollapse?: () => void }) {
  const conn = useConn();
  const prState = usePr(null, row.why === 'checks' || row.why === 'reply' ? row.session.id : null, false);
  const ship = prState.pr ? phoneShip(prState.pr, prState.checks) : null;
  const p = usePhone((s) => s.waiting[row.session.id]);
  const online = usePhone((s) => s.conn === 'online');
  const failed = row.item.kind === 'error';
  const kind = failed ? null : riskKind(p);
  const open = () => go({ name: 'chat', id: row.session.id });
  const later = () => { void conn.call('snooze.set', { sessionId: row.session.id, wakeAt: null }).catch(() => undefined); };
  const command = p && !p.isQuestion ? requestDetail(p.input) ?? p.description : undefined;
  const clipped = !!command && commandClippedOnCard(command);
  // IDX-1180: a question card says the question itself and its first options; the card no longer hides them behind "Asks you a question".
  const questions = kind === 'question' && p && !p.elicitation ? questionsOf(p.input) : [];
  const firstQuestion = questions[0];
  const ask = firstQuestion ? firstQuestion.question : kind === 'question' ? N.question : kind === 'plan' ? N.plan : p?.elicitation ? N.form
    : p ? requestTitle(p) : N.checking;
  // The request's own title leads a card. When the request is not known (still loading) or the chat stopped, the chat's name leads instead:
  // it is the only thing that says which chat this is. The chat's name is never printed beside a request that already says what it is (PH2).
  const identify = failed || !p;
  const chatName = row.session.title || GLOSSARY.newChat;
  // Review K-12: an open approval or question on the chat is the action; Continue would only be refused, so it is not offered then.
  const restart = row.why === 'restart' && !p ? row.session.restartInterrupt : undefined;
  const reasonLead = row.why === 'checks' ? N.checks : row.why === 'send' ? N.sendFailed : restart ? N.restart : null;
  const headline = reasonLead ?? (identify ? chatName : ask);
  const project = row.project && !row.project.quick ? row.project.name : null;
  const files = result ? filesLine(result) : null;
  const summary = restart ? (restart.held ? RESTART_RESUME.copy.held[restart.held] : restart.was === 'waiting' ? RESTART_RESUME.copy.rowWaiting : null)
    : reasonLead
    ? [result?.spokenSummary ?? row.session.preview ?? null, files].filter(Boolean).join(' · ') || null
    : failed ? (row.item.summary && row.item.summary !== PHONE_WORDS.state.failed && row.item.summary !== chatName ? row.item.summary : null) : null;
  const options = firstQuestion?.options ?? [];
  const shown = options.slice(0, QUESTION_OPTIONS_SHOWN);
  // Ticket 1994: a question listed with its options here is being read, so Answer for me waits.
  useStillReading(conn, row.session.id, !compact && shown.length > 0);
  const lead = <p className="needs-ask needs-ask-lead" dir="auto" style={{ WebkitLineClamp: 2 }}>{headline}</p>;
  // IDX-1592: in a compact row Review (high risk, or a command the row cuts) opens the full card here, never a one-tap Allow.
  const review = compact && onExpand ? onExpand : open;
  const actions = quiet ? null : restart ? <RestartContinue sessionId={row.session.id} online={online} /> : reasonLead ? (compact ? <div className="actions actions-row"><Button variant="primary" data-testid="open" onClick={open}>{N.open}</Button></div> : null) : p && clipped && swipeApprovable(p) && kind !== 'high'
    ? <div className="actions actions-row"><Button variant="primary" data-testid="review" disabled={!online} onClick={review}>{PHONE_WORDS.buttons.review}</Button></div>
    : p && (swipeApprovable(p) || (kind === 'high' && !p.isQuestion && !p.elicitation))
    ? <ToolActions p={p} sessionId={row.session.id} variant="inbox" onReview={review} primaryOnly={compact} />
    : failed ? <FailedActions sessionId={row.session.id} online={online} onOpen={open} />
    : kind === 'question' || kind === 'plan' ? (
      <div className="actions actions-row">
        <Button variant="primary" data-testid="open" disabled={!online && !failed} onClick={kind === 'question' && compact && onExpand ? onExpand : open}>{kind === 'question' ? PHONE_WORDS.buttons.answer : N.open}</Button>
      </div>
    ) : compact ? <div className="actions actions-row"><Button variant="primary" data-testid="open" onClick={open}>{N.open}</Button></div> : null;
  const badge = failed ? <RiskChip risk="high">{PHONE_WORDS.state.failed}</RiskChip>
    : kind === 'low' || kind === 'medium' || kind === 'high' ? <RiskPill risk={kind} />
      : kind === 'question' || kind === 'plan' ? <RiskChip risk="quiet">{PHONE_WORDS.risk[kind]}</RiskChip> : null;
  if (compact && !quiet) {
    return (
      <article className="needs-card needs-compact" data-kind={row.item.kind} data-risk={kind ?? undefined} data-testid="needs-card" data-compact="">
        <BareButton className="needs-compact-main" aria-expanded="false" aria-label={A2.show(headline)} data-testid="needs-expand" onClick={onExpand}>
          <span className="needs-compact-top">{badge}<span className="needs-compact-when">{when(row.item.since, now)}</span></span>
          <span className="needs-compact-title" dir="auto">{headline}</span>
        </BareButton>
        <div className="needs-compact-act">{actions}</div>
      </article>
    );
  }
  return (
    <SwipeLater onLater={later} show={!failed && !quiet} className="needs-card" data-kind={row.item.kind} data-risk={kind ?? undefined} data-open={current ? '' : undefined} aria-current={current ? 'true' : undefined} data-testid="needs-card">
        <div className="needs-top">
          <RowMeta>
            <CliMark session={row.session} />
            {project ? <span className="shrink">{project}</span> : null}
            <span>{when(row.item.since, now)}</span>
            {row.why === 'reply' ? <span className="word word-new">{PHONE_WORDS.state.new_reply}</span> : null}
          </RowMeta>
          {badge}
        </div>
        {quiet ? lead : <a className="needs-link" href={hrefOf({ name: 'chat', id: row.session.id })} aria-label={identify ? chatName : `${ask}. ${chatName}`}>{lead}</a>}
        {ship && ship.kind === 'failing' ? <p className="needs-ask"><PrChip ship={ship} plain short={row.why !== 'checks'} /></p> : null}
        {summary ? <Notice className="needs-consequence" dir="auto">{summary}</Notice> : null}
        {!online && !failed ? <Notice>{N.allowOffline}</Notice> : null}
        {shown.length > 0 ? (
          <ul className="needs-options" data-testid="needs-options">
            {shown.map((o) => <li key={o.label}><b>{o.label}</b>{o.description ? <span dir="auto">{o.description}</span> : null}</li>)}
            {options.length > shown.length ? <li className="needs-more">{N.moreOptions(options.length - shown.length)}</li> : null}
          </ul>
        ) : null}
        {p && (kind === 'low' || kind === 'medium' || kind === 'high') ? <RiskReason p={p} risk={kind} /> : null}
        {/* Ticket 2012: the one-line cut is only for a command that gets Review. One that may be allowed here is drawn whole. */}
        {command ? <pre className={clipped ? 'cmd-text cmd-compact' : 'cmd-text'} style={clipped ? { WebkitLineClamp: 3 } : undefined}><code>{command}</code></pre> : null}
        {actions}
        {onCollapse ? <Button variant="quiet" small data-testid="needs-collapse" onClick={onCollapse}>{A2.less}</Button> : null}
    </SwipeLater>
  );
}

/**
 * Ticket 1827: a failed chat's card has Open, Retry and Dismiss, as on the Mac. Retry sends the person's last message again (the same
 * text, no picture paths); Dismiss clears the item with `attention.dismiss` and never opens the chat.
 */
function FailedActions({ sessionId, online, onOpen }: { sessionId: string; online: boolean; onOpen: () => void }) {
  const conn = useConn();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const retry = async () => {
    setBusy(true); setNote(null);
    try {
      const page = await conn.call('session.messages', { id: sessionId, limit: PHONE_REMOTE.app.pageSize });
      const last = lastSentByPerson(page.messages);
      const text = last?.parts.map((q) => (q.type === 'text' ? q.text : '')).join('\n').trim();
      if (!text) throw new Error('nothing to send');
      // Ticket 1920: through the one queue, so a cut try is repeated as the same message.
      bindOutbox(conn);
      if (!sendQueue.add(sessionId, { text, once: true }).ok) throw new Error('not taken');
    } catch { setNote(N.failedRetryFailed); } finally { setBusy(false); }
  };
  const dismiss = async () => {
    setBusy(true); setNote(null);
    try {
      await conn.call('attention.dismiss', { sessionId });
      usePhone.setState((s) => ({ attention: s.attention.filter((a) => !(a.sessionId === sessionId && a.kind === 'error')) }));
    } catch { setNote(N.failedDismissFailed); } finally { setBusy(false); }
  };
  return (
    <>
      {note ? <Notice role="alert" data-testid="failed-note">{note}</Notice> : null}
      <div className="actions actions-row">
        <Button variant="primary" data-testid="open" onClick={onOpen}>{N.open}</Button>
        <Button data-testid="failed-retry" disabled={!online || busy} onClick={() => void retry()}>{N.failedRetry}</Button>
        <Button variant="quiet" data-testid="failed-dismiss" disabled={!online || busy} onClick={() => void dismiss()}>{N.failedDismiss}</Button>
      </div>
    </>
  );
}

/** Ticket 1382: Continue on a chat a restart cut off. It sends the Mac's one restart note (at most once); it answers nothing for you. */
function RestartContinue({ sessionId, online }: { sessionId: string; online: boolean }) {
  const conn = useConn();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const run = () => {
    setBusy(true); setFailed(false);
    void conn.call('session.continueAfterRestart', { id: sessionId }).then(() => undefined, () => setFailed(true)).finally(() => setBusy(false));
  };
  return (
    <div className="actions actions-row">
      {failed ? <Notice>{N.restartFailed}</Notice> : null}
      <Button variant="primary" data-testid="restart-continue" disabled={!online || busy} onClick={run}>{N.restartContinue}</Button>
    </div>
  );
}

/** IDX-1185 PH-25: Later is a swipe to the right, not a third button. */
function SwipeLater({ children, onLater, show, ...rest }: { children: ReactNode; onLater: () => void; show: boolean } & HTMLAttributes<HTMLElement>) {
  const el = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  // A native listener, so a swipe is read from the same pointer events the card receives (including ones dispatched in tests).
  useEffect(() => {
    const node = el.current;
    if (!node) return undefined;
    let start: number | null = null;
    const down = (e: PointerEvent) => { start = e.clientX; };
    const up = (e: PointerEvent) => {
      if (show && start !== null && e.clientX - start >= 48) flushSync(() => setOpen(true));
      start = null;
    };
    const cancel = () => { start = null; };
    node.addEventListener('pointerdown', down);
    node.addEventListener('pointerup', up);
    node.addEventListener('pointercancel', cancel);
    return () => {
      node.removeEventListener('pointerdown', down);
      node.removeEventListener('pointerup', up);
      node.removeEventListener('pointercancel', cancel);
    };
  }, [show]);
  return (
    <article {...rest} ref={el}>
      {show && open ? <Button variant="quiet" data-testid="later" onClick={() => { setOpen(false); onLater(); }}>{PHONE_WORDS.buttons.later}</Button> : null}
      {children}
    </article>
  );
}

/** The most urgent waiting request first: serious, then medium, then a question or a plan, then low, then a chat that stopped; the oldest first inside each group. */
const URGENCY: Record<string, number> = { high: 0, medium: 1, unknown: 1, question: 2, plan: 2, low: 3 };
export function urgencyRank(row: NeedsYouRow, p: Permission | undefined): number {
  return row.item.kind === 'error' ? 4 : URGENCY[riskKind(p)] ?? 1;
}
export function byUrgency(rows: readonly NeedsYouRow[], waiting: Readonly<Record<string, Permission | undefined>>): NeedsYouRow[] {
  return [...rows].sort((a, b) => urgencyRank(a, waiting[a.session.id]) - urgencyRank(b, waiting[b.session.id]) || a.item.since - b.item.since);
}
