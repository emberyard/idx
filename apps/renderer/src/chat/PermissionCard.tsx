import { PERMISSION_ANSWER, STOPPED_ASK, WORDS } from '#config';
import { APPROVAL_CARD } from '@idx/protocol/config-approval-card';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Permission, PermissionMode } from '../host/rpc';
import { useActions } from '../store/context';
import { useClaudeDefaults } from '../store/claudeDefaults';
import { Button, StatusGlyph, Tooltip } from '../ui';
import { takeWords, useAnswerInBox, useBoxHasWords } from './boxWords';
import { ElicitationCard } from './ElicitationCard';
import { LazyMarkdown as Markdown } from './LazyMarkdown';
import { useOnBox } from './questionDock';
import { str } from './toolSteps';
import { QuestionCard } from './QuestionCard';
import { focusCardIfIdle, guardKeyboard, refocusCard, useArmed } from './cardFocus';
import { scrollParent } from './useHistoryPaging';
import { useStoppedChat } from './stoppedAsk';
import { ApprovalCard } from '../approval/ApprovalCard';
import { CardFrame, CardKind } from '../approval/CardFrame';
import { useAgentName, AutoAllowNote, HeldLine, KeyHint, ReasonBox, StoppedNote, useCardKeys, useKeysLive } from '../approval/parts';
import { hasTyped, typedId } from '../store/typedDrafts';

// ticket 1163: the small parts moved to approval/parts.tsx and the danger rules to chat/risk.ts; they stay importable from here.
export { AutoAllowNote, HeldLine, ReasonBox, StoppedNote };
export { questionAnswers } from './QuestionCard';
export { commandIrreversible, isSeriousRequest, permissionDanger } from './risk';

/*
 * Everything a chat can wait on (parity gap 4, ticket 64, 2032): one card family on the message box.
 * - a tool permission (ApprovalCard),
 * - plan approval for ExitPlanMode (the plan as Markdown in the thread, the choices on the box; no "Always"),
 * - AskUserQuestion (QuestionCard), - a form or a page a tool server asks for (ElicitationCard).
 * Keys 1/2/3 come from the shortcut table; Esc closes an open reason box.
 * ticket 384: a card never takes the keyboard from the composer and never focuses an answer button. Keys 1/2/3 answer only
 * when nothing else has focus (or focus is inside a card), and neither they nor a Space / Enter press on a button count
 * in the first APPROVALS.armMs after the card appears.
 */

/**
 * ticket 2032: a plan, a form or a page to open is the same card as a request: what kind of ask it is and who asks on the top line, a one-line title,
 * the middle (it alone scrolls when the card is capped), then the answers, which never scroll away.
 */
export function CardShell({ label, icon, title, enter, sessionId, who, footer, keysLive, children }: {
  /** ticket 2018: `useKeysLive` of a card whose buttons carry key numbers. */
  keysLive?: { 'data-keys-live'?: '' };
  /** Who asks, at the right of the top line. */
  who?: string | undefined;
  label: string; icon: ReactNode; title?: ReactNode; enter: boolean; sessionId?: string; children?: ReactNode;
  /** The answer buttons. */
  footer: ReactNode;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const { stopped } = useStoppedChat(sessionId ?? '');
  // A card never takes more than its share (of the window on the message box, of the thread when it stands at its end), and one that appears at the end
  // of the thread is scrolled into view with the text it refers to above it.
  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    if (el.closest('[data-request-dock]')) {
      const size = () => el.style.setProperty('--card-max', `${Math.max(APPROVAL_CARD.minPx, Math.floor(window.innerHeight * APPROVAL_CARD.dockShare))}px`);
      size();
      window.addEventListener('resize', size);
      return () => window.removeEventListener('resize', size);
    }
    const scroller = scrollParent(el);
    if (!scroller) return;
    // ticket 1738: the room is what the thread shows, less the column's own top and bottom padding, so the whole card (footer included) fits in view.
    const fit = () => {
      if (scroller.clientHeight <= 0) return;
      const col = el.parentElement ? getComputedStyle(el.parentElement) : null;
      const pad = col ? (parseFloat(col.paddingTop) || 0) + (parseFloat(col.paddingBottom) || 0) : 0;
      el.style.setProperty('--card-max', `${Math.max(APPROVAL_CARD.minPx, Math.floor((scroller.clientHeight - pad) * APPROVAL_CARD.maxShare))}px`);
    };
    fit();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    ro?.observe(scroller);
    const raf = requestAnimationFrame(() => { if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'end' }); });
    return () => { ro?.disconnect(); cancelAnimationFrame(raf); };
  }, []);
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
    <CardFrame ref={cardRef} tier="ask" aria-label={label} data-permission-card={sessionId} {...keysLive} enter={enter} className="max-h-(--card-max)">
      <header className="flex min-w-0 shrink-0 flex-col gap-2">
        <CardKind who={who}><span data-card-kind className="request-kind inline-flex items-center gap-2 text-attn-text [&_svg]:size-icon-status">{icon}{stopped ? `${STOPPED_ASK.copy.title} · ` : ''}{label}</span></CardKind>
        {title ? <h3 data-headline className="type-verb min-w-0 text-foreground">{title}</h3> : null}
      </header>
      {children ? (
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div ref={bodyRef} data-card-body onScroll={measure} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
          {more ? <div aria-hidden data-card-more className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-linear-to-t from-card to-transparent" /> : null}
        </div>
      ) : null}
      <div data-card-footer className="shrink-0">{footer}</div>
    </CardFrame>
  );
}

/** `enter`: the request arrived live (ticket 61), so it rises in once; one already waiting when the chat opens is just there. */
export function PermissionCard({ permission, active, enter: enterProp = false, plan }: { permission: Permission; active: boolean; enter?: boolean; /** The plan stands in the thread above (chat/RequestCards), not in the card. */ plan?: PlanInThread }) {
  const [enter] = useState(enterProp);
  if (permission.elicitation !== undefined) return <ElicitationCard permission={permission} active={active} enter={enter} />;
  if (permission.tool === 'ExitPlanMode') return <PlanCard permission={permission} active={active} enter={enter} thread={plan} />;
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

/** A plan drawn in the thread: whether any of it is on screen now, and how to bring it back. */
export interface PlanInThread { inView: boolean; read(): void }

/** ExitPlanMode: the plan in full as Markdown. */
export function PlanText({ permission, className }: { permission: Permission; className?: string }) {
  const agent = useAgent(permission.sessionId);
  const plan = str(permission.input, 'plan') ?? '';
  return <div data-plan className={className}>{plan ? <Markdown text={plan} /> : <p className="type-ui text-muted-foreground">{agent} did not include a plan.</p>}</div>;
}

/**
 * The plan's choices (permission-modes docs, "Review and approve a plan"): Keep planning on the left, the ways to approve on the right. Words typed in the
 * message box go with Keep planning, whose button then says so. With the plan in the thread and none of it on screen there is no way to approve, only Read plan.
 */
function PlanCard({ permission, active, enter, thread }: { permission: Permission; active: boolean; enter: boolean; thread?: PlanInThread | undefined }) {
  const actions = useActions();
  const agent = useAgent(permission.sessionId);
  const firstRef = useRef<HTMLButtonElement>(null);
  const [keep, setKeep] = useState(() => hasTyped(typedId.why(permission.id)));
  const onBox = useOnBox();
  const words = useBoxHasWords(permission.sessionId, onBox);
  const claudeDefault = useClaudeDefaults((d) => d.defaults?.permissionMode ?? null);
  const choices = planChoices(autoModeAvailable(permission.suggestions, claudeDefault));
  const readable = thread?.inView !== false;
  const { stopped } = useStoppedChat(permission.sessionId);

  const armed = useArmed(permission.id);
  const keysLive = useKeysLive(active);
  useEffect(() => { if (active) focusCardIfIdle(firstRef.current); }, [active, permission.id]);
  const keepPlanning = (typed: string, sent?: () => void) => {
    const message = typed.trim() ? `${PERMISSION_ANSWER.keepPlanning}\n${PERMISSION_ANSWER.keepPlanningFeedbackPrefix}\n${typed.trim()}` : PERMISSION_ANSWER.keepPlanning;
    void actions.answerPermission(permission.sessionId, permission.id, 'deny', { message }).then((delivered) => { if (delivered) sent?.(); });
  };
  const choose = (c: PlanChoice) => {
    if (c.mode !== null) { void actions.answerPermission(permission.sessionId, permission.id, 'allow', { mode: c.mode as PermissionMode }); return; }
    if (!onBox) { setKeep(true); return; }
    const w = takeWords(permission.sessionId);
    keepPlanning(w?.text ?? '', w?.sent);
  };
  // ticket 2032: typed words are the answer to a plan: Return keeps planning and sends them, and the send button says so.
  const keepChoice = choices.find((c) => c.mode === null);
  useAnswerInBox(permission.sessionId, active && words && keepChoice !== undefined, { label: WORDS.box.keepPlanningAndSend, own: false }, () => { if (armed() && keepChoice) choose(keepChoice); });
  useCardKeys(active, permission.id, (e) => {
    const i = (PERMISSION_ANSWER.planKeys as readonly string[]).indexOf(e.key);
    const c = choices[i];
    if (i < 0 || !c || (c.mode !== null && !readable)) return false;
    choose(c);
    return true;
  }, [permission.id, choices.length, readable]);
  const short = PERMISSION_ANSWER.planShort as Readonly<Record<string, string>>;
  const approve = choices.filter((c) => c.mode !== null);
  const key = (c: PlanChoice): string => PERMISSION_ANSWER.planKeys[choices.indexOf(c)] ?? '';

  return (
    <CardShell keysLive={keysLive} label={C_PLAN} who={APPROVAL_CARD.copy.asker(agent, permission.worker)} enter={enter} sessionId={permission.sessionId} icon={<StatusGlyph kind="plan" label={C_PLAN} />} {...(thread ? {} : { title: APPROVAL_CARD.copy.titles.plan })}
      footer={keep ? (
        <ReasonBox draftId={typedId.why(permission.id)} label={`What should ${agent} change in the plan?`} placeholder="e.g. Use a Makefile target instead of a script" submitLabel={WORDS.plan.keep} allowEmpty
          onSubmit={(t) => keepPlanning(t)} onClose={() => { setKeep(false); refocusCard(firstRef.current); }} />
      ) : (
        <div data-answer-row className="flex min-h-control flex-wrap items-center gap-2">
          <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
            {readable ? <span className="type-meta text-subtle-foreground">{WORDS.plan.approveWith}</span> : <Button size="sm" variant="secondary" data-testid="plan-read" onClick={() => thread?.read()}>{WORDS.plan.read}</Button>}
            {readable ? approve.map((c, i) => (
              <Tooltip key={c.id} label={c.label} keys={key(c)}>
                <Button ref={i === 0 ? firstRef : undefined} size="sm" variant={i === 0 ? 'primary' : 'secondary'} data-choice={c.id} aria-label={c.label} onClick={guardKeyboard(armed, () => choose(c))}>
                  {short[c.id] ?? c.label} <KeyHint keys={key(c)} tone={i === 0 ? 'on-primary' : 'default'} />
                </Button>
              </Tooltip>
            )) : null}
          </div>
          {choices.filter((c) => c.mode === null).map((c) => (
            <Button key={c.id} size="sm" variant="quiet" className="order-first -ml-3" data-choice={c.id} onClick={guardKeyboard(armed, () => choose(c))}>{words ? WORDS.box.keepPlanningAndSend : c.label} <KeyHint keys={key(c)} /></Button>
          ))}
        </div>
      )}>
      {thread && !stopped ? null : <>{thread ? null : <PlanText permission={permission} />}<StoppedNote sessionId={permission.sessionId} /></>}
    </CardShell>
  );
}
const C_PLAN = PHONE_V2.copy.risk.plan;
