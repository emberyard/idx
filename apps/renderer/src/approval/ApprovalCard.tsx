import { APPROVALS, NEEDS_YOU, RENDERER, STOPPED_ASK, WORDS } from '#config';
import { APPROVAL_CARD, APPROVAL_FLOW, SERIOUS_APPROVAL } from '@idx/protocol/config-approval-card';
import { heldShellSteps, isAppDataHold } from '@idx/protocol/bypass-policy';
import { alwaysLabel, alwaysScope, type AlwaysScope, type CommandDescription, describeCommand } from '@idx/protocol/command-steps';
import { commandTitle, titleInPlace } from '@idx/protocol/command-title';
import { ArrowLeft, ChevronDown } from 'lucide-react';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { useNow } from '../lib/useNow';
import type { Permission } from '../host/rpc';
import { takeWords, useBoxHasWords } from '../chat/boxWords';
import { CodeWell, WholeCommand } from '../chat/CommandSteps';
import { focusCardIfIdle, focusIsIdle, guardKeyboard, refocusCard, useArmed } from '../chat/cardFocus';
import { HoldAllow } from '../chat/HoldAllow';
import { useOnBox } from '../chat/questionDock';
import { useChatScope } from '../store/chatScope';
import { HOME_PAGE } from '@idx/protocol/config-home';
import { commandIrreversible } from '../chat/risk';
import { useStoppedChat } from '../chat/stoppedAsk';
import { EDIT_TOOLS, mcpName, str, toolTitle } from '../chat/toolSteps';
import { toolSummary } from '../chat/tools';
import { isQuickChat, sessionLabel } from '../store/selectors';
import { useIdx } from '../store/context';
import { Button, Tooltip } from '../ui';
import { Truncate, useOverflowing } from '../ui/Truncate';
import { CliMark } from '../ui/CliMark';
import { useAgentName, AutoAllowNote, denyMessage, HeldLine, KEY, KEYS, KeyHint, PermissionBody, ReasonBox, StoppedNote, useCardKeys, useKeysLive } from './parts';
import { hasTyped, typedId } from '../store/typedDrafts';
import { CardFrame, FrameHead, RiskLabel } from './CardFrame';
import { judgeContextOf, requestFolder, riskHint, riskReason, riskTier } from './riskWord';
import { setCardUndoVisible } from './PendingAllowWatch';
import { type PressHow, useAnswerFlow } from './useAnswerFlow';

/**
 * ticket 1163, 2032: THE request card (a tool request). One component, two forms: `full` on the message box, `row` in the Inbox.
 * One order on every step: the way back on the left; Deny, then Allow (or Review, or Hold to allow) rightmost. The card's foot stands on the message
 * box: where the Always allow row is gone (the second step, the Low countdown), the answers stand on its line, as drawn.
 * Friction scales with risk (`useAnswerFlow`): Low = Allow, then a short way back; Medium = Allow, then a second press that names what it lets
 * through; High = Review, then hold. Always allow says what it covers first and is granted only by its own button. A key press meant for the
 * message box never answers: keys run only when nothing else has focus (ticket 384), and neither they nor a Space / Enter press count for
 * APPROVALS.armMs after the card appears. Words typed in the message box go with Deny, whose button then says so.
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

/** Inbox rows: every Deny / Allow is one fixed width, so the buttons of every card share two columns whatever the variant. */
const SLOT_ROW = 'w-44';

/** What the answer row says once the answer has gone. */
function sentWord(decision: 'allow' | 'deny' | 'always' | null, resuming: boolean): string {
  if (resuming) return STOPPED_ASK.copy.resuming;
  return decision === 'deny' ? APPROVAL_FLOW.copy.denied : decision === 'always' ? APPROVAL_FLOW.copy.alwaysAllowed : APPROVAL_FLOW.copy.allowed;
}

/** The second press of a medium request names what it lets through; a line that does more than one kind of thing is only "run it". */
export function confirmWord(permission: Permission, steps: CommandDescription | null): string {
  const W = WORDS.request.confirmAllow;
  if (!steps) return EDIT_TOOLS.includes(permission.tool) ? W.files : permission.tool === 'WebFetch' || permission.tool === 'WebSearch' ? W.network : W.other;
  const kinds = [...new Set(steps.counted.map((s) => s.tag).filter((tag) => tag !== 'read'))];
  const only = kinds.length === 1 ? kinds[0] : undefined;
  return only === 'files' || only === 'network' || only === 'manage' ? W[only] : W.other;
}

/** The one rule Always allow would save, when it is a command and everything after it; else null. */
function ruleAndAfter(scope: AlwaysScope): string | null {
  if (scope.kind === 'patterns') return scope.patterns.length === 1 ? scope.patterns[0]! : null;
  return scope.kind === 'rules' && scope.patterns.length === 1 && scope.patterns[0]!.endsWith(' *') ? scope.patterns[0]!.slice(0, -2) : null;
}

/** ticket 2032: what Always allow covers and for how long, in words, before it can be granted. Everything it would save is listed, never cut. */
function AlwaysStep({ scope, agent }: { scope: AlwaysScope; agent: string }) {
  const W = WORDS.always;
  const rule = ruleAndAfter(scope);
  const list = 'patterns' in scope ? (rule ? [rule] : scope.patterns) : [];
  const covers = rule ? W.covers.startsWith(agent) : scope.kind === 'exact' ? (scope.command ? W.covers.exact(agent) : alwaysLabel(scope)) : scope.kind === 'tool' ? W.covers.tool(agent, scope.tool) : null;
  const C = APPROVAL_CARD.copy;
  const lasts = scope.hint === C.alwaysHintChat ? W.lasts.chat : scope.hint === C.alwaysHintProject ? W.lasts.project(agent) : scope.hint === C.alwaysHintUser ? W.lasts.user(agent) : `${scope.hint}.`;
  return (
    <div role="status" data-testid="approval-always-step" className="flex min-w-0 shrink-0 flex-col gap-1 border-t border-separator pt-2">
      <p className="type-verb text-foreground">{W.title}</p>
      {list.map((x) => <code key={x} className="type-code min-w-0 wrap-anywhere text-foreground">{x}</code>)}
      <p className="type-ui text-muted-foreground">{covers ? `${covers} ${lasts}` : lasts}</p>
    </div>
  );
}

export function ApprovalCard({ permission, variant, active, enter: enterProp = false, showProject = true, primary = true }: ApprovalCardProps) {
  const [enter] = useState(enterProp);
  const flow = useAnswerFlow(permission);
  const { tier, state } = flow;
  const sectionRef = useRef<HTMLElement>(null);
  // On the message box the words are typed there; a card with no box under it keeps its own field. One left open by an older version comes back.
  const onBox = useOnBox();
  const [reason, setReason] = useState(() => hasTyped(typedId.why(permission.id)));
  const [showAll, setShowAll] = useState(false);
  const { stopped, resuming } = useStoppedChat(permission.sessionId);
  const armed = useArmed(permission.id);
  const keysLive = useKeysLive(active);
  const words = useBoxHasWords(permission.sessionId, onBox);
  // ticket 2035: beside the Inbox list the page's own keys answer the picked request, so the card shows those.
  const reader = useChatScope()?.reader === true;
  const shown = reader ? HOME_PAGE.cardKeys : KEYS;

  const cli = useIdx((s) => s.sessions[permission.sessionId]?.kind ?? 'claude');
  const bypass = useIdx((s) => s.sessions[permission.sessionId]?.permissionMode === 'bypass');
  const agent = useAgentName(permission.sessionId);
  // ticket 2018: where it runs, for the title. A chat with no project has no name to say.
  const place = useIdx((s) => { const p = s.projects[s.sessions[permission.sessionId]?.projectId ?? '']; return p && !isQuickChat(p) ? p.name : null; });

  const command = permission.tool === 'Bash' ? str(permission.input, 'command') : null;
  const steps = command ? describeCommand(command) : null;
  const high = tier === 'high';
  const allowAlways = permission.allowAlways !== false && !stopped && !high && variant === 'full';
  const second = state === 'confirm' || state === 'review' || state === 'always';

  const back = () => { flow.cancel(); refocusCard(sectionRef.current); };
  const deny = (how: PressHow) => {
    const w = onBox ? takeWords(permission.sessionId) : null;
    flow.press('deny', w ? { message: denyMessage(w.text) } : undefined, how, w?.sent);
  };

  // ticket 384: the card itself takes focus only when nothing else has it (never the composer, never Allow).
  useEffect(() => { if (active) focusCardIfIdle(sectionRef.current); }, [active, permission.id]);
  useEffect(() => {
    if (state !== 'undo') return;
    setCardUndoVisible(permission.id, true);
    return () => setCardUndoVisible(permission.id, false);
  }, [state, permission.id]);
  useCardKeys(active, permission.id, (e) => {
    if (e.key === 'Escape') {
      if (!second) return false;
      back();
      return true;
    }
    const d = KEY[e.key];
    if (!d || resuming || state === 'sent') return false;
    if (d === 'deny') { deny('key'); return true; }
    // ticket 2032: the always key only opens the step that says what it covers. No key grants it, and in that step the Allow key does nothing.
    if (state === 'always' || (d === 'always' && (!allowAlways || second || state === 'undo'))) return false;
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

  const plainStep = !!steps && !!command && steps.steps.length === 1 && !permission.held && !command.includes('\n');
  const compact = variant === 'row' && !second;
  const reasonText = riskReason(permission);
  // Said only where it is known: a force push or a hard reset cannot be put back; of another command that changes things the app cannot tell.
  const undoWord = !command ? null : commandIrreversible(command) ? WORDS.request.cannotUndo : tier === 'medium' ? WORDS.request.unknownUndo : null;
  // Review and Always allow swap the button that was pressed for another: the focus it had goes to the card, so Esc and 3 work in the step.
  const send = (d: 'allow' | 'always') => (e: { detail: number }) => guardKeyboard(armed, () => { flow.press(d, undefined, e.detail === 0 ? 'key' : 'pointer'); if (canAnswer && (d === 'always' || high)) refocusCard(sectionRef.current); })(e);
  const sendDeny = (e: { detail: number }) => guardKeyboard(armed, () => deny(e.detail === 0 ? 'key' : 'pointer'))(e);
  const allowLabel = stopped ? (resuming ? STOPPED_ASK.copy.resuming : STOPPED_ASK.copy.allow) : tier === 'medium' ? WORDS.request.allowStep : WORDS.request.allow;
  const denyLabel = stopped ? (words ? STOPPED_ASK.copy.denyAndSend : STOPPED_ASK.copy.deny) : words ? WORDS.box.denyAndSend : WORDS.request.deny;
  const riskChipHint = tier === 'high' ? `${riskHint(permission)}. ${APPROVAL_FLOW.copy.highNote}` : riskHint(permission);
  const canAnswer = (state === 'idle' || state === 'failed') && !resuming;

  const [expandable, setExpandable] = useState(false);
  const showAllButton = compact && expandable ? <Button size="xs" variant="quiet" data-testid="approval-show-all" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>{showAll ? APPROVAL_CARD.copy.showLess : APPROVAL_CARD.copy.showAllLines}</Button> : null;
  const rowLine = variant === 'row' ? <RowHead permission={permission} now={age} showProject={showProject} extra={showAllButton} /> : null;
  const reasonLine = permission.held
    ? <HeldLine held={permission.held} />
    : reasonText || undoWord ? (
      <Tooltip label={riskHint(permission)} className="block w-full">
        <p data-risk-reason={permission.risk?.level} aria-description={riskHint(permission)} className="type-ui text-muted-foreground">{[reasonText && undoWord && !/[.!?]$/.test(reasonText) ? `${reasonText}.` : reasonText, undoWord].filter(Boolean).join(' ')}</p>
      </Tooltip>
    ) : null;

  const size = compact ? 'md' : 'sm';
  const slot = compact ? SLOT_ROW : '';
  const denyButton = <Tooltip label={denyLabel} keys={shown.deny}><Button size={size} variant="secondary" data-testid="approval-deny" className={slot} disabled={resuming} onClick={sendDeny}>{denyLabel} <KeyHint keys={shown.deny} /></Button></Tooltip>;
  const allowKey = <KeyHint keys={shown.allow} tone={primary ? 'on-primary' : 'default'} />;
  const answers = state === 'confirm' ? (
    <Tooltip label={confirmWord(permission, steps)} keys={shown.allow}><Button size={size} variant="primary" data-testid="approval-allow" data-arming={flow.arming || undefined} disabled={resuming} onClick={send('allow')}>{confirmWord(permission, steps)} <KeyHint keys={shown.allow} tone="on-primary" /></Button></Tooltip>
  ) : state === 'review' ? (
    <HoldAllow armed={armed} disabled={resuming} size={size} onDone={flow.holdDone} {...(reader ? { keys: null } : {})} />
  ) : state === 'always' ? (
    <Button size={size} variant="primary" data-testid="approval-always-grant" data-arming={flow.arming || undefined} onClick={guardKeyboard(armed, flow.grantAlways)}>{WORDS.always.grant}</Button>
  ) : state === 'undo' ? (
    <Tooltip label={APPROVAL_FLOW.copy.sendNow} keys={shown.allow}><Button size={size} variant="primary" data-testid="approval-send-now" className={slot} onClick={(e) => guardKeyboard(armed, () => flow.sendNow(e.detail === 0 ? 'key' : 'pointer'))(e)}>{APPROVAL_FLOW.copy.sendNow} <KeyHint keys={shown.allow} tone="on-primary" /></Button></Tooltip>
  ) : high ? (
    <Tooltip label={WORDS.request.reviewHelp} keys={shown.allow}><Button size={size} variant="danger" data-testid="approval-review" data-review disabled={resuming} className={slot} onClick={send('allow')}>{WORDS.request.review} <KeyHint keys={shown.allow} /></Button></Tooltip>
  ) : (
    <Tooltip label={allowLabel} keys={shown.allow}><Button size={size} variant={primary ? 'primary' : 'secondary'} data-testid="approval-allow" className={slot} disabled={resuming} onClick={send('allow')}>{allowLabel} {allowKey}</Button></Tooltip>
  );
  const undoLine = state === 'undo' ? (
    <>
      <span className="min-w-0 type-meta tabular-nums text-subtle-foreground">{APPROVAL_FLOW.copy.allowing(flow.secondsLeft(Date.now()))}</span>
      <Tooltip label={WORDS.request.takeBackHelp}><Button size={size} variant="secondary" data-testid="approval-undo" onClick={flow.undo}>{APPROVAL_FLOW.copy.undo}</Button></Tooltip>
    </>
  ) : null;
  const left = second ? (
    <Tooltip label={WORDS.request.backHelp}><Button size={size} variant="quiet" data-testid="approval-not-now" {...(state === 'review' ? { 'data-review-close': '' } : {})} className="-ml-3" onClick={back}><ArrowLeft aria-hidden className="size-icon-sm!" />{WORDS.request.back} <KeyHint keys="esc" /></Button></Tooltip>
  ) : undoLine ?? (!onBox && canAnswer ? (
    // No message box under this card (the Inbox, a Worker's ask): its own way to say what to do instead.
    <Button size="sm" variant="quiet" className={compact ? '' : '-ml-3'} data-testid="approval-deny-note" aria-expanded={false} onClick={() => setReason(true)}>{APPROVAL_FLOW.copy.denyNote}</Button>
  ) : null);
  const answerRow = state === 'sent' ? (
    <p data-testid="approval-sent" role="status" className="text-right type-meta text-muted-foreground">{sentWord(flow.decision, resuming)}</p>
  ) : reason ? null : (
    // While the note box is open it carries the one Deny (Enter) and Close (Esc): a second Deny above it would send without the note.
    <div data-answer-row {...(undoLine ? { 'data-testid': 'approval-undo-line', role: 'status' } : {})} className={cn('flex min-w-0 shrink-0 flex-wrap items-center gap-2', compact ? 'ml-auto' : 'min-h-control w-full')}>
      <div data-permission-actions data-testid="approval-actions" className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">{denyButton}{answers}</div>
      {/* After the answers in tab order, drawn at the row's left edge. In an Inbox row it shows on hover or focus. */}
      {left ? <div {...(compact && !undoLine ? { 'data-reveal': '' } : {})} data-testid="approval-secondary" className="order-first flex min-w-0 flex-wrap items-center gap-2 transition-quick">{left}</div> : null}
    </div>
  );
  const rule = ruleAndAfter(scope);
  const [beforeRule, afterRule] = rule ? WORDS.always.line(rule).split(rule) : ['', ''];
  // Low risk says what it covers on the line; Medium only that there is such a choice. Both open the step; neither grants.
  const alwaysRow = allowAlways && canAnswer && !reason ? (
    <div className="min-w-0 shrink-0 border-t border-separator pt-1.5" data-answer-row>
      <Tooltip className="-ml-3 max-w-[calc(100%+var(--spacing)*3)]" label={WORDS.always.openHelp} keys={KEYS.always}>
        <Button size="sm" variant="quiet" data-testid="approval-always" data-always-scope={scope.kind} aria-expanded={false} className="h-auto min-h-[calc(var(--spacing)*7.75)] max-w-full text-left whitespace-normal text-foreground" onClick={send('always')}>
          <span className="min-w-0 wrap-anywhere">{tier === 'medium' ? WORDS.always.open : rule ? <>{beforeRule}<code className="type-code text-caption">{rule}</code>{afterRule}</> : alwaysLabel(scope)}</span>
          <KeyHint keys={KEYS.always} />
          {tier === 'medium' ? <ChevronDown aria-hidden className="size-icon-status!" /> : null}
        </Button>
      </Tooltip>
    </div>
  ) : null;
  const folder = requestFolder(permission);
  const reasonBox = reason ? (
    <ReasonBox draftId={typedId.why(permission.id)} label={`Tell ${agent} why, or what to do instead`} placeholder="e.g. Don't delete it, archive it instead" submitLabel={stopped ? STOPPED_ASK.copy.denyAndSend : APPROVAL_FLOW.copy.deny}
      onSubmit={(t) => flow.press('deny', { message: denyMessage(t) })} onClose={() => { setReason(false); refocusCard(sectionRef.current); }} />
  ) : null;

  return (
    <CardFrame ref={sectionRef} tier={tier} variant={variant} enter={enter} aria-label="Permission request" data-testid="approval-card" data-state={state}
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
          {reasonBox}
        </div>
      ) : (
        <div className={variant === 'full' ? 'contents' : 'flex min-w-0 flex-col gap-2'}>
          {variant === 'full' ? <FrameHead tier={tier} title={title} hint={riskChipHint} lead={stopped ? STOPPED_ASK.copy.title : undefined} who={APPROVAL_CARD.copy.asker(agent, permission.worker)} /> : <>{rowLine}<p data-headline className="min-w-0 card-title">{title}</p></>}
          {/* ticket 1953: on the message box only this part scrolls, so Deny and Allow stay in view. */}
          <div data-card-body className={cn('flex min-w-0 flex-col gap-2', variant === 'full' && '-mt-1 min-h-12 max-h-[40dvh] overflow-y-auto overscroll-contain')}>
            {(variant === 'full' && (note || stopped)) || reasonLine ? (
              <div className="flex shrink-0 flex-col">
                {variant === 'full' && note ? <p data-note className="type-ui text-muted-foreground">{note}</p> : null}
                {reasonLine}
                {variant === 'full' ? <StoppedNote sessionId={permission.sessionId} /> : null}
              </div>
            ) : null}
            {steps && command && plainStep ? <CodeWell text={command.trim()} step={steps.steps[0]!} calm={tier === 'low'} />
              : steps && command ? <WholeCommand command={command} d={steps} held={heldSteps} pinHeld={!isAppDataHold(permission.held?.key)} calm={tier === 'low'} /> : <PermissionBody permission={permission} />}
            {state === 'review' ? (
              <div className="shrink-0">
                {folder ? <dl className="grid grid-cols-[calc(var(--spacing)*32)_minmax(0,1fr)] gap-x-2 type-meta"><dt className="text-subtle-foreground">{WORDS.request.folder}</dt><dd data-review-folder className="min-w-0 wrap-anywhere text-foreground">{folder}</dd></dl> : null}
                <p data-hold-hint className="mt-1 text-right type-meta text-subtle-foreground">{WORDS.request.holdNote(SERIOUS_APPROVAL.holdMs)}</p>
              </div>
            ) : null}
            {!permission.held && bypass && variant === 'full' ? <p data-bypass-note className="shrink-0 type-meta text-muted-foreground">{APPROVAL_CARD.copy.bypassNote(agent)}</p> : null}
          </div>
          {state === 'always' ? <AlwaysStep scope={scope} agent={agent} /> : null}
          {answerRow}
          {flow.error && state === 'failed' ? <p data-testid="approval-error" role="alert" className="text-right type-meta text-error-foreground">{flow.error}</p> : null}
          {flow.note ? <p data-testid="approval-note" role="status" className="text-right type-meta text-muted-foreground">{flow.note}</p> : null}
          {reasonBox}
          {variant === 'full' && !stopped && state !== 'sent' && state !== 'undo' ? <AutoAllowNote at={permission.autoAllowAt} /> : null}
          {alwaysRow}
        </div>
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
