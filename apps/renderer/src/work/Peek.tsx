import { WORK_COLUMN } from '@idx/protocol/config-work-column';
import { REFUSAL, RENDERER, STOP_ERROR } from '#config';
import { type FocusEvent, type PointerEvent, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { parseExpectation } from '@idx/protocol/measured';
import { isFailureText } from '@idx/protocol/passing-retry';
import { spokenSummary } from '@idx/protocol/spoken';
import type { Message } from '../host/rpc';
import { useNow } from '../lib/useNow';
import { formatElapsed } from '../lib/format';
import { liveStepOf } from '../inbox/liveStep';
import { useWorkingMessages } from '../inbox/useWorkingMessages';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { isQuickChat, projectLabel, sessionLabel } from '../store/selectors';
import { Button, Input, Popover, Tooltip } from '../ui';
import { toast } from '../ui/Toast';
import { plainStop } from '../lib/plainError';
import { useOtherModel } from '../chat/otherModel';
import { ContinueButton, useRetry, useTurn } from '../chat/StopErrorCard';
import { useAnswerResult, Verdict } from '../chat/VerdictRows';
import { markGood } from './review';
import { useHoldColumn } from './standing';

const P = WORK_COLUMN.peek;
const C = WORK_COLUMN.copy.peek;

export interface PeekTarget { sessionId: string; projectId: string; kind: 'review' | 'working' | 'failed'; startedAt: number }

/**
 * ticket 1903: a look at a row without leaving the chat in front. It opens after the pointer rests on a row, moves at once to the next row while it is open, and
 * closes when the pointer leaves both; words typed in it hold it open. It never takes the focus by itself.
 */
export function usePeek(): {
  target: PeekTarget | null; anchor: RefObject<HTMLElement | null>; hold: RefObject<boolean>; close(): void; stay(): void; leave(): void;
  row(t: PeekTarget): { onPointerEnter(e: PointerEvent<HTMLElement>): void; onPointerLeave(): void; onPointerDown(): void; onFocus(e: FocusEvent<HTMLElement>): void };
} {
  const [target, setTarget] = useState<PeekTarget | null>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const timer = useRef(0);
  const hold = useRef(false);
  const open = useRef(false);
  open.current = target !== null;
  const stay = useCallback(() => window.clearTimeout(timer.current), []);
  const close = useCallback(() => { window.clearTimeout(timer.current); hold.current = false; setTarget(null); }, []);
  const leave = useCallback(() => { window.clearTimeout(timer.current); if (!hold.current) timer.current = window.setTimeout(() => { if (!hold.current) setTarget(null); }, P.closeMs); }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const show = (t: PeekTarget, el: HTMLElement, ms: number): void => {
    window.clearTimeout(timer.current);
    if (hold.current) return;
    timer.current = window.setTimeout(() => { anchor.current = el.querySelector<HTMLElement>('[data-peek-anchor]') ?? el; setTarget(t); }, ms);
  };
  return {
    target, anchor, hold, close, stay, leave,
    row: (t) => ({
      onPointerEnter: (e) => { if (e.pointerType === 'mouse' && e.buttons === 0) show(t, e.currentTarget, open.current ? P.switchMs : P.openMs); },
      onPointerLeave: leave,
      onPointerDown: close,
      onFocus: (e) => { if (e.target.matches(':focus-visible')) show(t, e.currentTarget, P.openMs); },
    }),
  };
}

export function Peek({ peek }: { peek: ReturnType<typeof usePeek> }) {
  const { target, anchor, close, stay, leave } = peek;
  const session = useIdx((s) => (target ? s.sessions[target.sessionId] : undefined));
  const title = session ? sessionLabel(session) : '';
  const open = target !== null && session !== undefined && !session.archived;
  return (
    <Popover open={open} onOpenChange={(o) => { if (!o) close(); }} anchorRef={anchor} label={C.label(title)} focus="stay" className="w-96">
      <div data-testid="work-peek" data-session={target?.sessionId} onPointerEnter={stay} onPointerLeave={leave} className="flex flex-col gap-2 p-3">
        {open ? <Body key={`${target.sessionId}:${target.kind}`} target={target} title={title} peek={peek} /> : null}
      </div>
    </Popover>
  );
}

function Body({ target, title, peek }: { target: PeekTarget; title: string; peek: ReturnType<typeof usePeek> }) {
  const actions = useActions();
  const { sessionId, projectId, kind } = target;
  const where = useIdx((s) => { const p = s.projects[projectId]; return p && !isQuickChat(p) ? projectLabel(p) : ''; });
  const now = useNow(RENDERER.clockTickMs);
  const review = kind === 'review';
  const openIt = (): void => { peek.close(); if (review) actions.reviewOpen(projectId, sessionId); else void actions.openChat(projectId, sessionId); };
  const files = (messageId: string | null): void => {
    peek.close();
    void actions.openChat(projectId, sessionId).then(() => { if (messageId) actions.openDiff({ sessionId, messageId }); });
  };
  const good = (): void => {
    peek.close();
    markGood(actions, sessionId);
  };
  return (
    <>
      <div className="flex min-w-0 items-baseline gap-2">
        <h3 className="type-ui font-semibold line-clamp-2 min-w-0 flex-1 break-words">{title}</h3>
        <span className="shrink-0 type-meta tabular-nums text-muted-foreground">{[where, kind !== 'working' ? '' : formatElapsed(Math.max(0, now - target.startedAt))].filter(Boolean).join(' \u00b7 ')}</span>
      </div>
      {review ? <Finished sessionId={sessionId} startedAt={target.startedAt} onFiles={files} /> : kind === 'failed' ? <Failed sessionId={sessionId} title={title} /> : <Running sessionId={sessionId} title={title} now={now} />}
      <Reply sessionId={sessionId} title={title} placeholder={review ? C.replyReview : kind === 'failed' ? C.replyFailed : C.replyWorking} review={review} peek={peek} />
      <div className="flex justify-end gap-1">
        <Button size="sm" variant="quiet" data-testid="work-peek-open" onClick={openIt}>{C.open}</Button>
        {kind === 'failed' ? <FailedActions sessionId={sessionId} close={peek.close} /> : null}
        {review ? <Tooltip label={C.goodHelp}><Button size="sm" variant="secondary" data-testid="work-peek-good" onClick={good}>{C.good}</Button></Tooltip> : null}
      </div>
    </>
  );
}

/** The answer's own first sentences, then its files, checks and what it did not do. Rules only, from the stored rows. */
function Finished({ sessionId, startedAt, onFiles }: { sessionId: string; startedAt: number; onFiles(summaryId: string | null): void }) {
  const { loaded, result } = useAnswerResult(sessionId, String(startedAt));
  if (!loaded) return <p className="type-ui text-muted-foreground">{C.loading}</p>;
  const said = result?.detail?.happened.join(' ') || result?.spokenSummary;
  const question = result?.detail?.question;
  return (
    <>
      <p data-peek-said className="type-ui line-clamp-6 break-words text-foreground">{said || C.noAnswer}</p>
      {question ? <p data-peek-question className="type-ui break-words text-foreground"><span className="text-muted-foreground">{C.asks}: </span>{question}</p> : null}
      <div className="-mx-2 type-meta empty:hidden"><Verdict r={result} onFiles={() => onFiles(result?.summaryId ?? null)} /></div>
    </>
  );
}

/** The request, unless it is word for word the name of the chat above it. */
function Asked({ text, title }: { text: string; title: string }) {
  const plain = (t: string): string => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (!text || plain(text) === plain(title)) return null;
  return <p className="type-ui line-clamp-3 break-words text-foreground"><span className="text-muted-foreground">{C.asked}: </span>{text}</p>;
}

function Running({ sessionId, title, now }: { sessionId: string; title: string; now: number }) {
  const store = useIdxStore();
  useWorkingMessages([sessionId]);
  const step = liveStepOf(store.getState(), sessionId, now);
  const list = useIdx((s) => s.messages[sessionId]);
  const facts = useMemo(() => runningFacts(list ?? []), [list]);
  const figures = [facts.steps > 0 ? C.steps(facts.steps) : '', facts.expected ? C.expected(facts.expected) : ''].filter(Boolean).join(' \u00b7 ');
  return (
    <>
      <Asked text={facts.asked} title={title} />
      {facts.said ? <p data-peek-last className="type-ui line-clamp-4 break-words text-foreground"><span className="text-muted-foreground">{C.lastSaid}: </span>{facts.said}</p> : null}
      <p data-peek-step className="type-meta line-clamp-2 break-words tabular-nums text-muted-foreground">{[step ?? WORK_COLUMN.copy.working, figures].filter(Boolean).join(' \u00b7 ')}</p>
    </>
  );
}

/** Why it stopped, in the words its own card uses, what was asked and the last thing it said. */
function Failed({ sessionId, title }: { sessionId: string; title: string }) {
  useWorkingMessages([sessionId]);
  const reason = useIdx((s) => plainStop(s.sessions[sessionId]?.lastError ?? ''));
  const list = useIdx((s) => s.messages[sessionId]);
  const facts = useMemo(() => runningFacts(list ?? []), [list]);
  return (
    <>
      <p data-peek-reason className="type-ui line-clamp-5 break-words text-danger-text">{reason || C.stopped}</p>
      <Asked text={facts.asked} title={title} />
      {facts.said ? <p className="type-ui line-clamp-3 break-words text-foreground"><span className="text-muted-foreground">{C.lastSaid}: </span>{facts.said}</p> : null}
    </>
  );
}

/** The ways on, as on the chat's own card: another model where this one refused or cannot go on, Continue where the turn had already done something, else the whole message again. */
function FailedActions({ sessionId, close }: { sessionId: string; close(): void }) {
  const actions = useActions();
  const ready = useIdx((s) => s.messagesLoad[sessionId]?.status === 'ready');
  const { lastPromptId, worked } = useTurn(sessionId);
  const { retry, busy } = useRetry(sessionId, lastPromptId);
  const other = useOtherModel(sessionId, { lastPromptId, worked });
  return (
    <>
      <Button size="sm" variant="quiet" data-testid="work-peek-aside" onClick={() => { close(); void actions.dismissAttention(sessionId); }}>{C.putAside}</Button>
      {!ready ? null : other.why ? <Tooltip label={other.carriesOn ? REFUSAL.chooseModelHintWorked : REFUSAL.chooseModelHint}><Button size="sm" variant="primary" data-testid="work-peek-other-model" onClick={() => { close(); other.open(); }}>{REFUSAL.chooseModel}</Button></Tooltip> : worked ? <ContinueButton sessionId={sessionId} variant="primary" /> : !lastPromptId ? null : <Button size="sm" variant="primary" data-testid="work-peek-retry" disabled={busy} aria-busy={busy} onClick={retry}>{STOP_ERROR.retry}</Button>}
    </>
  );
}

/** Where a running chat stands, from its own rows: what was asked, the last thing it said, its steps so far and the time it expected to need. Pure. */
export function runningFacts(list: readonly Message[]): { asked: string; said: string; steps: number; expected: string | null } {
  let said = '';
  let steps = 0;
  let expected: string | null = null;
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i]!;
    if (m.queued || m.paused !== undefined) continue; // not read by the agent yet: the running turn answers the one before it
    const text = m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();
    if (m.role === 'user' && text) return { asked: text, said, steps, expected };
    if (m.role !== 'assistant') continue;
    steps += m.parts.filter((p) => p.type === 'tool_use').length;
    if (!text || isFailureText(text)) continue;
    if (!said) said = spokenSummary(text) ?? '';
    expected = parseExpectation(text)?.label ?? expected;
  }
  return { asked: '', said, steps, expected };
}

/** One line to that chat, sent as the person (the same `session.send` as its own message box); it works on while you stay where you are. */
function Reply({ sessionId, title, placeholder, review, peek }: { sessionId: string; title: string; placeholder: string; review: boolean; peek: ReturnType<typeof usePeek> }) {
  const client = useClient();
  const store = useIdxStore();
  const actions = useActions();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const { hold, close } = peek;
  useHoldColumn(text.trim() !== ''); // the look hangs on its row: a row that moved away took the words with it
  const type = (v: string): void => { hold.current = v.trim() !== ''; setText(v); };
  const send = (): void => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    const mark = (): number | undefined => store.getState().attention.find((a) => a.sessionId === sessionId && a.kind === 'done')?.since;
    const seen = mark();
    client.call('session.send', { sessionId, text: t, attachments: [] }).then(
      // Only the result that was looked at leaves the list: a quick answer to this very line may already be a new one.
      () => { if (review && mark() === seen) void actions.dismissAttention(sessionId); close(); toast({ title: C.sent(title) }); },
      () => { setBusy(false); toast({ title: C.notSent, tone: 'error' }); },
    );
  };
  return (
    <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); send(); }}>
      <Input size="sm" className="min-w-0 flex-1" value={text} data-testid="work-peek-reply" onChange={(e) => type(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
      {text.trim() !== '' ? <Button type="submit" size="sm" variant="primary" disabled={busy}>{C.send}</Button> : null}
    </form>
  );
}
