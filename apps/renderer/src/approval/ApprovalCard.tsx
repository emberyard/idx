import { APPROVALS, NEEDS_YOU, RENDERER, STOPPED_ASK } from '#config';
import { APPROVAL_CARD, APPROVAL_FLOW, SERIOUS_APPROVAL } from '@idx/protocol/config-approval-card';
import { heldShellSteps, isAppDataHold } from '@idx/protocol/bypass-policy';
import { alwaysLabel, alwaysScope, describeCommand, type CommandStep } from '@idx/protocol/command-steps';
import { commandTitle, titleInPlace } from '@idx/protocol/command-title';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { useNow } from '../lib/useNow';
import type { Permission } from '../host/rpc';
import { CodeWell, WholeCommand } from '../chat/CommandSteps';
import { focusCardIfIdle, focusIsIdle, guardKeyboard, refocusCard, useArmed } from '../chat/cardFocus';
import { HoldAllow } from '../chat/HoldAllow';
import { useStoppedChat } from '../chat/stoppedAsk';
import { mcpName, str, toolTitle } from '../chat/toolSteps';
import { toolSummary } from '../chat/tools';
import { isQuickChat, sessionLabel } from '../store/selectors';
import { useIdx } from '../store/context';
import { Button, Tooltip } from '../ui';
import { Truncate, useOverflowing } from '../ui/Truncate';
import { CliMark } from '../ui/CliMark';
import { useAgentName, AutoAllowNote, denyMessage, HeldLine, KEY, KEYS, KeyHint, PermissionBody, ReasonBox, StoppedNote, useCardKeys, useKeysLive } from './parts';
import { hasTyped, typedId } from '../store/typedDrafts';
import { CardFrame, FrameHead, RiskChipView, RiskLabel } from './CardFrame';
import { judgeContextOf, riskHint, riskReason, riskTier } from './riskWord';
import { setCardUndoVisible } from './PendingAllowWatch';
import { useAnswerFlow } from './useAnswerFlow';

/**
 * ticket 1163: THE approval card (a tool request). One component, two forms: `full` in the chat, `row` in the Inbox.
 * Fixed slots, right-aligned, on every surface: Deny, then Allow (or Review, or Hold to allow) rightmost. Nothing else takes them.
 * Friction scales with risk (`useAnswerFlow`): Low = Allow + 5 s Undo; Medium = Allow, see the whole command, Allow again;
 * High = Review, then hold 1.2 s. A key press meant for the message box never answers: keys run only when nothing else has focus
 * (ticket 384), and neither they nor a Space / Enter press count for APPROVALS.armMs after the card appears.
 */
export interface ApprovalCardProps {
  permission: Permission;
  variant: 'full' | 'row';
  active: boolean;
  /** The request arrived live, so the card rises in once. */
  enter?: boolean;
  /** The Inbox row names the project only when the waiting requests come from more than one (ticket 1183 RM-42). */
  showProject?: boolean;
  /** Allow is the one filled button of its view; a card that is not the focused one draws it quiet. */
  primary?: boolean;
}

/** The two answer slots keep one width in every state, so Allow never moves under the pointer. */
const SLOT = 'min-w-24';
/** Inbox rows: every Deny / Allow is one fixed width, so the buttons of every card share two columns whatever the variant. */
const SLOT_ROW = 'w-44';

/** The risk chip: shape (icon) plus word, never colour alone (drawn by `CardFrame`'s `RiskChipView`). */
export function RiskChip({ permission }: { permission: Permission }) {
  const tier = riskTier(permission);
  // ticket 1183: the sentence that sat under every High card ("never offers always allow") lives in the chip's hover text.
  const hint = tier === 'high' ? `${riskHint(permission)}. ${APPROVAL_FLOW.copy.highNote}` : riskHint(permission);
  return <RiskChipView tier={tier} hint={hint} />;
}

/** What the answer row says once the answer has gone. */
function sentWord(decision: 'allow' | 'deny' | 'always' | null, resuming: boolean): string {
  if (resuming) return STOPPED_ASK.copy.resuming;
  return decision === 'deny' ? APPROVAL_FLOW.copy.denied : decision === 'always' ? APPROVAL_FLOW.copy.alwaysAllowed : APPROVAL_FLOW.copy.allowed;
}

export function ApprovalCard({ permission, variant, active, enter: enterProp = false, showProject = true, primary = true }: ApprovalCardProps) {
  const [enter] = useState(enterProp);
  const flow = useAnswerFlow(permission);
  const { tier, state } = flow;
  const sectionRef = useRef<HTMLElement>(null);
  const [reason, setReason] = useState(() => hasTyped(typedId.why(permission.id)));
  const [showAll, setShowAll] = useState(false);
  const { stopped, resuming } = useStoppedChat(permission.sessionId);
  const armed = useArmed(permission.id);
  const keysLive = useKeysLive(active);

  const cli = useIdx((s) => s.sessions[permission.sessionId]?.kind ?? 'claude');
  const bypass = useIdx((s) => s.sessions[permission.sessionId]?.permissionMode === 'bypass');
  const hasDraft = useIdx((s) => (s.composerDrafts[permission.sessionId] ?? '').trim() !== '');
  const agent = useAgentName(permission.sessionId);
  // ticket 2018: where it runs, for the title. A chat with no project has no name to say.
  const place = useIdx((s) => { const p = s.projects[s.sessions[permission.sessionId]?.projectId ?? '']; return p && !isQuickChat(p) ? p.name : null; });

  const command = permission.tool === 'Bash' ? str(permission.input, 'command') : null;
  const steps = command ? describeCommand(command) : null;
  const high = tier === 'high';
  const allowAlways = permission.allowAlways !== false && !stopped && !high && variant === 'full';

  // ticket 384: the card itself takes focus only when nothing else has it (never the composer, never Allow).
  useEffect(() => { if (active) focusCardIfIdle(sectionRef.current); }, [active, permission.id]);
  useEffect(() => {
    if (state !== 'undo') return;
    setCardUndoVisible(permission.id, true);
    return () => setCardUndoVisible(permission.id, false);
  }, [state, permission.id]);
  useCardKeys(active, permission.id, (e) => {
    if (e.key === 'Escape') {
      if (state !== 'confirm' && state !== 'review') return false;
      flow.cancel();
      refocusCard(sectionRef.current);
      return true;
    }
    const d = KEY[e.key];
    if (!d || resuming) return false;
    if (state === 'undo') {
      if (d === 'deny') { flow.press('deny', undefined, 'key'); return true; }
      if (d !== 'allow') return false;
      flow.press('allow', undefined, 'key');
      return true;
    }
    if (state === 'sent') return false;
    if (d === 'always' && (!allowAlways || state === 'confirm' || state === 'review')) return false;
    if (d === 'deny' && state === 'confirm') { flow.cancel(); return true; }
    flow.press(d, undefined, 'key');
    return true;
  }, [permission.id]);
  // Undo with the keyboard, only when nothing else has focus (⌘Z in the message box undoes typing, not an answer).
  useEffect(() => {
    if (!active || state !== 'undo') return;
    const h = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && focusIsIdle()) { e.preventDefault(); flow.undo(); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [active, state, flow]);
  // The countdown reads the shared clock (no private interval) and only ticks while the Undo line shows.
  useNow(state === 'undo' ? APPROVALS.secondMs : 0);
  const age = useNow(variant === 'row' ? RENDERER.ageTickMs : 0);

  const heldSteps = command && permission.held ? heldShellSteps(command, { cwd: '/', home: '/' }) : [];
  const mcp = mcpName(permission.tool);
  const name = permission.displayName ?? (mcp ? toolTitle(permission.tool) : permission.tool);
  // ticket 218: a title that is only the command again is not a title.
  const bare = (t: string): string => t.trim().replace(/^Execute\s+/, '').replace(/^`([\s\S]*)`$/, '$1').trim();
  const isCommand = (t: string): boolean => bare(t) === toolSummary(permission.tool, permission.input).trim() || (command !== null && bare(t) === command.trim());
  const ownTitle = permission.title && !isCommand(permission.title) ? permission.title : null;
  // ticket 1259: one plain line that says the thing ("Run tests"); the agent is named in the small line above it.
  const what = steps && command ? commandTitle(command, judgeContextOf(permission), heldSteps.map((h) => h.text)) : ownTitle ?? `Allow ${name}?`;
  // An Inbox row names the project on its own small line.
  const title = steps && command && variant === 'full' ? titleInPlace(what, command, place, judgeContextOf(permission)) : what;
  const rawNote = permission.description ?? permission.decisionReason ?? (steps ? (ownTitle ?? str(permission.input, 'description') ?? str((permission.input as { raw?: unknown } | null)?.raw, 'description')) : null);
  const note = rawNote && !isCommand(rawNote) && rawNote.trim() !== title && (steps !== null || rawNote !== ownTitle) ? rawNote : null;
  const scope = alwaysScope(cli, permission);
  // ticket 2023: what "always" covers is said once: the button says "For this chat", so its hover does not say it again.
  const scopeHint = scope.hint === APPROVAL_CARD.copy.alwaysHintChat && alwaysLabel(scope).startsWith('For this chat') ? APPROVAL_CARD.copy.alwaysOthersAsk : scope.hint;

  const unfold = state === 'confirm' || state === 'review';
  const plainStep = !!steps && !!command && steps.steps.length === 1 && !permission.held && !command.includes('\n') && command.length <= APPROVAL_CARD.collapsedChars && steps.steps[0]!.text.split('\n').length <= APPROVAL_CARD.collapsedLines;
  const compact = variant === 'row' && !unfold;
  const reasonText = riskReason(permission);
  const send = (d: 'allow' | 'deny' | 'always', how: 'pointer' | 'key') => guardKeyboard(armed, () => flow.press(d, undefined, how));
  const click = (d: 'allow' | 'deny' | 'always') => (e: { detail: number }) => send(d, e.detail === 0 ? 'key' : 'pointer')(e);
  const allowLabel = stopped ? (resuming ? STOPPED_ASK.copy.resuming : STOPPED_ASK.copy.allow) : APPROVAL_FLOW.copy.allow;
  const denyLabel = stopped ? STOPPED_ASK.copy.deny : APPROVAL_FLOW.copy.deny;
  const riskChipHint = tier === 'high' ? `${riskHint(permission)}. ${APPROVAL_FLOW.copy.highNote}` : riskHint(permission);
  const canAnswer = (state === 'idle' || state === 'failed') && !resuming;

  const [expandable, setExpandable] = useState(false);
  const showAllButton = compact && expandable ? <Button size="xs" variant="quiet" data-testid="approval-show-all" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>{showAll ? APPROVAL_CARD.copy.showLess : APPROVAL_CARD.copy.showAllLines}</Button> : null;
  const rowLine = variant === 'row' ? <RowHead permission={permission} now={age} showProject={showProject} extra={showAllButton} /> : null;
  const reasonLine = permission.held
    ? <HeldLine held={permission.held} {...(variant === 'row' ? { className: 'mt-1' } : {})} />
    : reasonText ? (
      <Tooltip label={riskHint(permission)} className="block w-full">
        <p data-risk-reason={permission.risk?.level} aria-description={riskHint(permission)} className="mt-1 type-ui text-muted-foreground">{reasonText}</p>
      </Tooltip>
    ) : null;

  const slot = compact ? SLOT_ROW : SLOT;
  const answerRow = state === 'undo' ? (
        <div data-testid="approval-undo-line" role="status" className={cn('flex min-w-0 flex-wrap items-center justify-end gap-2', compact ? 'ml-auto shrink-0' : 'mt-4 w-full')}>
          <span className="min-w-0 flex-1 text-sm text-muted-foreground">{APPROVAL_FLOW.copy.allowing(flow.secondsLeft(Date.now()))}</span>
          <Button size="md" variant="secondary" data-testid="approval-deny" className={slot} onClick={click('deny')}>{denyLabel}</Button>
          <Button size="md" variant="secondary" data-testid="approval-undo" className={slot} onClick={flow.undo}>{APPROVAL_FLOW.copy.undo}</Button>
          <Tooltip label={APPROVAL_FLOW.copy.sendNow} keys={KEYS.allow}><Button size="md" variant="primary" data-testid="approval-send-now" className={slot} onClick={(e) => guardKeyboard(armed, () => flow.sendNow(e.detail === 0 ? 'key' : 'pointer'))(e)}>{APPROVAL_FLOW.copy.sendNow}</Button></Tooltip>
        </div>
      ) : state === 'sent' ? (
        <p data-testid="approval-sent" role="status" className="mt-3 text-right text-sm text-muted-foreground">{sentWord(flow.decision, resuming)}</p>
      ) : reason ? null : (
        // While the note box is open it carries the one Deny (Enter) and Close (Esc): a second Deny above it would send without the note.
        <div data-answer-row className={cn('flex min-w-0 items-center gap-2', compact ? 'ml-auto shrink-0' : 'mt-4 w-full')}>
        <div data-permission-actions data-testid="approval-actions" className="flex min-w-0 shrink-0 items-center justify-end gap-2">
          {state === 'confirm' ? (
            <>
              <Button size="md" variant="secondary" data-testid="approval-not-now" className={slot} onClick={() => { flow.cancel(); refocusCard(sectionRef.current); }}>{APPROVAL_FLOW.copy.notNow}</Button>
              <Tooltip label={allowLabel} keys={KEYS.allow}><Button size="md" variant="primary" data-testid="approval-allow" className={slot} disabled={resuming} onClick={click('allow')}>{allowLabel} <KeyHint keys={KEYS.allow} tone="on-primary" /></Button></Tooltip>
            </>
          ) : (
            <>
              <Tooltip label={denyLabel} keys={KEYS.deny}><Button size="md" variant="secondary" data-testid="approval-deny" className={slot} disabled={resuming} onClick={click('deny')}>{denyLabel} <KeyHint keys={KEYS.deny} /></Button></Tooltip>
              {state === 'review' ? (
                <HoldAllow armed={armed} disabled={resuming} className={slot} onDone={flow.holdDone} />
              ) : high ? (
                <Tooltip label={SERIOUS_APPROVAL.copy.review} keys={KEYS.allow}><Button size="md" variant="primary" data-testid="approval-review" data-review disabled={resuming} className={slot} onClick={click('allow')}>
                  {SERIOUS_APPROVAL.copy.review} <KeyHint keys={KEYS.allow} tone="on-primary" /></Button></Tooltip>
              ) : (
                <Tooltip label={allowLabel} keys={KEYS.allow}><Button size="md" variant={primary ? 'primary' : 'secondary'} data-testid="approval-allow" className={slot} disabled={resuming} onClick={click('allow')}>{allowLabel} <KeyHint keys={KEYS.allow} tone={primary ? 'on-primary' : 'default'} /></Button></Tooltip>
              )}
            </>
          )}
        </div>
          {/* Secondary answers: after the slots in tab order, drawn at the row's left edge, away from Allow (Always allow is a permanent grant, review
              N2-97-02). ticket 2004: the chat card shows them at rest, so the note and Always allow are found; an Inbox row on hover or focus. */}
          {(canAnswer || state === 'review') && !reason ? (
            <div {...(compact ? { 'data-reveal': '' } : {})} data-testid="approval-secondary" className="order-first mr-auto -ml-2 flex min-w-0 flex-1 flex-wrap items-center gap-1 transition-quick">
              {state === 'review' ? <Button size="sm" variant="quiet" className="type-meta" data-testid="approval-not-now" data-review-close onClick={() => { flow.cancel(); refocusCard(sectionRef.current); }}>{SERIOUS_APPROVAL.copy.notNow}</Button> : null}
              {allowAlways && state !== 'review' ? (
                <Tooltip className="min-w-0 max-w-full" label={'patterns' in scope ? `${scope.patterns.join(', ')}. ${scopeHint}` : scopeHint} keys={KEYS.always}>
                  <Button size="sm" variant="quiet" data-testid="approval-always" data-always-scope={scope.kind}
                    className="type-meta max-w-full" onClick={click('always')}>
                    <span className="min-w-0 truncate">{alwaysLabel(scope)}</span>
                  </Button>
                </Tooltip>
              ) : null}
              <Button size="sm" variant="quiet" className="type-meta" data-testid="approval-deny-note" aria-expanded={false} onClick={() => setReason(true)}>{APPROVAL_FLOW.copy.denyNote}</Button>
            </div>
          ) : null}
        </div>
      );

  return (
    <CardFrame ref={sectionRef} tier={tier} variant={variant} enter={enter} aria-label="Permission request" data-testid="approval-card" data-state={state}
      {...(variant === 'full' ? { className: 'flex min-h-0 flex-col' } : {})}
      data-layout={compact ? 'two-line' : undefined} data-permission-card={permission.sessionId} {...keysLive} {...(variant === 'row' && active ? { 'data-selected': '' } : {})} {...(permission.risk ? { 'data-risk-level': permission.risk.level } : {})}>
      {compact ? (
        <div data-testid="inbox-two-line" className="flex flex-col gap-1">
          {rowLine}
          {/* ticket 1259: the chat card in the Inbox: the small line (risk · where · chat · Show all · age), the plain title, then the
              command with Deny and Allow pinned to one right column. */}
          <p data-headline data-plain-ask className="min-w-0 truncate card-title">{title}</p>
          <div data-inbox-action-line className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
            <RowCommand permission={permission} command={command} showAll={showAll} onExpandable={setExpandable} className="mt-0 min-w-0 w-full text-muted-foreground" expandable={Boolean(reasonLine)} />
            <div className="min-w-0 justify-self-end">{answerRow}</div>
          </div>
          {showAll ? reasonLine : null}
          {reason ? (
            <ReasonBox draftId={typedId.why(permission.id)} label={`Tell ${agent} why, or what to do instead`} placeholder="e.g. Don't delete it, archive it instead" submitLabel={stopped ? STOPPED_ASK.copy.denyWhy : APPROVAL_FLOW.copy.deny}
              onSubmit={(t) => flow.press('deny', { message: denyMessage(t) })} onClose={() => { setReason(false); refocusCard(sectionRef.current); }} />
          ) : null}
        </div>
      ) : (
        <>
          {variant === 'full' ? <FrameHead tier={tier} title={title} hint={riskChipHint} who={APPROVAL_CARD.copy.asker(agent, permission.worker)} /> : <>{rowLine}<p data-headline className="mt-1 min-w-0 card-title">{title}</p></>}
          {/* ticket 1953: in the slot above the box only this part scrolls, so Allow and Deny stay in view after Show more lines or Review. */}
          <div data-card-body className={cn(variant === 'full' && 'min-h-12 max-h-[40dvh] overflow-y-auto overscroll-contain')}>
          {variant === 'full' && note ? <p data-note className="mt-1 type-ui text-muted-foreground">{note}</p> : null}
          {reasonLine}
          {state === 'confirm' ? <p data-testid="approval-confirm" role="status" className="mt-3 text-sm font-medium text-foreground">{APPROVAL_FLOW.copy.confirmTitle}</p> : null}
          {steps && command && plainStep ? <CodeWell text={steps.steps[0]!.text} step={steps.steps[0]!} calm={tier === 'low'} />
            : steps && command ? <WholeCommand command={command} d={steps} held={heldSteps} pinHeld={!isAppDataHold(permission.held?.key)} expanded={unfold} calm={tier === 'low'} /> : <PermissionBody permission={permission} />}
          {permission.held ? null : bypass && variant === 'full' ? <p data-bypass-note className="mt-2 text-xs text-muted-foreground">{APPROVAL_CARD.copy.bypassNote(agent)}</p> : null}
          </div>
          {answerRow}
          {state === 'review' ? <p data-hold-hint className="mt-2 text-right type-caption text-muted-foreground">{SERIOUS_APPROVAL.copy.holdDuration(SERIOUS_APPROVAL.holdMs)}</p> : null}
          {flow.error && state === 'failed' ? <p data-testid="approval-error" role="alert" className="mt-2 text-right text-sm text-error-foreground">{flow.error}</p> : null}
          {flow.note ? <p data-testid="approval-note" role="status" className="mt-2 text-right text-sm text-muted-foreground">{flow.note}</p> : null}
          {reason ? (
            <ReasonBox draftId={typedId.why(permission.id)} label={`Tell ${agent} why, or what to do instead`} placeholder="e.g. Don't delete it, archive it instead" submitLabel={stopped ? STOPPED_ASK.copy.denyWhy : APPROVAL_FLOW.copy.deny}
              onSubmit={(t) => flow.press('deny', { message: denyMessage(t) })} onClose={() => { setReason(false); refocusCard(sectionRef.current); }} />
          ) : null}
          {variant === 'full' ? <StoppedNote sessionId={permission.sessionId} /> : null}
          {variant === 'full' && !stopped && state !== 'sent' && state !== 'undo' ? <AutoAllowNote at={permission.autoAllowAt} /> : null}
          {variant === 'full' && hasDraft && state !== 'sent' ? <p data-testid="approval-composer-note" className="mt-2 text-right text-xs text-muted-foreground">{APPROVAL_FLOW.copy.composerNote}</p> : null}
        </>
      )}
    </CardFrame>
  );
}

/** Row form, line 1: project · CLI mark (only if not the default) · chat title · age since it started waiting. */
function RowHead({ permission, now, showProject, extra = null }: { permission: Permission; now: number; showProject: boolean; /** Sits beside the age in the title row (Show all). */ extra?: ReactNode }) {
  const session = useIdx((s) => s.sessions[permission.sessionId]);
  const project = useIdx((s) => (session ? s.projects[session.projectId]?.name : undefined));
  const waited = Math.max(0, (now || Date.now()) - permission.ts);
  const tier = riskTier(permission);
  const hint = tier === 'high' ? `${riskHint(permission)}. ${APPROVAL_FLOW.copy.highNote}` : riskHint(permission);
  // ticket 1259: the Inbox row's small line matches the chat card's ("Medium risk · Repo · Composer"), with Show all and the age at the right.
  return (
    <div data-testid="approval-row-head" className="flex min-h-6 min-w-0 items-center gap-1.5 group-label">
      <RiskLabel tier={tier} hint={hint} />
      {showProject && project ? <><span aria-hidden className="text-muted-foreground">·</span><Truncate text={project} className="max-w-1/3 text-muted-foreground" /></> : null}
      <span aria-hidden className="text-muted-foreground">·</span>
      {session ? <CliMark session={session} /> : null}
      <Truncate text={session ? `${sessionLabel(session)}${permission.worker ? ` · ${permission.worker}` : ''}` : NEEDS_YOU.label} className="flex-1 text-muted-foreground" />
      {extra}
      <time data-reveal-rest="" data-testid="approval-row-age" className="shrink-0 tabular-nums text-muted-foreground transition-quick">{formatAge(waited)}</time>
    </div>
  );
}

/**
 * Row form, line 3: what it asks. One mono line that gives up its MIDDLE when it does not fit ("pnpm --filter web test … --reporter=verbose":
 * the start says what it is, the end says how it ends), the whole text on hover (title) and, wrapped, in the expanded state (Show all).
 */
function RowCommand({ permission, command, showAll, onExpandable, className, expandable }: { permission: Permission; command: string | null; showAll: boolean; /** Tells the title row whether Show all is owed (it lives there, beside the age). */ onExpandable: (owed: boolean) => void; className?: string; /** A reason or other detail is waiting behind Show all. */ expandable?: boolean }) {
  const text = command ?? toolSummary(permission.tool, permission.input);
  const flat = text.replace(/\s+/g, ' ').trim();
  const head = useRef<HTMLSpanElement>(null);
  const cut = useOverflowing([head], [flat, showAll]);
  const long = expandable || text.includes('\n') || text.length > APPROVAL_CARD.collapsedChars / 3 || cut;
  const [start, end] = splitMiddle(flat);
  useLayoutEffect(() => { onExpandable(long); }, [long, onExpandable]);
  return (
    <div data-command className={cn('flex min-w-0 items-start gap-2', className)}>
      {showAll ? (
        <code data-testid="approval-command" data-clamped="false" className="min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere type-code text-foreground">{text}</code>
      ) : (
        <Tooltip label={text} className="min-w-0 flex-1">
          <code data-testid="approval-command" data-clamped="true" aria-description={text} className="flex min-w-0 flex-1 type-code text-foreground">
            <span ref={head} className="min-w-0 overflow-hidden text-ellipsis whitespace-pre">{start}</span>{end ? <span className="shrink-0 whitespace-pre">{end}</span> : null}
          </code>
        </Tooltip>
      )}
    </div>
  );
}

function splitMiddle(text: string): [string, string] {
  if (text.length <= APPROVAL_CARD.middleTailChars * 2) return [text, ''];
  const cutAt = text.length - APPROVAL_CARD.middleTailChars;
  const space = text.indexOf(' ', cutAt);
  const at = space === -1 ? cutAt : space + 1;
  return [text.slice(0, at), text.slice(at)];
}
