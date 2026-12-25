import { PERMISSION_ANSWER, STOPPED_ASK, WORDS } from '#config';
import { APPROVAL_CARD, APPROVAL_FLOW, QUESTION_STEPS } from '@idx/protocol/config-approval-card';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../lib/cn';
import type { Permission, PermissionAnswerExtra, PermissionDecision } from '../host/rpc';
import { useActions } from '../store/context';
import { Badge, Button, Input, Kbd, Tooltip } from '../ui';
import { type Question, parseQuestions } from './toolSteps';
import { loadAnswerDraft, type Picked, questionDraftId, saveAnswerDraft } from '../store/answerDrafts';
import { hasTyped, typedId } from '../store/typedDrafts';
import { useStoppedChat } from './stoppedAsk';
import { focusCardIfIdle, focusIsIdle, guardKeyboard, useArmed } from './cardFocus';
import { useQuestionDock } from './questionDock';
import { useSlotShown } from './slot/Slot';
import { useAgentName, ReasonBox, denyMessage, useCardKeys } from '../approval/parts';

/*
 * ticket 1813: the card is docked on the message box (drawn into its slot, see questionDock.tsx): header, one-line title, numbered rows where only the
 * highlighted row is filled. ticket 1899: the question is whole, every option shows its description and the keys are said in the
 * hover text of Next / Submit (no hint line). Behaviour below is ticket 1582's: the question card (the agent's AskUserQuestion request) asks ONE question at a time: "Question 2 of 4" with progress dots,
 * Back and Next, then a review step that lists every answer with an Edit link; Submit lives only there. A request with one question is
 * the same card with no dots and no review step. Keys follow the standing rule (ticket 384): number keys and Enter act only when nothing
 * else has focus and not in the first APPROVALS.armMs; the card never moves focus off the message box.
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
  const answer = (d: PermissionDecision, extra?: PermissionAnswerExtra) => void actions.answerPermission(permission.sessionId, permission.id, d, extra);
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
  const dock = useQuestionDock(permission.sessionId);
  const shown = useSlotShown();
  const [reason, setReason] = useState(() => hasTyped(typedId.why(permission.id)));
  const [missing, setMissing] = useState(false);
  const otherRef = useRef<HTMLInputElement | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const groupId = useId();
  const review = total > 1 && step >= total;
  const qi = Math.min(step, Math.max(total - 1, 0));
  const q = qs[qi];
  const p = picks[qi] ?? EMPTY_PICK;
  const complete = total > 0 && qs.every((_, i) => answered(picks[i] ?? EMPTY_PICK));
  const lastStep = total <= 1;
  const rows = q ? q.options.length + 1 : 0;
  const hiIndex = !q ? 0 : Math.min(hi[qi] ?? (p.labels[0] !== undefined ? Math.max(0, q.options.findIndex((o) => o.label === p.labels[0])) : p.other ? q.options.length : Math.max(0, recommendedIndex(q))), rows - 1);

  const update = (i: number, f: (x: Picked) => Picked) => { setMissing(false); setPicks((ps) => ps.map((x, k) => (k === i ? f(x) : x))); };
  const go = (n: number) => { setMissing(false); setStep(Math.max(0, Math.min(n, total > 1 ? total : 0))); };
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
    if (checking && focusField) requestAnimationFrame(() => otherRef.current?.focus());
  };
  const submit = (withPicks: readonly Picked[] = picks) => {
    if (resuming) return;
    if (qs.length > 0 && qs.every((_, i) => answered(withPicks[i] ?? EMPTY_PICK))) { answer('allow', { answers: questionAnswers(qs, withPicks) }); return; }
    setMissing(true);
    go(firstOpen(qs, withPicks));
  };
  /** Next (or Submit on a single question). `byKey`: Enter with nothing chosen picks the recommended option and goes on. */
  const advance = (byKey: boolean) => {
    if (review) { submit(); return; }
    if (!q) return;
    let now = picks;
    if (!answered(p)) {
      // Enter answers with the highlighted row; the "Other" row asks for its text instead.
      const r = byKey ? hiIndex : -1;
      if (r < 0) { setMissing(true); return; }
      if (r >= q.options.length) { pickOther(qi); setMissing(true); return; }
      now = picks.map((x, k) => (k === qi ? { ...x, labels: [q.options[r]!.label], other: false } : x));
      setPicks(now);
    }
    if (lastStep) submit(now); else go(step + 1);
  };

  const armed = useArmed(permission.id);
  useEffect(() => { if (active) focusCardIfIdle(rootRef.current); }, [active, permission.id]);
  const move = (d: 1 | -1) => { if (!q) return; setHi((h) => ({ ...h, [qi]: (hiIndex + d + rows) % rows })); };
  useCardKeys(active, permission.id, (e) => {
    if (e.key === 'Enter') {
      // A focused button does its own click; holding the key must not run through the steps.
      if (e.repeat || e.target instanceof HTMLButtonElement || e.target instanceof HTMLAnchorElement || total === 0) return false;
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
    const el = rootRef.current?.querySelector<HTMLElement>('[data-highlighted="true"]');
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
  }, [hiIndex, qi]);

  const submitLabel = stopped
    ? (resuming ? STOPPED_ASK.copy.resuming : total > 1 ? STOPPED_ASK.copy.sendAnswers : STOPPED_ASK.copy.sendAnswer)
    : total > 1 ? WORDS.box.sendAnswers : WORDS.box.sendAnswer;
  const showsSubmit = review || lastStep;
  const C = QUESTION_STEPS.copy;
  // ticket 1899: the keys are the hover text of Next / Submit, not a line of the card.
  const keysHint = [q?.multiSelect ? C.hintKeysMulti : C.hintKeys, total <= 1 ? C.hintType : ''].filter(Boolean).join(' · ');
  const dots = total > 1 ? (
    <span data-testid="question-dots" aria-hidden className="inline-flex items-center gap-1.5">
      {Array.from({ length: total + 1 }, (_, i) => (
        <span key={i} data-dot={i === step ? 'current' : i < step ? 'done' : 'todo'} className={cn('size-1.5 rounded-full', i === step ? 'bg-foreground' : i < step ? 'bg-muted-foreground' : 'bg-border')} />
      ))}
    </span>
  ) : null;

  const card = (
    <div ref={rootRef} role="group" aria-label={C.dockLabel} data-permission-card={permission.sessionId} data-docked-question hidden={!shown} data-tone="warning" data-stripe="ask" tabIndex={-1}
      className={cn(shown && 'flex', 'min-w-0 flex-col gap-1 px-3 pb-2 pt-3 outline-none focus-ring', !dock && 'rounded-xl border border-border', enter && 'animate-message-in')}>
      <header className="flex min-w-0 items-center gap-2 px-2 type-meta text-muted-foreground">
        <span aria-hidden data-attn-dot className="size-1.5 shrink-0 rounded-full bg-attn" />
        <span data-card-kind className="min-w-0 truncate">{C.asks(APPROVAL_CARD.copy.asker(agent, permission.worker))}</span>
        {total > 1 ? <span className="ml-auto flex shrink-0 items-center gap-3"><span data-testid="question-count">{review ? C.reviewTitle : C.stepOf(step + 1, total)}</span>{dots}</span> : null}
      </header>
      {!review && q ? (
        <h3 data-question-lead data-headline className="section-title flex min-w-0 items-baseline gap-2 px-2"><span data-question-text className="min-w-0 break-words">{q.question}</span>{q.multiSelect ? <span className="shrink-0 text-xs font-normal text-muted-foreground">{C.chooseAny}</span> : null}</h3>
      ) : null}
      <div data-card-body className="flex max-h-[min(24rem,40dvh)] min-w-0 flex-col gap-2 overflow-y-auto overscroll-contain">
        {review ? (
          <div data-testid="question-review" className="flex min-w-0 flex-col px-2">
            {qs.map((x, i) => (
              <div key={i} data-review-row={i} className="flex min-w-0 items-baseline gap-3 border-b border-border/60 py-1.5 type-ui last:border-b-0">
                <span className="w-4 shrink-0 text-xs text-muted-foreground">{i + 1}</span>
                <span className="min-w-0 flex-1 break-words text-muted-foreground">{x.question}</span>
                <span data-review-answer className="max-w-[55%] min-w-0 break-words text-right font-medium text-foreground">{pickText(picks[i] ?? EMPTY_PICK) || C.skippedAnswer}</span>
                <Button size="sm" variant="quiet" className="type-meta shrink-0 underline" data-testid={`question-edit-${i}`} aria-label={C.editLabel(i + 1)} onClick={() => go(i)}>{C.edit}</Button>
              </div>
            ))}
          </div>
        ) : q ? (
          <fieldset key={qi} data-question={qi} className="min-w-0">
            <div className="flex min-w-0 flex-col gap-0.5" role={q.multiSelect ? 'group' : 'radiogroup'} aria-label={q.question}>
              {q.options.map((o, oi) => {
                const chosen = p.labels.includes(o.label);
                const on = oi === hiIndex;
                const rec = o.recommended === true || QUESTION_STEPS.recommendedSuffix.test(o.label);
                return (
                  <div key={o.label} data-option={o.label} data-highlighted={on} data-chosen={chosen || undefined} role={q.multiSelect ? 'checkbox' : 'radio'} aria-checked={chosen} aria-label={shownLabel(o.label)}
                    aria-keyshortcuts={String(oi + 1)} tabIndex={0} {...(o.description ? { 'aria-description': o.description } : {})}
                    onClick={() => pick(qi, o.label)} onKeyDown={rowKey(() => pick(qi, o.label))}
                    className={cn('flex min-w-0 cursor-pointer items-start gap-3 rounded-lg px-2 py-1.5 type-ui outline-none transition-quick hover:bg-hover focus-visible:bg-hover', on && 'bg-hover')}>
                    <span data-option-number aria-hidden className="mt-0.5 shrink-0"><Kbd keys={String(oi + 1)} className={chosen ? 'bg-foreground text-background' : 'text-muted-foreground'} /></span>
                    <div className="min-w-0 flex-1">
                      <span className="break-words font-medium text-foreground">{shownLabel(o.label)}</span>
                      {rec ? <Badge data-recommended className="ml-2 align-middle font-normal">{C.recommended}</Badge> : null}
                      {o.description ? <p data-option-description className="mt-0.5 break-words type-meta text-muted-foreground">{o.description}</p> : null}
                    </div>
                  </div>
                );
              })}
              <div data-option="other" data-highlighted={hiIndex === q.options.length} data-chosen={p.other || undefined}
                className={cn('flex min-w-0 flex-col gap-1 rounded-lg px-2 py-1.5 type-ui transition-quick hover:bg-hover', hiIndex === q.options.length && 'bg-hover')}>
                <div role={q.multiSelect ? 'checkbox' : 'radio'} aria-checked={p.other} aria-label={PERMISSION_ANSWER.otherLabel} aria-keyshortcuts={String(q.options.length + 1)} tabIndex={0}
                  onClick={() => pickOther(qi)} onKeyDown={rowKey(() => pickOther(qi))} className="flex min-w-0 cursor-pointer items-start gap-3 outline-none focus-visible:underline">
                  <span data-option-number aria-hidden className="mt-0.5 shrink-0"><Kbd keys={String(q.options.length + 1)} className={p.other ? 'bg-foreground text-background' : 'text-muted-foreground'} /></span>
                  <span className="min-w-0 flex-1 font-medium text-foreground">{C.otherRow}</span>
                </div>
                {p.other ? (
                  <Input size="sm" ref={otherRef} type="text" aria-label={`${PERMISSION_ANSWER.otherLabel} answer for: ${q.question}`}
                    value={p.otherText} placeholder={C.otherPlaceholder} maxLength={PERMISSION_ANSWER.messageMaxChars}
                    onChange={(e) => { const v = e.target.value; update(qi, (x) => ({ ...x, otherText: v })); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); advance(false); } }}
                    className="ml-9 min-w-0" />
                ) : null}
              </div>
            </div>
            {q.options.some((o) => o.preview) ? (() => {
              const shown = q.options[Math.min(hiIndex, q.options.length - 1)] ?? q.options[0]!;
              return (
                <div data-option-preview-area className="mt-2 flex min-w-0 flex-col gap-1 px-2">
                  {shown.preview ? (
                    <pre data-option-preview={shown.label} tabIndex={0} aria-label={APPROVAL_CARD.copy.previewLabel(shownLabel(shown.label))}
                      className="code-well whitespace-pre-wrap break-words rounded-md border border-border bg-background px-3 py-2 type-code text-foreground focus-ring">{shown.preview}</pre>
                  ) : <p data-option-preview-none className="rounded-md border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">{APPROVAL_CARD.copy.previewNone}</p>}
                </div>
              );
            })() : null}
          </fieldset>
        ) : null}
      </div>
      {missing && !complete ? <p data-testid="question-pick-note" role="alert" className="px-2 text-xs text-muted-foreground">{PERMISSION_ANSWER.pickAnswer}</p> : null}
      {reason ? (
        <ReasonBox draftId={typedId.why(permission.id)} label={APPROVAL_FLOW.copy.skipWhy(agent)} placeholder="e.g. Just pick the simplest option" submitLabel={stopped ? STOPPED_ASK.copy.denyWhy : APPROVAL_FLOW.copy.skip}
          onSubmit={(t) => answer('deny', { message: denyMessage(t) })} onClose={() => setReason(false)} />
      ) : null}
      <div data-question-footer className="flex flex-wrap items-center gap-2 px-1">
        {total > 1 && step > 0 ? <Button size="sm" variant="secondary" data-testid="question-back" onClick={() => go(step - 1)}>{C.back}</Button> : null}
        {!reason ? <Button size="sm" variant="quiet" className="type-meta" data-testid="question-skip" onClick={() => setReason(true)}>{APPROVAL_FLOW.copy.skipNote}</Button> : null}
        <span className="ml-auto flex shrink-0 items-center gap-2">
          <Tooltip label={keysHint}>
            {showsSubmit
              ? <Button key="submit" size="sm" variant="primary" data-testid="question-submit" disabled={resuming} aria-disabled={!complete || undefined} onClick={guardKeyboard(armed, () => (review ? submit() : advance(false)))}>{submitLabel}</Button>
              : <Button key="next" size="sm" variant="primary" data-testid="question-next" onClick={guardKeyboard(armed, () => advance(false))}>{C.next}</Button>}
          </Tooltip>
        </span>
      </div>
    </div>
  );
  return dock ? createPortal(card, dock) : card;
}
