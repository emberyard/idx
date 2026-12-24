import { turnPrompt } from '@idx/protocol/passing-retry';
import { APPROVALS, SIDEBAR_COLUMN, stopIsRetryable } from '#config';
import { createContext, type PointerEvent as ReactPointerEvent, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { isLimitText } from '../accounts/limitText';
import { useAnswerFlow } from '../approval/useAnswerFlow';
import { cn } from '../lib/cn';
import { plainStop } from '../lib/plainError';
import { isChatStopped } from '../chat/stoppedAsk';
import { parseQuestions } from '../chat/toolSteps';
import { askText, needsKind, riskTier, singleQuestion } from '../inbox/inboxModel';
import type { Permission } from '../host/rpc';
import { useActions, useIdx } from '../store/context';
import { type WaitingChat } from '../store/needsYou';
import { useSessionActions } from '../store/sessionActions';
import { EMPTY_MESSAGES } from '../store/store';
import { lookOf } from '../ui/attentionVisual';
import { Button, type ButtonProps } from '../ui';
import { RowMark } from './marks';
import { waitReason, type WaitReason } from './nextUp';

/*
 * ticket 1757: the action line under a waiting chat (what it needs, and the buttons). It reads the one Needs you entry (store/needsYou.ts) and answers through the
 * same paths as the cards (useAnswerFlow, singleQuestion, dismissAttention, retryPrompt). Keeping a stray click from answering:
 *  - a press counts only APPROVALS.armMs after the line appeared or changed (mouse included), and only if the pointer ARRIVED after that (a button that slid under a resting pointer does nothing);
 *  - nothing here takes focus; the buttons are not Tab stops; 1 / 2 / 3 never answer from the sidebar;
 *  - High risk or held, a command cut by the width, an edit, several questions, a form or a plan are never answered here (Deny still works; Answer / Review plan open the chat). A line never offers a bare Open or Review: the row click already opens the chat.
 */
const A = SIDEBAR_COLUMN.action;
const C = A.copy;

/** The arming window and the pointer-arrival rule for a line whose content is `key` (a new key restarts both). */
function useArming(key: string) {
  const [, tick] = useState(0);
  const shownAt = useRef({ key, at: Date.now() });
  if (shownAt.current.key !== key) shownAt.current = { key, at: Date.now() };
  const arrivals = useRef(new Map<string, number>());
  useEffect(() => {
    const left = APPROVALS.armMs - (Date.now() - shownAt.current.at);
    if (left <= 0) return undefined;
    const t = setTimeout(() => tick((n) => n + 1), left + 20);
    return () => clearTimeout(t);
  }, [key]);
  const armed = Date.now() - shownAt.current.at >= APPROVALS.armMs;
  /** Wrap one button's press. A mouse press also needs the pointer to have arrived on that button after the line appeared. */
  const guard = useCallback((name: string, fn: (how: 'pointer' | 'key') => void) => ({
    onPointerEnter: (_e: ReactPointerEvent) => { arrivals.current.set(name, Date.now()); },
    onClick: (e: { detail: number }) => {
      if (Date.now() - shownAt.current.at < APPROVALS.armMs) return;
      if (e.detail > 0 && (arrivals.current.get(name) ?? 0) < shownAt.current.at) return;
      fn(e.detail === 0 ? 'key' : 'pointer');
    },
    tabIndex: -1,
  }), []);
  return { armed, guard, bar: armed ? null : <span aria-hidden data-testid="action-arming" className="arming-bar pointer-events-none absolute inset-x-0 -bottom-1 h-0.5 rounded-full bg-foreground/30" style={{ animationDuration: `${APPROVALS.armMs}ms` }} /> };
}

/** Why the chat waits (one word's id): the shape at the start of line 2 and its hover text. */
const ReasonCtx = createContext<WaitReason>('approve');

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

function Lead({ word, failed }: { word: string; failed: boolean }) {
  const look = lookOf({ state: 'needs_you', reason: failed ? 'error' : 'approve' });
  return <span data-action-lead className={cn('shrink-0 font-medium', look.text)}>{word}</span>;
}

/** The line itself: lead word, then the text; a command is mono and wraps to two lines, never cut. */
function Ask({ lead, failed, text, mono, onCut, children }: { lead: string; failed: boolean; text: string; mono?: boolean; onCut?: (cut: boolean) => void; children?: React.ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const reason = useContext(ReasonCtx);
  useEffect(() => {
    const el = ref.current;
    if (!el || !onCut) return undefined;
    const measure = () => onCut(el.scrollHeight > el.clientHeight + 1);
    measure();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [text, onCut]);
  return (
    <p data-action-ask className="type-caption min-w-0 flex-[1_1_9rem] whitespace-normal text-sidebar-foreground">
      <span data-action-mark className="-ms-6 me-2 inline-flex w-4 justify-center align-middle"><RowMark kind={failed ? 'failed' : 'needs'} label={SIDEBAR_COLUMN.nextUp.reason[reason]} reason={reason} title={SIDEBAR_COLUMN.nextUp.reason[reason]} /></span>
      <Lead word={lead} failed={failed} />{' '}
      <span ref={ref} data-action-text className={cn('line-clamp-2 inline text-sidebar-muted-foreground', mono && 'font-mono')}>{text}</span>
      {children}
    </p>
  );
}

/** ticket 1767: the actions sit on the reason line at its right when they fit, else wrap to one small line under it (the line is a wrapping flex row; the reason takes the spare room). */
function Buttons({ children }: { children: React.ReactNode }) {
  return <div data-action-buttons className="-ms-1.5 -my-0.5 flex shrink-0 items-center gap-0.5">{children}</div>;
}

/** One quiet text action: the row's text size or smaller, no fill at rest, a tint on hover; the safe or main one reads in the accent ink. Still a kit Button (focus, disabled, sizes), never a raw control. */
function Act({ primary = false, className, ...rest }: Omit<ButtonProps, 'variant' | 'size'> & { primary?: boolean }) {
  return <Button size="xs" variant="quiet" look="inline" className={cn('text-sidebar-muted-foreground hover:text-sidebar-foreground', primary && 'text-accent-text hover:text-accent-text', className)} {...rest} />;
}

/** The line's own wrapper: reason and actions on one wrapping row, positioned for the arming bar. */
const LINE = 'relative flex flex-wrap items-baseline gap-x-2 gap-y-0.5';

/** Allow / Deny (and Review) for one tool request, through the card's own flow. */
function ToolLine({ permission, edit, wait }: { permission: Permission; edit: boolean; wait: WaitingChat }) {
  const flow = useAnswerFlow(permission, 'sidebar');
  const tier = riskTier(permission);
  const command = oneLine(askText(permission));
  const [cut, setCut] = useState(false);
  const tooLong = command.length > A.maxCommandChars;
  const wholeVisible = !cut && !tooLong && !edit;
  const canAllow = (tier === 'low' || tier === 'medium') && wholeVisible && permission.held === undefined;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (flow.state !== 'undo') return undefined;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [flow.state]);
  const arming = useArming(`${permission.id}|${flow.state}|${command}|${canAllow}`);
  const press = (d: 'allow' | 'deny') => (how: 'pointer' | 'key') => flow.press(d, undefined, how);
  const failed = flow.state === 'failed';
  const reason = wait.requests[0]?.risk?.reason ?? null;
  let body: React.ReactNode;
  if (flow.state === 'undo') {
    body = (
      <>
        <Ask lead={C.allowing(flow.secondsLeft(now))} failed={false} text={command} mono />
        <Buttons>
          <Act primary data-testid="action-undo" {...arming.guard('undo', () => flow.undo())}>{C.undo}</Act>
          <Act data-testid="action-run-now" {...arming.guard('now', () => flow.sendNow())}>{C.runNow}</Act>
        </Buttons>
      </>
    );
  } else if (flow.state === 'confirm') {
    body = (
      <>
        <Ask lead={C.allow} failed={false} text={`${command}?${reason ? ` ${reason}` : ''}`} mono={false} />
        <Buttons>
          <Act primary data-testid="action-allow" {...arming.guard('allow', press('allow'))}>{C.allow}</Act>
          <Act data-testid="action-cancel" {...arming.guard('cancel', () => flow.cancel())}>{C.cancel}</Act>
        </Buttons>
      </>
    );
  } else if (flow.state === 'sent') {
    body = <Ask lead={C.sent} failed={false} text={command} mono />;
  } else {
    const lead = edit ? C.wantsEdit : C.wants;
    const held = tier === 'high' || permission.held !== undefined;
    body = (
      <>
        <Ask lead={lead} failed={false} text={`${command}${held ? ` · ${permission.held !== undefined ? C.held : C.highRisk}` : ''}`} mono onCut={setCut} />
        {failed && flow.error ? <p data-action-error className="type-caption basis-full text-danger-text">{flow.error}</p> : null}
        <Buttons>
          {canAllow ? <Act primary data-testid="action-allow" {...arming.guard('allow', press('allow'))}>{C.allow}</Act> : null}
          <Act data-testid="action-deny" {...arming.guard('deny', press('deny'))}>{C.deny}</Act>
        </Buttons>
      </>
    );
  }
  return <div data-action-line data-action-kind={edit ? 'edit' : 'tool'} data-action-risk={tier} data-action-state={flow.state} className={LINE}>{body}{arming.bar}</div>;
}

/** One question with a few short choices: the choices are the buttons. */
function ChoiceLine({ permission }: { permission: Permission }) {
  const actions = useActions();
  const q = singleQuestion(permission);
  const arming = useArming(`${permission.id}|choice`);
  const sent = useRef(false);
  if (!q) return null;
  const pick = (label: string) => {
    if (sent.current) return;
    sent.current = true;
    // Freed again when the call ends: after a failed send the buttons must work (a sent answer takes the line away).
    void actions.answerPermission(permission.sessionId, permission.id, 'allow', { answers: { [q.question]: label }, via: 'sidebar' }).finally(() => { sent.current = false; });
  };
  return (
    <div data-action-line data-action-kind="question" className={LINE}>
      <Ask lead={C.asks} failed={false} text={oneLine(q.question)} />
      <Buttons>
        {q.options.map((o, i) => (
          <Act key={o.label} data-testid="action-choice" {...arming.guard(`c${i}`, () => pick(o.label))}>{o.label}</Act>
        ))}
      </Buttons>
      {arming.bar}
    </div>
  );
}

/** A line that only opens the chat (several questions, a form, a plan, a stopped chat, a terminal prompt). */
function OpenLine({ lead, text, button, failed = false, kind, open, children }: { lead: string; text: string; button?: string; failed?: boolean; kind: string; open(): void; children?: React.ReactNode }) {
  const arming = useArming(`${kind}|${text}`);
  return (
    <div data-action-line data-action-kind={kind} className={LINE}>
      <Ask lead={lead} failed={failed} text={text} />
      {button !== undefined || children ? (
        <Buttons>
          {button !== undefined ? <Act primary data-testid="action-open" {...arming.guard('open', () => open())}>{button}</Act> : null}
          {children}
        </Buttons>
      ) : null}
      {arming.bar}
    </div>
  );
}

function FailedLine({ wait }: { wait: WaitingChat }) {
  const actions = useActions();
  const sa = useSessionActions();
  const sessionId = wait.sessionId;
  const lastError = wait.session.lastError ?? '';
  const lastPromptId = useIdx((s) => turnPrompt(s.messages[sessionId] ?? EMPTY_MESSAGES)?.id ?? null);
  const text = oneLine(wait.attention?.summary ?? plainStop(lastError)) || C.failed;
  const retryable = lastError !== '' && !isLimitText(lastError) && stopIsRetryable(lastError);
  const limit = isLimitText(lastError);
  const arming = useArming(`error|${text}|${retryable}`);
  const retry = () => { if (lastPromptId) void sa.retryPrompt(sessionId, lastPromptId); else void actions.retrySession(); };
  return (
    <div data-action-line data-action-kind="error" className={LINE}>
      <Ask lead={C.failed} failed text={text} />
      <Buttons>
        {retryable ? <Act primary data-testid="action-retry" {...arming.guard('retry', () => retry())}>{C.retry}</Act> : null}
        {limit ? null : <Act data-testid="action-dismiss" {...arming.guard('dismiss', () => void actions.dismissAttention(sessionId))}>{C.dismiss}</Act>}
      </Buttons>
      {arming.bar}
    </div>
  );
}

export function ActionLine({ wait, nested, under = false }: { wait: WaitingChat; nested: boolean; /** ticket 1894: the row hangs under a chat, one 16 px step inside its list. */ under?: boolean }) {
  const actions = useActions();
  const stopped = useIdx((s) => isChatStopped(s, wait.sessionId));
  const open = useCallback(() => void actions.openChat(wait.projectId, wait.sessionId), [actions, wait.projectId, wait.sessionId]);
  const kind = useMemo(() => needsKind(wait, new Set<string>()), [wait]);
  const p = wait.requests[0];
  // The block starts at the title's left edge (`--ps`); the guide line hangs from the status mark, which sits under the agent mark.
  const level = under ? '[--ps:3rem]' : nested ? '[--ps:calc(var(--spacing-tree-indent)*2+2rem)]' : '[--ps:calc(var(--spacing-tree-indent)+2rem)]';
  let line: React.ReactNode;
  if (stopped && kind !== 'error') line = <OpenLine lead={C.asks} text={C.stopped} kind="stopped" open={open} />;
  else if ((kind === 'tool' || kind === 'edit') && p) line = <ToolLine key={p.id} permission={p} edit={kind === 'edit'} wait={wait} />;
  else if (kind === 'question' && p) {
    const q = singleQuestion(p);
    const short = q !== null && q.options.length > 0 && q.options.length <= A.maxChoices && q.options.every((o) => o.label.length <= A.maxChoiceChars);
    line = short ? <ChoiceLine key={p.id} permission={p} /> : <OpenLine lead={C.asks} text={oneLine(q?.question ?? '')} button={C.answer} kind="question-open" open={open} />;
  } else if (kind === 'questions' && p) line = <OpenLine lead={C.asks} text={C.asksMany(parseQuestions(p.input).length)} button={C.answer} kind="questions" open={open} />;
  else if (kind === 'plan' && p) {
    const plan = typeof (p.input as { plan?: unknown } | null)?.plan === 'string' ? (p.input as { plan: string }).plan.split('\n').find((l) => l.trim() !== '') ?? '' : '';
    line = <OpenLine lead={C.planReady} text={oneLine(plan.replace(/^#+\s*/, ''))} button={C.reviewPlan} kind="plan" open={open} />;
  } else if (kind === 'form' && p) line = <OpenLine lead={C.asks} text={oneLine(p.title ?? p.elicitation?.message ?? '')} button={C.answer} kind="form" open={open} />;
  else if (kind === 'error') line = <FailedLine wait={wait} />;
  else line = <OpenLine lead={C.asks} text={kind === 'terminal' ? C.terminal : C.loading} kind={kind} open={open} />;
  return <ReasonCtx.Provider value={waitReason(wait.cause, wait.requests)}><div data-action-block className={cn('relative ps-(--ps) pe-2 pb-2', level)}><span aria-hidden data-action-guide className="pointer-events-none absolute start-[calc(var(--ps)-1rem)] top-5 bottom-2 w-px bg-overlay-selected" />{line}</div></ReasonCtx.Provider>;
}
