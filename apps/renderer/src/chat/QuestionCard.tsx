import { PERMISSION_ANSWER, STOPPED_ASK, WORDS } from '#config';
import { APPROVAL_CARD, APPROVAL_FLOW, QUESTION_STEPS } from '@idx/protocol/config-approval-card';
import { useEffect, useId, useRef, useState } from 'react';
import { CircleHelp } from 'lucide-react';
import { cn } from '../lib/cn';
import type { Permission, PermissionAnswerExtra, PermissionDecision } from '../host/rpc';
import { useActions } from '../store/context';
import { Badge, Button, Input, Kbd, Tooltip } from '../ui';
import { CardFrame, CardKind } from '../approval/CardFrame';
import { focusBoxOf, takeWords, useAnswerInBox, useBoxHasWords } from './boxWords';
import { type Question, parseQuestions } from './toolSteps';
import { loadAnswerDraft, type Picked, questionDraftId, saveAnswerDraft } from '../store/answerDrafts';
import { hasTyped, typedId } from '../store/typedDrafts';
import { useStoppedChat } from './stoppedAsk';
import { focusCardIfIdle, focusIsIdle, guardKeyboard, useArmed } from './cardFocus';
import { isTypingPlace } from '../ui/focusPolicy';
import { useOnBox } from './questionDock';
import { useAgentName, ReasonBox, denyMessage, StoppedNote, useCardKeys } from '../approval/parts';

/*
 * ticket 1582, 2032: the agent's question, on the same card as a request. It asks ONE question at a time ("Question 2 of 4" with progress dots, Back and
 * Next), then a review step that lists every answer with an Edit link; the answers are sent only from there. A request with one question has no steps.
 * One row per answer: its number, its label, what it means. A filled number is an answer the person gave, never one the card chose. "Other" is typed in the
 * message box: words typed there with nothing picked are the answer too, and Return in the box gives it. Only a card with no box under it has a
 * field of its own. Keys follow the standing rule (ticket 384): number keys and Enter act only when nothing else has focus and not in the first
 * APPROVALS.armMs; the card never moves focus off the message box.
 */

/** A row is a radio or checkbox that takes Enter and Space itself, so the window's Enter (answer) does not also fire. */
const rowKey = (act: () => void) => (e: { key: string; preventDefault: () => void; stopPropagation: () => void; target: unknown; currentTarget: unknown }) => {
  if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault(); e.stopPropagation(); act();
};
const EMPTY_PICK: Picked = { labels: [], other: false, otherText: '' };
const answered = (p: Picked): boolean => p.labels.length > 0 || (p.other && p.otherText.trim() !== '');

/** AskUserQuestion answers: question text → label (single), labels (multi); "Other" contributes the typed text. */
export function questionAnswers(qs: readonly Question[], picks: readonly Picked[]): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  qs.forEach((q, i) => {
    const p = picks[i] ?? EMPTY_PICK;
    const values = [...p.labels, ...(p.other && p.otherText.trim() ? [p.otherText.trim()] : [])];
    if (values.length === 0) return;
    out[q.question] = q.multiSelect ? values : values[0]!;
  });
  return out;
}

/** The label shown for an option: the "(Recommended)" ending becomes a tag, the label sent back is unchanged. */
export const shownLabel = (label: string): string => label.replace(QUESTION_STEPS.recommendedSuffix, '').trim() || label;
/** The index of the recommended option of a question (its label ends with "(Recommended)", or the request marks it), else -1. */
export function recommendedIndex(q: Question): number {
  return q.options.findIndex((o) => o.recommended === true || QUESTION_STEPS.recommendedSuffix.test(o.label));
}
/** What a person sees for a pick, in words (the review step). */
function pickText(p: Picked): string {
  const typed = p.other && p.otherText.trim() ? [p.otherText.trim()] : [];
  return [...p.labels.map(shownLabel), ...typed].join(', ');
}
const firstOpen = (qs: readonly Question[], picks: readonly Picked[]): number => {
  const i = qs.findIndex((_, k) => !answered(picks[k] ?? EMPTY_PICK));
  return i < 0 ? (qs.length > 1 ? qs.length : 0) : i;
};

export function QuestionCard({ permission, active, enter }: { permission: Permission; active: boolean; enter: boolean }) {
  const actions = useActions();
  const answer = (d: PermissionDecision, extra?: PermissionAnswerExtra, sent?: () => void) => void actions.answerPermission(permission.sessionId, permission.id, d, extra).then((delivered) => { if (delivered) sent?.(); });
  const agent = useAgentName(permission.sessionId);
  const qs = parseQuestions(permission.input);
  const total = qs.length;
  // ticket 371: what you chose is kept (per request) until it is sent, so a stopped chat's card still has it after a restart.
  // The permission id and the question text are both keys: a restore that mints a new id still finds the choice, and a first
  // paint with no questions yet must not delete the draft (an empty list would, because nothing is picked).
  const draftIds = [permission.id, questionDraftId(permission.sessionId, qs.map((q) => q.question))];
  const restored = draftIds.map((id) => loadAnswerDraft(id, total)).find((d) => d !== null);
  const [picks, setPicks] = useState<Picked[]>(() => restored ?? qs.map(() => EMPTY_PICK));
  // step 0..total-1 = a question; step === total (with several questions) = the review. A restored card opens where the answers stop.
  const [step, setStep] = useState(() => (restored ? firstOpen(qs, restored) : 0));
  useEffect(() => {
    if (total === 0) return;
    const saved = draftIds.map((id) => loadAnswerDraft(id, total)).find((d) => d !== null);
    if (saved && picks.every((p) => !answered(p))) { setPicks(saved); setStep(firstOpen(qs, saved)); }
  }, [permission.id, total]);
  useEffect(() => {
    if (total === 0 || picks.length !== total) return;
    for (const id of draftIds) saveAnswerDraft(id, picks);
  }, [permission.id, picks, total]);
  const { stopped, resuming } = useStoppedChat(permission.sessionId);
  // ticket 1813: the highlighted row of each question (arrow keys move it). Default: the chosen row, else the recommended one, else the first.
  const [hi, setHi] = useState<Record<number, number>>({});
  const onBox = useOnBox();
  const boxWords = useBoxHasWords(permission.sessionId, onBox);
  const [reason, setReason] = useState(() => hasTyped(typedId.why(permission.id)));
  const [missing, setMissing] = useState(false);
  const otherRef = useRef<HTMLInputElement | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const groupId = useId();
  const review = total > 1 && step >= total;
  const qi = Math.min(step, Math.max(total - 1, 0));
  const q = qs[qi];
  const p = picks[qi] ?? EMPTY_PICK;
  // The question whose rows the person walks with the arrows: the marked row is the answer then, not words left in the box, until they type again.
  const [walked, setWalked] = useState<number | null>(null);
  useEffect(() => {
    if (walked === null) return undefined;
    const typing = (e: FocusEvent): void => { if (isTypingPlace(e.target as Element | null)) setWalked(null); };
    document.addEventListener('focusin', typing);
    return () => document.removeEventListener('focusin', typing);
  }, [walked]);
  // Words in the message box are this question's answer when nothing else is picked for it, or beside the ticks once Other is.
  const fromBox = boxWords && !review && (p.other || (p.labels.length === 0 && walked !== qi));
  const complete = total > 0 && qs.every((_, i) => answered(picks[i] ?? EMPTY_PICK) || (i === qi && fromBox));
  const lastStep = total <= 1;
  const rows = q ? q.options.length + 1 : 0;
  const hiIndex = !q ? 0 : Math.min(hi[qi] ?? (p.labels[0] !== undefined ? Math.max(0, q.options.findIndex((o) => o.label === p.labels[0])) : p.other ? q.options.length : Math.max(0, recommendedIndex(q))), rows - 1);

  const filled = (i: number): boolean => (!q ? false : i === q.options.length ? p.other || fromBox : p.labels.includes(q.options[i]!.label));
  // The row Enter would take; with the words in the box as the answer there is none.
  const atRow = (i: number): boolean => i === hiIndex && !filled(i) && !fromBox;
  // Questions whose last tick the person took away: nothing stands in for it, Enter asks for an answer too.
  const unticked = useRef(new Set<number>());

  const update = (i: number, f: (x: Picked) => Picked) => { setMissing(false); setPicks((ps) => ps.map((x, k) => (k === i ? f(x) : x))); };
  const go = (n: number) => { setMissing(false); setWalked(null); setStep(Math.max(0, Math.min(n, total > 1 ? total : 0))); };
  // After a step changes, focus stays where the person had it: the card only takes it when nothing has it (never from the message box).
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (focusIsIdle()) focusCardIfIdle(rootRef.current);
  }, [step]);

  const pick = (i: number, label: string) => {
    const question = qs[i];
    if (!question) return;
    setHi((h) => ({ ...h, [i]: Math.max(0, question.options.findIndex((o) => o.label === label)) }));
    if ((picks[i] ?? EMPTY_PICK).labels.includes(label)) unticked.current.add(i); else unticked.current.delete(i);
    if (question.multiSelect) update(i, (x) => ({ ...x, labels: x.labels.includes(label) ? x.labels.filter((l) => l !== label) : [...x.labels, label] }));
    else update(i, (x) => ({ ...x, labels: [label], other: false }));
  };
  /** Toggle "Other" (multi-select) or choose it (single); only checking it moves focus into its text field. */
  const pickOther = (i: number, focusField = true) => {
    const question = qs[i];
    const x = picks[i] ?? EMPTY_PICK;
    if (!question) return;
    const checking = !question.multiSelect || !x.other;
    setHi((h) => ({ ...h, [i]: question.options.length }));
    update(i, (y) => (question.multiSelect ? { ...y, other: !y.other } : { ...y, labels: [], other: true }));
    if (checking && focusField) requestAnimationFrame(() => { if (onBox) focusBoxOf(permission.sessionId); else otherRef.current?.focus(); });
  };
  const submit = (withPicks: readonly Picked[] = picks, sent?: () => void) => {
    if (resuming) return;
    if (qs.length > 0 && qs.every((_, i) => answered(withPicks[i] ?? EMPTY_PICK))) { answer('allow', { answers: questionAnswers(qs, withPicks) }, sent); return; }
    setMissing(true);
    go(firstOpen(qs, withPicks));
  };
  /** Next (or Send on a single question). `byKey`: Enter with nothing chosen picks the highlighted row and goes on. */
  const advance = (byKey: boolean) => {
    if (resuming) return;
    if (review) { submit(); return; }
    if (!q) return;
    let now: readonly Picked[] = picks;
    const w = fromBox ? takeWords(permission.sessionId) : null;
    if (w) {
      now = picks.map((x, k) => (k === qi ? { labels: q.multiSelect ? x.labels : [], other: true, otherText: w.text } : x));
      setPicks([...now]);
    } else if (!answered(p)) {
      // Enter answers with the highlighted row; the button never chooses for the person. The "Other" row asks for its text instead.
      const r = p.other ? q.options.length : byKey && !(q.multiSelect && unticked.current.has(qi)) ? hiIndex : -1;
      if (r < 0) { setMissing(true); return; }
      if (r >= q.options.length) { if (!p.other) pickOther(qi); else if (onBox) focusBoxOf(permission.sessionId); setMissing(true); return; }
      now = picks.map((x, k) => (k === qi ? { ...x, labels: [q.options[r]!.label], other: false } : x));
      setPicks([...now]);
    }
    if (lastStep) { submit(now, w?.sent); return; }
    // The words are kept with this question now (the review step shows them), so the box is free for the next one.
    w?.sent();
    go(step + 1);
  };

  const armed = useArmed(permission.id);
  useEffect(() => { if (active) focusCardIfIdle(rootRef.current); }, [active, permission.id]);
  const move = (d: 1 | -1) => { if (!q) return; focusCardIfIdle(rootRef.current); setWalked(qi); setHi((h) => ({ ...h, [qi]: (hiIndex + d + rows) % rows })); };
  useCardKeys(active, permission.id, (e) => {
    if (e.key === 'Enter') {
      // A focused button does its own click; holding the key must not run through the steps.
      if (e.repeat || e.target instanceof HTMLButtonElement || e.target instanceof HTMLAnchorElement || total === 0) return false;
      // The row Enter would take is marked only while the keyboard is on the card: the first press brings it here, so nothing goes that was not on screen.
      if (!review && !fromBox && !answered(p) && !rootRef.current?.contains(document.activeElement)) { focusCardIfIdle(rootRef.current); return true; }
      advance(true);
      return true;
    }
    if (e.key === 'Escape') { if (reason) return false; setReason(true); return true; }
    if (review || !q) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { move(e.key === 'ArrowDown' ? 1 : -1); return true; }
    if (e.key === ' ' && q.multiSelect && !(e.target instanceof HTMLButtonElement)) { if (hiIndex >= q.options.length) pickOther(qi); else pick(qi, q.options[hiIndex]!.label); return true; }
    const n = Number(e.key);
    if (Number.isInteger(n) && n >= 1 && n <= q.options.length) { pick(qi, q.options[n - 1]!.label); return true; }
    if (Number.isInteger(n) && n === q.options.length + 1) { pickOther(qi); return true; }
    return false;
  }, [permission.id, step, picks, total, hiIndex, reason]);
  // The highlighted row stays in view when the list scrolls.
  useEffect(() => {
    const el = rootRef.current?.querySelector<HTMLElement>('[data-at="true"]');
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
  }, [hiIndex, qi]);

  const submitLabel = stopped
    ? (resuming ? STOPPED_ASK.copy.resuming : total > 1 ? STOPPED_ASK.copy.sendAnswers : STOPPED_ASK.copy.sendAnswer)
    : total > 1 ? WORDS.box.sendAnswers : WORDS.box.sendAnswer;
  const showsSubmit = review || lastStep;
  const C = QUESTION_STEPS.copy;
  useAnswerInBox(permission.sessionId, onBox && active, { label: showsSubmit ? submitLabel : C.next, own: p.other && !review, after: review || !(p.other || fromBox) }, () => { if (armed()) advance(false); });
  // ticket 1899: the keys are the hover text of Next / Submit, not a line of the card.
  const keysHint = [q?.multiSelect ? C.hintKeysMulti : C.hintKeys, onBox ? C.hintType : ''].filter(Boolean).join(' · ');
  const dots = total > 1 ? (
    <span data-testid="question-dots" aria-hidden className="inline-flex items-center gap-1.5">
      {Array.from({ length: total + 1 }, (_, i) => (
        <span key={i} data-dot={i === step ? 'current' : i < step ? 'done' : 'todo'} className={cn('size-1.5 rounded-full', i === step ? 'bg-foreground' : i < step ? 'bg-muted-foreground' : 'bg-border')} />
      ))}
    </span>
  ) : null;

  const kind = review || total <= 1 ? C.dockLabel : C.stepOf(step + 1, total);
  return (
    <CardFrame ref={rootRef} tier="ask" aria-label={C.dockLabel} data-permission-card={permission.sessionId} data-question-card enter={enter}>
      <header className="flex min-w-0 shrink-0 flex-col gap-2">
        <CardKind who={APPROVAL_CARD.copy.asker(agent, permission.worker)} count={dots}>
          <span data-card-kind className="request-kind inline-flex items-center gap-2 text-attn-text"><CircleHelp aria-hidden className="size-icon-status shrink-0" />{stopped ? `${STOPPED_ASK.copy.title} · ` : ''}<span data-testid={total > 1 ? 'question-count' : undefined}>{kind}</span></span>
        </CardKind>
        {review ? <h3 data-headline className="type-verb min-w-0 text-foreground">{C.reviewTitle}</h3> : q ? (
          <h3 data-question-lead data-headline className="type-verb flex min-w-0 items-baseline gap-2 text-foreground"><span data-question-text className="min-w-0 break-words">{q.question}</span>{q.multiSelect ? <span className="shrink-0 type-meta text-subtle-foreground">{C.chooseAny}</span> : null}</h3>
        ) : null}
      </header>
      <div data-card-body className="-mx-2 flex max-h-[min(24rem,40dvh)] min-w-0 flex-col gap-2 overflow-y-auto overscroll-contain">
        <div className="px-2 empty:hidden"><StoppedNote sessionId={permission.sessionId} /></div>
        {review ? (
          <div data-testid="question-review" className="flex min-w-0 flex-col px-2">
            {qs.map((x, i) => (
              <div key={i} data-review-row={i} className="flex min-w-0 items-baseline gap-3 border-b border-separator py-1.5 type-ui last:border-b-0">
                <span className="w-4 shrink-0 type-meta text-subtle-foreground">{i + 1}</span>
                <span className="min-w-0 flex-1 break-words text-muted-foreground">{x.question}</span>
                <span data-review-answer className="max-w-[55%] min-w-0 break-words text-right font-medium text-foreground">{pickText(picks[i] ?? EMPTY_PICK) || C.skippedAnswer}</span>
                <Button size="sm" variant="quiet" className="type-meta shrink-0 underline" data-testid={`question-edit-${i}`} aria-label={C.editLabel(i + 1)} onClick={() => go(i)}>{C.edit}</Button>
              </div>
            ))}
          </div>
        ) : q ? (
          <fieldset key={qi} data-question={qi} className="min-w-0">
            <div className="question-options pt-1" role={q.multiSelect ? 'group' : 'radiogroup'} aria-label={q.question}>
              {q.options.map((o, oi) => {
                const chosen = p.labels.includes(o.label);
                const rec = o.recommended === true || QUESTION_STEPS.recommendedSuffix.test(o.label);
                return (
                  <div key={o.label} data-option={o.label} data-at={oi === hiIndex} data-chosen={chosen || undefined} role={q.multiSelect ? 'checkbox' : 'radio'} aria-checked={chosen} aria-label={shownLabel(o.label)}
                    aria-keyshortcuts={String(oi + 1)} tabIndex={0} {...(o.description ? { 'aria-description': o.description } : {})}
                    onClick={() => pick(qi, o.label)} onKeyDown={rowKey(() => pick(qi, o.label))}
                    className={cn(OPTION, atRow(oi) && AT)}>
                    <span data-option-number aria-hidden data-on={filled(oi) || undefined}><Kbd keys={String(oi + 1)} /></span>
                    <span className={cn('flex min-w-0 flex-wrap items-center gap-x-2', !o.description && 'col-span-2')}>
                      <span className="min-w-0 break-words font-medium text-foreground">{shownLabel(o.label)}</span>
                      {rec ? <Badge data-recommended className="request-kind border border-border bg-transparent text-muted-foreground">{C.recommended}</Badge> : null}
                    </span>
                    {o.description ? <p data-option-description className="min-w-0 break-words type-meta text-subtle-foreground">{o.description}</p> : null}
                  </div>
                );
              })}
              <div data-option="other" data-at={hiIndex === q.options.length} data-chosen={p.other || undefined} role={q.multiSelect ? 'checkbox' : 'radio'} aria-checked={p.other} aria-label={PERMISSION_ANSWER.otherLabel} aria-keyshortcuts={String(q.options.length + 1)} tabIndex={0}
                onClick={() => pickOther(qi)} onKeyDown={rowKey(() => pickOther(qi))} className={cn(OPTION, atRow(q.options.length) && AT)}>
                <span data-option-number aria-hidden data-on={filled(q.options.length) || undefined}><Kbd keys={String(q.options.length + 1)} /></span>
                <span className={cn('min-w-0 font-medium text-foreground', !onBox && 'col-span-2')}>{C.otherRow}</span>
                {onBox ? <p data-other-words className={cn('min-w-0 break-words type-meta', p.other && !boxWords && p.otherText ? 'text-foreground' : 'text-subtle-foreground')}>{p.other && !boxWords && p.otherText ? p.otherText : WORDS.question.otherHint}</p> : null}
              </div>
              {p.other && !onBox ? (
                <Input size="sm" ref={otherRef} type="text" aria-label={`${PERMISSION_ANSWER.otherLabel} answer for: ${q.question}`}
                  value={p.otherText} placeholder={C.otherPlaceholder} maxLength={PERMISSION_ANSWER.messageMaxChars}
                  onChange={(e) => { const v = e.target.value; update(qi, (x) => ({ ...x, otherText: v })); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); advance(false); } }}
                  className="col-span-full mx-2 min-w-0" />
              ) : null}
            </div>
            {q.options.some((o) => o.preview) ? (() => {
              const shown = q.options[Math.min(hiIndex, q.options.length - 1)] ?? q.options[0]!;
              return (
                <div data-option-preview-area className="mt-2 flex min-w-0 flex-col gap-1 px-2">
                  {shown.preview ? (
                    <pre data-option-preview={shown.label} tabIndex={0} aria-label={APPROVAL_CARD.copy.previewLabel(shownLabel(shown.label))}
                      className="code-well whitespace-pre-wrap break-words rounded-md border border-well-border bg-well px-3 py-2 type-code text-foreground focus-ring">{shown.preview}</pre>
                  ) : <p data-option-preview-none className="rounded-md border border-dashed border-border px-3 py-2 type-meta text-muted-foreground">{APPROVAL_CARD.copy.previewNone}</p>}
                </div>
              );
            })() : null}
          </fieldset>
        ) : null}
      </div>
      {missing && !complete ? <p data-testid="question-pick-note" role="alert" className="type-meta text-muted-foreground">{PERMISSION_ANSWER.pickAnswer}</p> : null}
      {reason ? (
        <ReasonBox draftId={typedId.why(permission.id)} label={APPROVAL_FLOW.copy.skipWhy(agent)} placeholder="e.g. Just pick the simplest option" submitLabel={stopped ? STOPPED_ASK.copy.send : APPROVAL_FLOW.copy.skip} allowEmpty
          onSubmit={(t) => answer('deny', t.trim() ? { message: denyMessage(t) } : undefined)} onClose={() => setReason(false)} />
      ) : null}
      <div data-question-footer data-answer-row className="flex min-h-control flex-wrap items-center gap-2">
        {/* The way back is the first button, as on a request. Don't answer never goes at once: it opens a note, which may stay empty. */}
        {total > 1 && step > 0 ? <Button size="sm" variant="secondary" data-testid="question-back" onClick={() => go(step - 1)}>{C.back}</Button> : null}
        {!reason ? <Button size="sm" variant="quiet" className={total > 1 && step > 0 ? '' : '-ml-3'} data-testid="question-skip" disabled={resuming} onClick={() => setReason(true)}>{APPROVAL_FLOW.copy.skipNote}</Button> : null}
        <span className="ml-auto flex shrink-0 items-center gap-2">
          <Tooltip label={keysHint}>
            {showsSubmit
              ? <Button key="submit" size="sm" variant="primary" data-testid="question-submit" disabled={resuming} aria-disabled={!complete || undefined} onClick={guardKeyboard(armed, () => (review ? submit() : advance(false)))}>{submitLabel}</Button>
              : <Button key="next" size="sm" variant="primary" data-testid="question-next" onClick={guardKeyboard(armed, () => advance(false))}>{C.next}</Button>}
          </Tooltip>
        </span>
      </div>
    </CardFrame>
  );
}
/** The row Enter would take, marked only while the keyboard is on the card. */
const AT = 'group-focus-within/perm:bg-hover';
/** One answer: number, label, what it means, on the card's own columns (styles.css `question-options`). */
const OPTION = 'col-span-full grid min-h-control-sm cursor-pointer grid-cols-subgrid items-center rounded-md px-2 type-ui outline-none transition-quick hover:bg-hover focus-visible:bg-hover';
