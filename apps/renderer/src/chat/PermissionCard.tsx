import { PERMISSION_ANSWER, STOPPED_ASK } from '#config';
import { APPROVAL_CARD, APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { MessageCircleQuestion } from 'lucide-react';
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import type { Permission, PermissionAnswerExtra, PermissionDecision, PermissionMode } from '../host/rpc';
import { useActions, useIdx } from '../store/context';
import { useClaudeDefaults } from '../store/claudeDefaults';
import { Button, Card, Check, Input, Kbd, Radio, StatusGlyph } from '../ui';
import { ElicitationCard } from './ElicitationCard';
import { LazyMarkdown as Markdown } from './LazyMarkdown';
import { type Question, parseQuestions, str } from './toolSteps';
import { loadAnswerDraft, type Picked, questionDraftId, saveAnswerDraft } from '../store/answerDrafts';
import { useStoppedChat } from './stoppedAsk';
import { type RiskLevel } from './risk';
import { focusCardIfIdle, guardKeyboard, refocusCard, useArmed } from './cardFocus';
import { scrollParent } from './useHistoryPaging';
import { ApprovalCard } from '../approval/ApprovalCard';
import { useAgentName, AutoAllowNote, denyMessage, HeldLine, ReasonBox, RiskLine, StoppedNote, useCardKeys } from '../approval/parts';

// ticket 1163: the small parts moved to approval/parts.tsx and the danger rules to chat/risk.ts; they stay importable from here.
export { AutoAllowNote, HeldLine, ReasonBox, RiskLine, StoppedNote };
export { commandIrreversible, isSeriousRequest, permissionDanger } from './risk';

/*
 * Permission requests (parity gap 4, ticket 64). Three cards:
 * - a tool permission (Allow / Always allow / Deny, plus "Deny with a note…"; ApprovalCard),
 * - plan approval for ExitPlanMode (the plan as Markdown and the terminal's three choices, no "Always"),
 * - AskUserQuestion (each question's options as choices, single or multi-select, plus "Other"; no Deny: "Skip, with a note…").
 * Keys 1/2/3 come from the shortcut table; Esc closes an open reason box.
 * ticket 384: a card never takes the keyboard from the composer and never focuses an answer button. Keys 1/2/3 answer only
 * when nothing else has focus (or focus is inside a card), and neither they nor a Space / Enter press on a button count
 * in the first APPROVALS.armMs after the card appears.
 */

type Answer = (d: PermissionDecision, extra?: PermissionAnswerExtra) => void;

function useAnswer(permission: Permission): Answer {
  const actions = useActions();
  return (d, extra) => void actions.answerPermission(permission.sessionId, permission.id, d, extra);
}

/**
 * ticket 1259 (design v3): a question, plan or form is the same card family as an approval. A raised card with a stripe on its left edge
 * (amber: it waits on you), what kind of request it is in words at the top, then a one-line title.
 */
const STRIPE_OF: Record<RiskLevel, 'low' | 'medium' | 'high'> = { safe: 'low', caution: 'medium', serious: 'high' };
export function CardShell({ label, tone, icon, title, enter, sessionId, risk, who, lead, footer, children }: {
  /** ticket 1259: who asks, named in the small line ("Claude · Question"). */
  who?: string | undefined;
  label: string; tone: 'warning' | 'neutral'; icon: ReactNode; title: ReactNode; enter: boolean; sessionId?: string; children: ReactNode;
  /** ticket 585: the judge's level; it picks the stripe instead of `tone`. */
  risk?: RiskLevel | undefined;
  /** What the card asks, kept under the title and always visible. */
  lead?: ReactNode;
  /** The answer buttons. With a footer the card has three parts: header, a scrolling middle and this footer, which never scrolls away; the card is then capped. */
  footer?: ReactNode;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  // The card sits at the end of the thread. With a footer it never takes more than a share of the thread's height (the middle scrolls), and
  // when it appears the thread scrolls so the card's bottom edge is in view with the text it refers to above it.
  useLayoutEffect(() => {
    const el = cardRef.current;
    const scroller = el ? scrollParent(el) : null;
    if (!el || !scroller) return;
    const fit = () => { if (footer && scroller.clientHeight > 0) el.style.setProperty('--card-max', `${Math.max(APPROVAL_CARD.minPx, Math.floor(scroller.clientHeight * APPROVAL_CARD.maxShare))}px`); };
    fit();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    ro?.observe(scroller);
    const raf = requestAnimationFrame(() => { if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'end' }); });
    return () => { ro?.disconnect(); cancelAnimationFrame(raf); };
  }, [footer !== undefined]);
  // A soft fade at the bottom edge of the middle says there is more below.
  const measure = () => { const b = bodyRef.current; if (b) setMore(b.scrollHeight - b.scrollTop - b.clientHeight > 2); };
  useLayoutEffect(() => {
    measure();
    const b = bodyRef.current;
    const ro = b && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (b) ro?.observe(b);
    return () => ro?.disconnect();
  });
  return (
    <Card ref={cardRef} variant="raised" shape="transcript" role="group" aria-label={label} data-permission-card={sessionId} data-tone={tone} {...(risk ? { 'data-risk': risk } : {})}
      data-stripe={risk ? STRIPE_OF[risk] : 'ask'} tabIndex={-1} className={cn('request-card flex flex-col pl-5 outline-none focus-ring', footer !== undefined && 'max-h-(--card-max)', enter && 'animate-message-in')}>
      <header className="flex min-w-0 shrink-0 flex-col gap-1">
        <span data-kicker className="inline-flex min-w-0 items-center gap-1.5 group-label">
          {who ? <><span className="min-w-0 truncate text-muted-foreground">{who}</span><span aria-hidden className="text-muted-foreground">·</span></> : null}
          <span data-card-kind className="inline-flex items-center gap-1.5 text-attn-text [&_svg]:size-icon-sm">{icon}{label}</span>
        </span>
        <h3 data-headline className="section-title min-w-0">{title}</h3>
        {lead}
      </header>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div ref={bodyRef} data-card-body onScroll={measure} className={cn('min-h-0 flex-1', footer !== undefined && 'overflow-y-auto overscroll-contain')}>{children}</div>
        {more ? <div aria-hidden data-card-more className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-linear-to-t from-popover to-transparent" /> : null}
      </div>
      {footer ? <div data-card-footer className="shrink-0">{footer}</div> : null}
    </Card>
  );
}

/** `enter`: the request arrived live (ticket 61), so it rises in once; one already waiting when the chat opens is just there. */
export function PermissionCard({ permission, active, enter: enterProp = false }: { permission: Permission; active: boolean; enter?: boolean }) {
  const [enter] = useState(enterProp);
  if (permission.elicitation !== undefined) return <ElicitationCard permission={permission} active={active} enter={enter} />;
  if (permission.tool === 'ExitPlanMode') return <PlanCard permission={permission} active={active} enter={enter} />;
  if (permission.isQuestion === true || permission.tool === 'AskUserQuestion') return <QuestionCard permission={permission} active={active} enter={enter} />;
  return <ApprovalCard permission={permission} variant="full" active={active} enter={enter} />;
}

/** The name of the CLI behind a chat, for plan, question and "tell it why" copy (a Gemini chat never says Claude). */
function useAgent(sessionId: string): string {
  return useAgentName(sessionId);
}

type PlanChoice = (typeof PERMISSION_ANSWER.planChoices)[number];

/** Auto mode is on offer when Claude Code itself defaults to it, or when the CLI suggests switching to it. */
export function autoModeAvailable(suggestions: readonly unknown[] | undefined, claudeDefault: PermissionMode | null): boolean {
  if (claudeDefault === 'auto') return true;
  return (suggestions ?? []).some((s) => typeof s === 'object' && s !== null
    && (s as { type?: unknown }).type === 'setMode' && (s as { mode?: unknown }).mode === 'auto');
}

export function planChoices(autoAvailable: boolean): readonly PlanChoice[] {
  return PERMISSION_ANSWER.planChoices.filter((c) => c.id !== 'auto' || autoAvailable);
}

/** ExitPlanMode: the plan in full as Markdown, and the terminal's choices (permission-modes docs, "Review and approve a plan"). */
function PlanCard({ permission, active, enter }: { permission: Permission; active: boolean; enter: boolean }) {
  const answer = useAnswer(permission);
  const agent = useAgent(permission.sessionId);
  const firstRef = useRef<HTMLButtonElement>(null);
  const [keep, setKeep] = useState(false);
  const plan = str(permission.input, 'plan') ?? '';
  const claudeDefault = useClaudeDefaults((d) => d.defaults?.permissionMode ?? null);
  const choices = planChoices(autoModeAvailable(permission.suggestions, claudeDefault));

  const armed = useArmed(permission.id);
  useEffect(() => { if (active) focusCardIfIdle(firstRef.current); }, [active, permission.id]);
  const choose = (c: PlanChoice) => {
    if (c.mode === null) { setKeep(true); return; }
    answer('allow', { mode: c.mode as PermissionMode });
  };
  useCardKeys(active, permission.id, (e) => {
    const i = (PERMISSION_ANSWER.planKeys as readonly string[]).indexOf(e.key);
    const c = choices[i];
    if (i < 0 || !c) return false;
    choose(c);
    return true;
  }, [permission.id, choices.length]);

  return (
    <CardShell label="Plan approval" who={agent} tone="neutral" enter={enter} sessionId={permission.sessionId} icon={<StatusGlyph kind="plan" label="Plan" />} title={APPROVAL_CARD.copy.titles.plan}
      footer={
      <div className="mt-3 flex flex-col items-start gap-1.5">
          {choices.map((c, i) => (
            <Button key={c.id} ref={i === 0 ? firstRef : undefined} size="md" variant={i === 0 ? 'primary' : i === 1 ? 'secondary' : 'ghost'}
              data-choice={c.id} aria-expanded={c.mode === null ? keep : undefined} onClick={guardKeyboard(armed, () => choose(c))}>
              {c.mode === null ? `${c.label} (tell ${agent} what to change)` : c.label}
              <Kbd keys={PERMISSION_ANSWER.planKeys[i] ?? ''} tone={i === 0 ? 'on-primary' : 'default'} />
            </Button>
          ))}
        </div>
      }>
      <div data-plan className="mt-3 rounded-lg border border-border bg-background px-4 py-3">
        {plan ? <Markdown text={plan} /> : <p className="text-sm text-muted-foreground">{agent} did not include a plan.</p>}
      </div>
      <StoppedNote sessionId={permission.sessionId} />
      {keep ? (
        <ReasonBox label={`What should ${agent} change in the plan?`} placeholder="e.g. Use a Makefile target instead of a script" submitLabel="Keep planning" allowEmpty
          onSubmit={(t) => answer('deny', { message: t.trim() ? `${PERMISSION_ANSWER.keepPlanning}\n${PERMISSION_ANSWER.keepPlanningFeedbackPrefix}\n${t.trim()}` : PERMISSION_ANSWER.keepPlanning })}
          onClose={() => { setKeep(false); refocusCard(firstRef.current); }} />
      ) : null}
    </CardShell>
  );
}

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

function QuestionCard({ permission, active, enter }: { permission: Permission; active: boolean; enter: boolean }) {
  const answer = useAnswer(permission);
  const agent = useAgent(permission.sessionId);
  const qs = parseQuestions(permission.input);
  // ticket 371: what you chose is kept (per request) until it is sent, so a stopped chat's card still has it after a restart.
  // The permission id and the question text are both keys: a restore that mints a new id still finds the choice, and a first
  // paint with no questions yet must not delete the draft (an empty list would, because nothing is picked).
  const draftIds = [permission.id, questionDraftId(permission.sessionId, qs.map((q) => q.question))];
  const [picks, setPicks] = useState<Picked[]>(() => draftIds.map((id) => loadAnswerDraft(id, qs.length)).find((d) => d !== null) ?? qs.map(() => EMPTY_PICK));
  useEffect(() => {
    if (qs.length === 0) return;
    const saved = draftIds.map((id) => loadAnswerDraft(id, qs.length)).find((d) => d !== null);
    if (saved && picks.every((p) => !answered(p))) setPicks(saved);
  }, [permission.id, qs.length]);
  useEffect(() => {
    if (qs.length === 0 || picks.length !== qs.length) return;
    for (const id of draftIds) saveAnswerDraft(id, picks);
  }, [permission.id, picks, qs.length]);
  const { stopped, resuming } = useStoppedChat(permission.sessionId);
  const [current, setCurrent] = useState(0);
  // The option whose preview shows, per question: the one pointed at or focused last, else the chosen one.
  const [looked, setLooked] = useState<Record<number, string>>({});
  const [reason, setReason] = useState(false);
  const otherRefs = useRef<(HTMLInputElement | null)[]>([]);
  const submitRef = useRef<HTMLButtonElement>(null);
  const complete = qs.length > 0 && qs.every((_, i) => answered(picks[i] ?? EMPTY_PICK));
  const groupId = useId();

  const update = (qi: number, f: (p: Picked) => Picked) => setPicks((ps) => ps.map((p, i) => (i === qi ? f(p) : p)));
  const pick = (qi: number, label: string) => {
    const q = qs[qi];
    if (!q) return;
    if (q.multiSelect) update(qi, (p) => ({ ...p, labels: p.labels.includes(label) ? p.labels.filter((l) => l !== label) : [...p.labels, label] }));
    else {
      update(qi, (p) => ({ ...p, labels: [label], other: false }));
      if (qi + 1 < qs.length) setCurrent(qi + 1);
    }
  };
  /** Toggle "Other" (multi-select) or choose it (single); only checking it moves focus into its text field. */
  const pickOther = (qi: number, focus = true) => {
    const q = qs[qi];
    const p = picks[qi] ?? EMPTY_PICK;
    if (!q) return;
    const checking = !q.multiSelect || !p.other;
    update(qi, (x) => (q.multiSelect ? { ...x, other: !x.other } : { ...x, labels: [], other: true }));
    if (checking && focus) requestAnimationFrame(() => otherRefs.current[qi]?.focus());
  };
  const [missing, setMissing] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const submit = () => {
    if (resuming) return;
    if (complete) { answer('allow', { answers: questionAnswers(qs, picks) }); return; }
    // Say what is missing and put the cursor on the first question with no answer, instead of ignoring the press.
    setMissing(true);
    const first = qs.findIndex((_, i) => !answered(picks[i] ?? EMPTY_PICK));
    setCurrent(Math.max(first, 0));
    rootRef.current?.querySelector<HTMLElement>(`[data-question="${Math.max(first, 0)}"] input`)?.focus();
  };

  const armed = useArmed(permission.id);
  useEffect(() => { if (active) focusCardIfIdle(submitRef.current); }, [active, permission.id]);
  useCardKeys(active, permission.id, (e) => {
    const q = qs[current];
    if (!q) return false;
    const n = Number(e.key);
    if (Number.isInteger(n) && n >= 1 && n <= q.options.length) { pick(current, q.options[n - 1]!.label); return true; }
    if (Number.isInteger(n) && n === q.options.length + 1) { pickOther(current); return true; }
    return false;
  }, [permission.id, current, picks]);

  const qFooter = (
    <div className="mt-3">
      <div className="mt-0 flex flex-row-reverse flex-wrap items-center justify-start gap-2">
          <Button ref={submitRef} size="md" variant="primary" disabled={resuming} aria-disabled={!complete || undefined} onClick={guardKeyboard(armed, submit)}>
            {stopped ? (resuming ? STOPPED_ASK.copy.resuming : qs.length > 1 ? STOPPED_ASK.copy.sendAnswers : STOPPED_ASK.copy.sendAnswer) : qs.length > 1 ? 'Submit answers' : 'Submit answer'}
          </Button>
          {/* A question has no Deny: you answer it, or skip it and say what to do instead (the box names this chat's own CLI). */}
          {!reason ? <Button size="sm" variant="quiet" className="type-meta" data-testid="question-skip" onClick={() => setReason(true)}>{APPROVAL_FLOW.copy.skipNote}</Button> : null}
        </div>
    </div>
  );
  return (
    <CardShell label="Question" who={agent} tone="warning" enter={enter} sessionId={permission.sessionId} icon={<MessageCircleQuestion aria-hidden className="size-icon" />}
      title={APPROVAL_CARD.copy.titles.question(qs.length)}
      lead={qs.length === 1 && qs[0] ? <p data-question-lead className="mt-1 text-sm font-medium text-foreground">{qs[0].question}{qs[0].multiSelect ? <span className="ml-2 text-xs font-normal text-muted-foreground">Choose any</span> : null}</p> : null}
      footer={qFooter}>
      <div ref={rootRef} className="mt-2 flex flex-col gap-4">
        {qs.map((q, qi) => {
          const p = picks[qi] ?? EMPTY_PICK;
          return (
            <fieldset key={qi} data-question={qi} onFocus={() => setCurrent(qi)} className="min-w-0">
              <legend className={cn('mb-2 flex flex-wrap items-center gap-2 text-sm', qs.length === 1 && 'sr-only')}>
                <span className="font-medium text-foreground">{q.question}</span>
                {q.multiSelect ? <span className="text-xs text-muted-foreground">Choose any</span> : null}
              </legend>
              <div className={cn(q.options.some((o) => o.preview) && 'grid items-start gap-4 md:grid-cols-2')}>
              <div className="flex flex-col gap-1" role={q.multiSelect ? 'group' : 'radiogroup'} aria-label={q.question}>
                {q.options.map((o, oi) => {
                  const chosen = p.labels.includes(o.label);
                  const cid = `${groupId}-${qi}-${oi}`;
                  return (
                    <div key={o.label} data-option={o.label} onMouseEnter={() => setLooked((l) => ({ ...l, [qi]: o.label }))} onFocus={() => setLooked((l) => ({ ...l, [qi]: o.label }))} className={cn('-mx-3 flex cursor-pointer items-start gap-2 rounded-md border px-3 py-1.5 type-ui transition-quick hover:bg-hover', chosen ? 'border-input bg-hover' : 'border-transparent')}>
                      {q.multiSelect
                        ? <Check className="-ml-1 mt-0.5" id={cid} checked={chosen} onChange={() => pick(qi, o.label)} />
                        : <Radio className="-ml-1 mt-0.5" id={cid} name={`${groupId}-${qi}`} checked={chosen} onChange={() => pick(qi, o.label)} />}
                      {/* The key hint reads before the option's words, so the reading order matches the key order 1, 2, 3. */}
                      <label htmlFor={cid} className="flex min-w-0 flex-1 items-start gap-2">
                        {qi === current ? <Kbd keys={String(oi + 1)} /> : null}
                        <span className="min-w-0 flex-1">
                          <span className="text-foreground">{o.label}</span>
                          {o.description ? <span className="block text-xs text-muted-foreground">{o.description}</span> : null}
                        </span>
                      </label>
                    </div>
                  );
                })}
                <div data-option="other" className={cn('-mx-3 flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 type-ui transition-quick hover:bg-hover',
                  p.other ? 'border-input bg-hover' : 'border-transparent')}>
                  {q.multiSelect
                    ? <Check className="-ml-1" checked={p.other} onChange={() => pickOther(qi)} aria-label={PERMISSION_ANSWER.otherLabel} />
                    : <Radio className="-ml-1" name={`${groupId}-${qi}`} checked={p.other} onChange={() => pickOther(qi)} aria-label={PERMISSION_ANSWER.otherLabel} />}
                  {qi === current ? <Kbd keys={String(q.options.length + 1)} /> : null}
                  <span className="shrink-0 text-foreground">{PERMISSION_ANSWER.otherLabel}</span>
                  <Input size="sm" ref={(el) => { otherRefs.current[qi] = el; }} type="text" aria-label={`${PERMISSION_ANSWER.otherLabel} answer for: ${q.question}`}
                    value={p.otherText} placeholder="Type your own answer" maxLength={PERMISSION_ANSWER.messageMaxChars}
                    onFocus={() => { if (!p.other) pickOther(qi, false); }}
                    onChange={(e) => { const v = e.target.value; update(qi, (x) => ({ ...x, otherText: v, other: true, labels: q.multiSelect ? x.labels : [] })); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } }}
                    className="min-w-0 flex-1" />
                </div>
              </div>
              {q.options.some((o) => o.preview) ? (() => {
                const shown = q.options.find((o) => o.label === (looked[qi] ?? p.labels[0]))
                  ?? q.options.find((o) => /\(recommended\)/i.test(o.label) && o.preview) ?? q.options.find((o) => o.preview) ?? q.options[0]!;
                return (
                  <div data-option-preview-area className="flex min-w-0 flex-col gap-1">
                    <span className="type-meta text-muted-foreground">{APPROVAL_CARD.copy.previewLabel(shown.label)}</span>
                    {shown.preview ? (
                      <pre data-option-preview={shown.label} tabIndex={0} aria-label={APPROVAL_CARD.copy.previewLabel(shown.label)}
                        className="code-well min-h-28 whitespace-pre-wrap break-words rounded-md border border-border bg-background px-3 py-2 type-code text-foreground focus-ring">{shown.preview}</pre>
                    ) : <p data-option-preview-none className="min-h-28 rounded-md border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">{APPROVAL_CARD.copy.previewNone}</p>}
                  </div>
                );
              })() : null}
              </div>
            </fieldset>
          );
        })}
      </div>
      {missing && !complete ? <p data-testid="question-pick-note" role="alert" className="mt-2 text-xs text-muted-foreground">{PERMISSION_ANSWER.pickAnswer}</p> : null}
      {reason ? (
        <ReasonBox label={APPROVAL_FLOW.copy.skipWhy(agent)} placeholder="e.g. Just pick the simplest option" submitLabel={stopped ? STOPPED_ASK.copy.denyWhy : APPROVAL_FLOW.copy.skip}
          onSubmit={(t) => answer('deny', { message: denyMessage(t) })} onClose={() => setReason(false)} />
      ) : null}
    </CardShell>
  );
}
