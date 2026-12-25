import { PERMISSION_ANSWER } from '#config';
import { APPROVAL_CARD } from '@idx/protocol/config-approval-card';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import type { Permission, PermissionAnswerExtra, PermissionDecision, PermissionMode } from '../host/rpc';
import { useActions } from '../store/context';
import { useClaudeDefaults } from '../store/claudeDefaults';
import { Button, Card, StatusGlyph } from '../ui';
import { ElicitationCard } from './ElicitationCard';
import { LazyMarkdown as Markdown } from './LazyMarkdown';
import { str } from './toolSteps';
import { QuestionCard } from './QuestionCard';
import { type RiskLevel } from './risk';
import { focusCardIfIdle, guardKeyboard, refocusCard, useArmed } from './cardFocus';
import { scrollParent } from './useHistoryPaging';
import { ApprovalCard } from '../approval/ApprovalCard';
import { useAgentName, AutoAllowNote, HeldLine, KeyHint, ReasonBox, RiskLine, StoppedNote, useCardKeys, useKeysLive } from '../approval/parts';
import { hasTyped, typedId } from '../store/typedDrafts';

// ticket 1163: the small parts moved to approval/parts.tsx and the danger rules to chat/risk.ts; they stay importable from here.
export { AutoAllowNote, HeldLine, ReasonBox, RiskLine, StoppedNote };
export { questionAnswers } from './QuestionCard';
export { commandIrreversible, isSeriousRequest, permissionDanger } from './risk';

/*
 * Permission requests (parity gap 4, ticket 64). Three cards:
 * - a tool permission (Allow / Always allow / Deny, plus "Deny with a note…"; ApprovalCard),
 * - plan approval for ExitPlanMode (the plan as Markdown and the terminal's three choices, no "Always"),
 * - AskUserQuestion (each question's options as choices, single or multi-select, plus "Other"; no Deny: "Don't answer", with a note).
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
export function CardShell({ label, tone, icon, title, enter, sessionId, risk, who, lead, footer, tall = false, keysLive, children }: {
  /** ticket 2018: `useKeysLive` of a card whose buttons carry key numbers. */
  keysLive?: { 'data-keys-live'?: '' };
  /** ticket 2004: something long to read (a plan): above the message box it takes the height the window allows, not a share of it. */
  tall?: boolean;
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
    if (!el) return;
    // ticket 1949: above the message box the card's share is of the window; the slot around it is only as tall as the card.
    if (el.closest('[data-request-dock]')) {
      if (!footer) return;
      const size = () => el.style.setProperty('--card-max', `${Math.max(APPROVAL_CARD.minPx, Math.floor(tall ? window.innerHeight - APPROVAL_CARD.tallAroundPx : window.innerHeight * APPROVAL_CARD.dockShare))}px`);
      size();
      window.addEventListener('resize', size);
      return () => window.removeEventListener('resize', size);
    }
    const scroller = scrollParent(el);
    if (!scroller) return;
    // ticket 1738: the room is what the thread shows, less the column's own top and bottom padding, so the whole card (footer included) fits in view.
    const fit = () => {
      if (!footer || scroller.clientHeight <= 0) return;
      const col = el.parentElement ? getComputedStyle(el.parentElement) : null;
      const pad = col ? (parseFloat(col.paddingTop) || 0) + (parseFloat(col.paddingBottom) || 0) : 0;
      el.style.setProperty('--card-max', `${Math.max(APPROVAL_CARD.minPx, Math.floor((scroller.clientHeight - pad) * APPROVAL_CARD.maxShare))}px`);
    };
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
      data-stripe={risk ? STRIPE_OF[risk] : 'ask'} {...keysLive} {...(tall ? { 'data-tall': '' } : {})} tabIndex={-1} className={cn('request-card flex flex-col pl-5 outline-none focus-ring', footer !== undefined && 'max-h-(--card-max)', enter && 'animate-message-in')}>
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
  const [keep, setKeep] = useState(() => hasTyped(typedId.why(permission.id)));
  const plan = str(permission.input, 'plan') ?? '';
  const claudeDefault = useClaudeDefaults((d) => d.defaults?.permissionMode ?? null);
  const choices = planChoices(autoModeAvailable(permission.suggestions, claudeDefault));

  const armed = useArmed(permission.id);
  const keysLive = useKeysLive(active);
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
    <CardShell tall keysLive={keysLive} label="Plan approval" who={agent} tone="neutral" enter={enter} sessionId={permission.sessionId} icon={<StatusGlyph kind="plan" label="Plan" />} title={APPROVAL_CARD.copy.titles.plan}
      footer={
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {choices.map((c, i) => (
            <Button key={c.id} ref={i === 0 ? firstRef : undefined} size="md" variant={i === 0 ? 'primary' : i === 1 ? 'secondary' : 'ghost'}
              data-choice={c.id} aria-expanded={c.mode === null ? keep : undefined} onClick={guardKeyboard(armed, () => choose(c))}>
              {c.mode === null ? `${c.label} (tell ${agent} what to change)` : c.label}
              <KeyHint keys={PERMISSION_ANSWER.planKeys[i] ?? ''} tone={i === 0 ? 'on-primary' : 'default'} />
            </Button>
          ))}
        </div>
      }>
      <div data-plan className="mt-3 rounded-lg border border-border bg-background px-4 py-3">
        {plan ? <Markdown text={plan} /> : <p className="text-sm text-muted-foreground">{agent} did not include a plan.</p>}
      </div>
      <StoppedNote sessionId={permission.sessionId} />
      {keep ? (
        <ReasonBox draftId={typedId.why(permission.id)} label={`What should ${agent} change in the plan?`} placeholder="e.g. Use a Makefile target instead of a script" submitLabel="Keep planning" allowEmpty
          onSubmit={(t) => answer('deny', { message: t.trim() ? `${PERMISSION_ANSWER.keepPlanning}\n${PERMISSION_ANSWER.keepPlanningFeedbackPrefix}\n${t.trim()}` : PERMISSION_ANSWER.keepPlanning })}
          onClose={() => { setKeep(false); refocusCard(firstRef.current); }} />
      ) : null}
    </CardShell>
  );
}
