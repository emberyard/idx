import { APPROVAL_RISK, approvalRiskLine, APPROVALS, CHANGED_FILES, PERMISSION_ANSWER, shortcutInfo, STOPPED_ASK } from '#config';
import { MessageCircleQuestion } from 'lucide-react';
import { type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useContext, useEffect, useId, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { useNow } from '../lib/useNow';
import type { Permission, PermissionAnswerExtra, PermissionDecision, PermissionMode } from '../host/rpc';
import { isEditableTarget } from '../lib/dom';
import { useActions, useIdx } from '../store/context';
import { useClaudeDefaults } from '../store/claudeDefaults';
import { Button, Kbd, StatusGlyph } from '../ui';
import { ElicitationCard } from './ElicitationCard';
import { LazyMarkdown as Markdown } from './LazyMarkdown';
import { EditDiff, KeyValueView, ProjectRootContext } from './ToolStep';
import { fileParts, projectRelative } from './paths';
import { EDIT_TOOLS, mcpName, parseQuestions, type Question, str, toolTitle } from './toolSteps';
import { toolSummary } from './tools';
import { plural } from '../lib/format';
import { loadAnswerDraft, type Picked, saveAnswerDraft } from '../store/answerDrafts';
import { useStoppedChat } from './stoppedAsk';
import { riskIcon, riskStyle, type RiskLevel } from './risk';
import { APPROVAL_CARD, DANGER_RULES, SERIOUS_APPROVAL } from '@idx/protocol/config-approval-card';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { heldShellSteps } from '@idx/protocol/bypass-policy';
import { alwaysLabel, alwaysScope, commandHeadline, describeCommand } from '@idx/protocol/command-steps';
import { CommandSteps } from './CommandSteps';
import { HoldAllow } from './HoldAllow';
import { assessRisk, DEFAULT_RISK } from './shellRun';
import { focusCardIfIdle, focusIsIdle, guardKeyboard, refocusCard, useArmed } from './cardFocus';

/*
 * Permission requests (parity gap 4, ticket 64). Three cards:
 * - a tool permission (Allow once / Always allow / Deny, plus "Deny and tell Claude why…"),
 * - plan approval for ExitPlanMode (the plan as Markdown and the terminal's three choices, no "Always"),
 * - AskUserQuestion (each question's options as choices, single or multi-select, plus "Other").
 * Keys 1/2/3 come from the shortcut table; Esc closes an open reason box.
 * ticket 384: a card never takes the keyboard from the composer and never focuses an answer button. Keys 1/2/3 answer only
 * when nothing else has focus (or focus is inside a card), and neither they nor a Space / Enter press on a button count
 * in the first APPROVALS.armMs after the card appears.
 */

/** Keys come from the shortcut table (Settings ▸ Shortcuts lists the same ones). */
const keyOf = (id: 'permission.allow' | 'permission.always' | 'permission.deny'): string => shortcutInfo(id).keys[0] ?? '';
const KEYS = { allow: keyOf('permission.allow'), always: keyOf('permission.always'), deny: keyOf('permission.deny') } as const;
/**
 * The card focuses itself when it arrives, so focus-within would keep the chips up the whole time it waits.
 * They show when the pointer is on the card, or when keyboard focus is on that decision.
 */
const keyReveal = 'focus-visible:[&_[data-key-hint]]:opacity-100';
function KeyHint({ keys, tone = 'default' }: { keys: string; tone?: 'default' | 'on-primary' }) {
  return <span data-key-hint className="opacity-0 transition-quick group-hover/permit:opacity-100"><Kbd keys={keys} tone={tone} /></span>;
}
const KEY: Record<string, PermissionDecision> = { [KEYS.allow]: 'allow', [KEYS.always]: 'always', [KEYS.deny]: 'deny' };
/** The same three keys, by position, for the plan card's choices and a question's options. */
const ORDINAL_KEYS: readonly string[] = [KEYS.allow, KEYS.always, KEYS.deny];

type Answer = (d: PermissionDecision, extra?: PermissionAnswerExtra) => void;

function useAnswer(permission: Permission): Answer {
  const actions = useActions();
  return (d, extra) => void actions.answerPermission(permission.sessionId, permission.id, d, extra);
}

/** Window keys while this card is the active one. The handler sees each key; typing in a field is ignored. */
function useCardKeys(active: boolean, id: string, onKey: (e: KeyboardEvent) => boolean, deps: readonly unknown[]) {
  const ref = useRef(onKey);
  ref.current = onKey;
  const armed = useArmed(id);
  useEffect(() => {
    if (!active) return;
    const h = (e: KeyboardEvent) => {
      // ticket 384: not for a key that began before the card appeared, and not while focus sits in some other control.
      if (!armed() || !focusIsIdle()) return;
      // Typing in a field is not an answer; a focused radio / checkbox (after a click on an option) still takes 1/2/3.
      const choice = e.target instanceof HTMLInputElement && (e.target.type === 'radio' || e.target.type === 'checkbox');
      if (e.metaKey || e.ctrlKey || e.altKey || (isEditableTarget(e.target) && !choice)) return;
      if (ref.current(e)) e.preventDefault();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [active, ...deps]);
}

const denyMessage = (reason: string): string => `${PERMISSION_ANSWER.denyReasonPrefix}\n${reason.trim()}`;

/**
 * A short text box under a card: Enter sends, Shift+Enter is a new line, Esc closes it. Used for "Deny and tell Claude
 * why…" and "Keep planning (tell Claude what to change)".
 */
export function ReasonBox({ label, placeholder, submitLabel, onSubmit, onClose, allowEmpty = false }: {
  label: string; placeholder: string; submitLabel: string; onSubmit: (text: string) => void; onClose: () => void; allowEmpty?: boolean;
}) {
  const [text, setText] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  useEffect(() => { ref.current?.focus(); }, []);
  const send = () => { if (allowEmpty || text.trim() !== '') onSubmit(text); };
  const onKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
    else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
  };
  return (
    <div data-reason-box className="mt-3 flex flex-col gap-2">
      <label htmlFor={id} className="text-xs text-muted-foreground">{label}</label>
      <textarea id={id} ref={ref} rows={2} value={text} maxLength={PERMISSION_ANSWER.messageMaxChars} placeholder={placeholder}
        onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown}
        className="w-full resize-y rounded-lg border border-field-border bg-background px-2.5 py-2 text-sm text-foreground shadow-none placeholder:text-subtle-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
      <div className="flex gap-2">
        <Button size="sm" onClick={send} disabled={!allowEmpty && text.trim() === ''}>{submitLabel} <Kbd keys="enter" tone="on-primary" /></Button>
        <Button size="sm" variant="ghost" onClick={onClose}>Cancel <Kbd keys="esc" /></Button>
      </div>
    </div>
  );
}

export function CardShell({ label, tone, icon, title, enter, sessionId, risk, children }: {
  label: string; tone: 'warning' | 'neutral'; icon: ReactNode; title: ReactNode; enter: boolean; sessionId?: string; children: ReactNode;
  /** ticket 585: the judge's level; it replaces `tone` (safe calm, caution amber, serious red). */
  risk?: RiskLevel | undefined;
}) {
  const st = risk ? riskStyle(risk) : null;
  return (
    <section role="group" aria-label={label} data-permission-card={sessionId} data-tone={tone} {...(risk ? { 'data-risk': risk } : {})} tabIndex={-1}
      className={cn('transcript-card border-border bg-card p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring', st?.shell, enter && 'animate-message-in')}>
      <header className={cn('flex items-center gap-2 text-sm font-medium text-foreground', st?.head)}>
        {icon}
        <span className="min-w-0">{title}</span>
      </header>
      {children}
    </section>
  );
}

/** ticket 371: the chat behind this request is not running; says so, once, with what the next click does. */
export function StoppedNote({ sessionId }: { sessionId: string }) {
  const { stopped, resuming } = useStoppedChat(sessionId);
  if (!stopped) return null;
  return (
    <p role="status" data-stopped-note className="mt-2 text-xs text-muted-foreground">
      <span className="font-medium text-foreground">{resuming ? STOPPED_ASK.copy.resuming : STOPPED_ASK.copy.title}</span>
      <span> · {STOPPED_ASK.copy.noteShort}</span>
      {resuming ? null : (
        <details className="mt-1">
          <summary className="cursor-pointer">What resume does</summary>
          <span className="mt-1 block">{STOPPED_ASK.copy.note}</span>
        </details>
      )}
    </p>
  );
}

/** What is being approved: the whole command, the edit as a diff, an MCP call's arguments. */
function PermissionBody({ permission }: { permission: Permission }) {
  const { tool, input } = permission;
  const root = useContext(ProjectRootContext);
  if (EDIT_TOOLS.includes(tool)) {
    const path = str(input, 'file_path') ?? str(input, 'notebook_path');
    const shown = path ? fileParts(projectRelative(root, path), CHANGED_FILES.elide) : null;
    return (
      <div className="mt-2 flex flex-col gap-2">
        {shown ? <p data-command className="font-mono text-code-inline wrap-anywhere text-foreground/80">{shown.name}{shown.dir ? <span className="text-subtle-foreground">{`  ${shown.dir}`}</span> : null}</p> : null}
        <EditDiff name={tool} input={input} />
      </div>
    );
  }
  if (mcpName(tool) || !['Bash', 'Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'Agent', 'Task', 'Skill'].includes(tool)) {
    return <div className="mt-2"><KeyValueView input={input} /></div>;
  }
  // The driver's own description (shown under the title) is often this same text: say it once.
  const own = tool === 'Bash' ? str(input, 'description') : null;
  const description = own && own !== permission.description ? own : null;
  const text = toolSummary(tool, input);
  const short = text.length <= APPROVAL_CARD.collapsedChars && !text.includes('\n');
  return (
    <>
      {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
      {/* The whole command wraps in the page. A max-height here was a second scrollbar inside the transcript. */}
      <div data-command className="mt-2 whitespace-pre-wrap wrap-anywhere rounded-md bg-well px-3 py-2 font-mono text-code text-well-foreground">
        {toolSummary(tool, input)}
      </div>
    </>
  );
}

/** `enter`: the request arrived live (ticket 61), so it rises in once; one already waiting when the chat opens is just there. */
export function PermissionCard({ permission, active, enter: enterProp = false }: { permission: Permission; active: boolean; enter?: boolean }) {
  const [enter] = useState(enterProp);
  if (permission.elicitation !== undefined) return <ElicitationCard permission={permission} active={active} enter={enter} />;
  if (permission.tool === 'ExitPlanMode') return <PlanCard permission={permission} active={active} enter={enter} />;
  if (permission.isQuestion === true || permission.tool === 'AskUserQuestion') return <QuestionCard permission={permission} active={active} enter={enter} />;
  return <ToolPermissionCard permission={permission} active={active} enter={enter} />;
}

/** ticket 190: a quiet countdown, only when the judge will allow this request itself (never for a serious one). */
function AutoAllowNote({ at }: { at: number | undefined }) {
  // Same shared clock as the header. No private interval, and nothing ticks once the note has no deadline.
  const now = useNow(at === undefined ? 0 : APPROVALS.secondMs);
  const left = at === undefined ? 0 : Math.ceil((at - now) / APPROVALS.secondMs);
  if (at === undefined || left <= 0) return null;
  return <p role="timer" data-auto-allow className="mt-2 text-xs text-muted-foreground">{APPROVALS.copy.countdown(left)}</p>;
}

/** ticket 585: why the judge graded the request this way, in the level's own colour; nothing without a verdict. */
export function RiskLine({ permission, plain, className }: { permission: Pick<Permission, 'risk'>; /** The card already has the danger rail, so the line is the consequence only. */ plain?: boolean; className?: string }) {
  const r = permission.risk;
  if (!r) return null;
  return <p data-risk-reason={r.level} title={APPROVAL_RISK[r.level].hint} className={cn('mt-1 text-sm', plain ? 'text-foreground' : riskStyle(r.level).reason, className)}>{plain ? r.reason : approvalRiskLine(r.level, r.reason)}</p>;
}

/** ticket 739: "Held in Bypass: <reason>" under the headline of a request the Bypass held list stopped. */
export function HeldLine({ held, className }: { held: NonNullable<Permission['held']>; className?: string }) {
  return <p data-bypass-held={held.key} title={BYPASS_HELD.copy.heldHint} className={cn('mt-2 text-sm font-medium text-attn-needs-foreground', className)}>{BYPASS_HELD.copy.heldLine(held.reason)}</p>;
}

/** ticket 660: red is only for a request that deletes or can spend money (by its steps, or the judge's rule for other tools). */
export function permissionDanger(permission: Pick<Permission, 'tool' | 'input' | 'risk'>): boolean {
  const command = permission.tool === 'Bash' ? str(permission.input, 'command') : null;
  if (command) return describeCommand(command).danger;
  const rule = permission.risk?.ruleId;
  if (!rule) return false;
  if (DANGER_RULES.ids.includes(rule)) return true;
  return rule === 'mcp.serious' && DANGER_RULES.mcpName.test(permission.tool);
}

const AGENT_NAME: Readonly<Record<string, string>> = { claude: 'Claude', gemini: 'Gemini', grok: 'Grok', cursor: 'Cursor' };
const agentName = (cli: string): string => AGENT_NAME[cli] ?? 'Claude';
/** The name of the CLI behind a chat, for plan, question and "tell it why" copy (a Gemini chat never says Claude). */
function useAgent(sessionId: string): string {
  return useIdx((s) => agentName(s.sessions[sessionId]?.kind ?? 'claude'));
}

/**
 * ticket 916: serious = the judge says so, Bypass held the line, or there is no verdict and the command deletes or spends. Safe and
 * caution requests keep the everyday Allow once (a delete the judge graded caution, such as one file in the project, is not slowed).
 */
const IRREVERSIBLE = new Set(['reset-hard', 'push-force', 'mkfs', 'dd']);

/** A shell the person cannot undo (hard reset, force push, format). Allow is never the filled button, even if a judge said caution. */
export function commandIrreversible(command: string | null): boolean {
  if (!command) return false;
  return assessRisk(command, '/', DEFAULT_RISK).ids.some((id) => IRREVERSIBLE.has(id));
}

export function isSeriousRequest(permission: Pick<Permission, 'risk' | 'held' | 'tool' | 'input'>, danger: boolean): boolean {
  const command = permission.tool === 'Bash' ? str(permission.input, 'command') : null;
  return permission.risk?.level === 'serious' || !!permission.held || commandIrreversible(command) || (!permission.risk && danger);
}

function ToolPermissionCard({ permission, active, enter }: { permission: Permission; active: boolean; enter: boolean }) {
  const answer = useAnswer(permission);
  const allowRef = useRef<HTMLButtonElement>(null);
  const [reason, setReason] = useState(false);
  // ticket 916: a serious request has no filled Allow. Deny leads; Review opens a hold-to-allow (same words and hold as the iPhone).
  const [review, setReview] = useState(false);
  // ticket 371: a stopped chat cannot take Allow / Deny in place: the same buttons resume it and send the verdict as the next message.
  const { stopped, resuming } = useStoppedChat(permission.sessionId);
  const risk = permission.risk?.level;

  const command = permission.tool === 'Bash' ? str(permission.input, 'command') : null;
  const steps = command ? describeCommand(command) : null;
  const danger = permissionDanger(permission);
  const serious = isSeriousRequest(permission, danger);
  // A push or any other network step publishes. Deny is the filled button. Allow stays one click, never the loud one.
  const outbound = !serious && (steps?.steps.some((s) => s.tag === 'network') ?? false);
  // "Always allow" for a delete or a spend is not one click away; a held line (learnable) keeps it.
  const allowAlways = permission.allowAlways !== false && !stopped && !(serious && !permission.held);

  const armed = useArmed(permission.id);
  // ticket 384: the card itself takes focus only when nothing else has it (never the composer, never Allow).
  useEffect(() => { if (active) focusCardIfIdle(allowRef.current); }, [active, permission.id]);
  useCardKeys(active, permission.id, (e) => {
    const d = KEY[e.key];
    if (!d || (d === 'always' && !allowAlways) || resuming) return false;
    // Key 1 on a serious request opens Review; it never allows. Holding is the only way through.
    if (d === 'allow' && serious) { if (review) return false; setReview(true); return true; }
    answer(d);
    return true;
  }, [permission.id, allowAlways, resuming, serious, review]);

  const cli = useIdx((s) => s.sessions[permission.sessionId]?.kind ?? 'claude');
  const bypass = useIdx((s) => s.sessions[permission.sessionId]?.permissionMode === 'bypass');
  const agent = agentName(cli);
  // ticket 753: which lines Bypass held, so the card leads with those and counts them as held.
  const heldSteps = command && permission.held ? heldShellSteps(command, { cwd: '/', home: '/' }) : [];
  const mcp = mcpName(permission.tool);
  const name = permission.displayName ?? (mcp ? toolTitle(permission.tool) : permission.tool);
  // ticket 660: a command's first line says what it will do in plain words; the command itself is shown once, below. Other tools keep
  // the driver's own title (ticket 218: never a title that is only the command again).
  // A title that is only the command (Gemini: as is; Grok: "Execute `…`"; Cursor: "`…`") is not a title.
  const bare = (t: string): string => t.trim().replace(/^Execute\s+/, '').replace(/^`([\s\S]*)`$/, '$1').trim();
  const isCommand = (t: string): boolean => bare(t) === toolSummary(permission.tool, permission.input).trim() || (command !== null && bare(t) === command.trim());
  const ownTitle = permission.title && !isCommand(permission.title) ? permission.title : null;
  const title = steps ? commandHeadline(steps, agent, heldSteps.map((h) => h.text)) : ownTitle ?? `Allow ${name}?`;
  // One short step already shows its tag and the command. The sentence "wants to run a command that…" says both again.
  const oneLine = !!(steps && command && heldSteps.length === 0 && steps.steps.length === 1 && !command.includes('\n') && command.length <= APPROVAL_CARD.collapsedChars);
  // A description that only repeats what the body shows (WebFetch's URL, a title that is the command) is dropped.
  const rawNote = permission.description ?? permission.decisionReason ?? (steps ? (ownTitle ?? str(permission.input, 'description') ?? str((permission.input as { raw?: unknown } | null)?.raw, 'description')) : null);
  const note = rawNote && !isCommand(rawNote) && rawNote.trim() !== title && (steps !== null || rawNote !== ownTitle) ? rawNote : null;
  const scope = alwaysScope(cli, permission);
  const hint = 'opacity-0 transition-opacity group-hover/perm:opacity-100 group-focus-within/perm:opacity-100';
  return (
    <section role="group" aria-label="Permission request" data-permission-card={permission.sessionId} {...(risk ? { 'data-risk': risk } : {})}
      data-accent={danger ? 'danger' : 'needs'} tabIndex={-1}
      className={cn('transcript-card group/perm relative border-border bg-popover py-3 pr-3 pl-4 outline-none focus-visible:ring-2 focus-visible:ring-ring', enter && 'animate-message-in')}>
      <span aria-hidden data-accent-rail className={cn('pointer-events-none absolute inset-y-0 left-0 w-1', danger ? 'bg-attn-error' : 'bg-attn-needs')} />
      <header className="flex items-start gap-2">
        <h3 data-headline className="min-w-0 text-base font-medium text-foreground">{title}</h3>
      </header>
      {note ? <p data-note className="mt-1 text-sm text-muted-foreground">{note}</p> : null}
      {(!steps || risk === 'serious') && !permission.held ? <RiskLine permission={permission} className={danger ? '' : 'text-muted-foreground font-normal'} /> : null}
      {steps && command ? <CommandSteps command={command} d={steps} held={heldSteps} expanded={serious && review} /> : <PermissionBody permission={permission} />}
      {permission.held ? <HeldLine held={permission.held} />
        : bypass ? <p data-bypass-note className="mt-2 text-xs text-muted-foreground">{APPROVAL_CARD.copy.bypassNote(agent)}</p> : null}
      {serious && review ? (
        <p data-serious-title className="mt-3 text-sm font-medium text-error-foreground">{SERIOUS_APPROVAL.copy.title}</p>
      ) : null}
      <div data-permission-actions className={cn('flex w-full min-w-0 flex-wrap items-center gap-2', serious && review ? 'mt-2' : 'mt-3')}>
        {serious ? (
          review ? (
            <>
              <HoldAllow ref={allowRef} armed={armed} disabled={resuming} onDone={() => answer('allow')} />
              <Button size="sm" variant="secondary" disabled={resuming} onClick={guardKeyboard(armed, () => answer('deny'))}>{stopped ? STOPPED_ASK.copy.deny : 'Deny'} <Kbd keys={KEYS.deny} className={hint} /></Button>
              <Button size="sm" variant="ghost-muted" data-review-close onClick={() => { setReview(false); refocusCard(allowRef.current); }}>{SERIOUS_APPROVAL.copy.notNow}</Button>
            </>
          ) : (
            <>
              <Button ref={allowRef} size="sm" disabled={resuming} onClick={guardKeyboard(armed, () => answer('deny'))}>{stopped ? STOPPED_ASK.copy.deny : 'Deny'} <Kbd keys={KEYS.deny} tone="on-primary" className={hint} /></Button>
              <Button size="sm" variant="outline" data-review className="border-error/70 text-error-foreground hover:bg-error-surface" onClick={guardKeyboard(armed, () => setReview(true))}>{SERIOUS_APPROVAL.copy.review} <Kbd keys={KEYS.allow} className={hint} /></Button>
            </>
          )
        ) : outbound ? (
          <>
            <Button ref={allowRef} size="sm" className={keyReveal} disabled={resuming} onClick={guardKeyboard(armed, () => answer('deny'))}>{stopped ? STOPPED_ASK.copy.deny : 'Deny'} <KeyHint keys={KEYS.deny} tone="on-primary" /></Button>
            <Button size="sm" variant="outline" className={keyReveal} disabled={resuming} onClick={guardKeyboard(armed, () => answer('allow'))}>{stopped ? (resuming ? STOPPED_ASK.copy.resuming : STOPPED_ASK.copy.allow) : 'Allow once'} <KeyHint keys={KEYS.allow} /></Button>
          </>
        ) : (
          <>
            <Button ref={allowRef} size="sm" disabled={resuming} onClick={guardKeyboard(armed, () => answer('allow'))}>{stopped ? (resuming ? STOPPED_ASK.copy.resuming : STOPPED_ASK.copy.allow) : 'Allow once'} <Kbd keys={KEYS.allow} tone="on-primary" className={hint} /></Button>
            {allowAlways ? (
              <Button size="sm" variant="outline" data-always-scope={scope.kind} title={scope.kind === 'patterns' || scope.kind === 'rules' ? `${scope.patterns.join('\n')}\n${scope.hint}` : scope.hint}
                className="max-w-full" onClick={guardKeyboard(armed, () => answer('always'))}>
                <span className="min-w-0 truncate">{alwaysLabel(scope)}</span> <Kbd keys={KEYS.always} className={hint} />
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" disabled={resuming} onClick={guardKeyboard(armed, () => answer('deny'))}>{stopped ? STOPPED_ASK.copy.deny : 'Deny'} <Kbd keys={KEYS.deny} className={hint} /></Button>
          </>
        )}
        {!reason ? <Button size="sm" variant="ghost-muted" aria-expanded={false} onClick={() => setReason(true)}>Deny and tell {agent} why…</Button> : null}
      </div>
      {serious && review ? <p data-hold-hint className="mt-2 text-xs text-muted-foreground">{SERIOUS_APPROVAL.copy.holdHint}</p> : null}
      {stopped ? null : <AutoAllowNote at={permission.autoAllowAt} />}
      {reason ? (
        <ReasonBox label={`Tell ${agent} why, or what to do instead`} placeholder="e.g. Don't delete it, archive it instead" submitLabel={stopped ? STOPPED_ASK.copy.denyWhy : 'Deny'}
          onSubmit={(t) => answer('deny', { message: denyMessage(t) })} onClose={() => { setReason(false); refocusCard(allowRef.current); }} />
      ) : null}
    </section>
  );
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
    <CardShell label="Plan approval" tone="neutral" enter={enter} sessionId={permission.sessionId} icon={<StatusGlyph kind="plan" label="Plan" />} title={`Ready to code? Here is ${agent}'s plan`}>
      <div data-plan className="mt-3 rounded-lg border border-border bg-background px-4 py-3">
        {plan ? <Markdown text={plan} /> : <p className="text-sm text-muted-foreground">{agent} did not include a plan.</p>}
      </div>
      <div className="mt-3 flex flex-col items-start gap-1.5">
        {choices.map((c, i) => (
          <Button key={c.id} ref={i === 0 ? firstRef : undefined} size="sm" variant={i === 0 ? 'primary' : i === 1 ? 'outline' : 'ghost'}
            data-choice={c.id} aria-expanded={c.mode === null ? keep : undefined} onClick={guardKeyboard(armed, () => choose(c))}>
            {c.mode === null ? `${c.label} (tell ${agent} what to change)` : c.label}
            <Kbd keys={PERMISSION_ANSWER.planKeys[i] ?? ''} tone={i === 0 ? 'on-primary' : 'default'} />
          </Button>
        ))}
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
  const [picks, setPicks] = useState<Picked[]>(() => loadAnswerDraft(permission.id, qs.length) ?? qs.map(() => EMPTY_PICK));
  useEffect(() => { saveAnswerDraft(permission.id, picks); }, [permission.id, picks]);
  const { stopped, resuming } = useStoppedChat(permission.sessionId);
  const [current, setCurrent] = useState(0);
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
  const submit = () => { if (complete && !resuming) answer('allow', { answers: questionAnswers(qs, picks) }); };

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

  return (
    <CardShell label="Question" tone="warning" enter={enter} sessionId={permission.sessionId} icon={<MessageCircleQuestion aria-hidden className="size-icon" />}
      title={qs.length > 1 ? `${agent} has ${plural(qs.length, 'question')}` : `${agent} has a question`}>
      <div className="mt-2 flex flex-col gap-4">
        {qs.map((q, qi) => {
          const p = picks[qi] ?? EMPTY_PICK;
          const type = q.multiSelect ? 'checkbox' : 'radio';
          return (
            <fieldset key={qi} data-question={qi} onFocus={() => setCurrent(qi)} className="min-w-0">
              <legend className="mb-2 flex flex-wrap items-center gap-2 text-sm">
                {q.header ? <span className="rounded-sm bg-muted px-1.5 text-xs font-medium text-muted-foreground">{q.header}</span> : null}
                <span className="font-medium text-foreground">{q.question}</span>
                {q.multiSelect ? <span className="text-xs text-muted-foreground">Choose any</span> : null}
              </legend>
              <div className="flex flex-col gap-1">
                {q.options.map((o, oi) => (
                  <label key={o.label} data-option={o.label}
                    className={cn('flex cursor-pointer items-start gap-2 rounded-md border px-2.5 py-1.5 text-sm transition-quick hover:bg-hover',
                      p.labels.includes(o.label) ? 'border-input bg-hover' : 'border-transparent')}>
                    <input type={type} name={`${groupId}-${qi}`} checked={p.labels.includes(o.label)} onChange={() => pick(qi, o.label)} className="mt-1 accent-current" />
                    <span className="min-w-0 flex-1">
                      <span className="text-foreground">{o.label}</span>
                      {o.description ? <span className="block text-xs text-muted-foreground">{o.description}</span> : null}
                    </span>
                    {qi === current ? <Kbd keys={String(oi + 1)} /> : null}
                  </label>
                ))}
                <label data-option="other" className={cn('flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm transition-quick hover:bg-hover',
                  p.other ? 'border-input bg-hover' : 'border-transparent')}>
                  <input type={type} name={`${groupId}-${qi}`} checked={p.other} onChange={() => pickOther(qi)} className="accent-current" />
                  <span className="shrink-0 text-foreground">{PERMISSION_ANSWER.otherLabel}</span>
                  <input ref={(el) => { otherRefs.current[qi] = el; }} type="text" aria-label={`${PERMISSION_ANSWER.otherLabel} answer for: ${q.question}`}
                    value={p.otherText} placeholder="Type your own answer" maxLength={PERMISSION_ANSWER.messageMaxChars}
                    onFocus={() => { if (!p.other) pickOther(qi, false); }}
                    onChange={(e) => { const v = e.target.value; update(qi, (x) => ({ ...x, otherText: v, other: true, labels: q.multiSelect ? x.labels : [] })); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } }}
                    className="h-control-sm min-w-0 flex-1 rounded-md border border-field-border bg-background px-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
                  {qi === current ? <Kbd keys={String(q.options.length + 1)} /> : null}
                </label>
              </div>
            </fieldset>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button ref={submitRef} size="sm" disabled={!complete || resuming} onClick={guardKeyboard(armed, submit)}>
          {stopped ? (resuming ? STOPPED_ASK.copy.resuming : qs.length > 1 ? STOPPED_ASK.copy.sendAnswers : STOPPED_ASK.copy.sendAnswer) : qs.length > 1 ? 'Submit answers' : 'Submit answer'}
        </Button>
        {!reason ? <Button size="sm" variant="ghost-muted" onClick={() => setReason(true)}>Deny and tell {agent} why…</Button> : null}
      </div>
      {reason ? (
        <ReasonBox label={`Tell ${agent} why, or what to do instead`} placeholder="e.g. Just pick the simplest option" submitLabel={stopped ? STOPPED_ASK.copy.denyWhy : 'Deny'}
          onSubmit={(t) => answer('deny', { message: denyMessage(t) })} onClose={() => setReason(false)} />
      ) : null}
    </CardShell>
  );
}
