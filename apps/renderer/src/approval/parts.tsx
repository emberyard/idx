import { AGENT_CHOICE_LABEL, APPROVAL_RISK, approvalRiskLine, APPROVALS, PERMISSION_ANSWER, shortcutInfo, STOPPED_ASK } from '#config';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { useNow } from '../lib/useNow';
import type { Permission, PermissionDecision } from '../host/rpc';
import { isEditableTarget } from '../lib/dom';
import { Button, FoldToggle, Kbd, Textarea } from '../ui';
import { agentOfSession } from '../ui/CliMark';
import { useIdx } from '../store/context';
import { useStoppedChat } from '../chat/stoppedAsk';
import { riskStyle } from '../chat/risk';
import { focusIsIdle, useArmed } from '../chat/cardFocus';
import { CHANGED_FILES } from '#config';
import { useContext } from 'react';
import { EditDiff, KeyValueView, ProjectRootContext } from '../chat/ToolStep';
import { fileParts, projectRelative } from '../chat/paths';
import { EDIT_TOOLS, mcpName, str } from '../chat/toolSteps';
import { toolSummary } from '../chat/tools';

/* ticket 1163: the small parts every approval card shares (moved out of chat/PermissionCard.tsx, which re-exports them). */

/** Keys come from the shortcut table (Settings ▸ Shortcuts lists the same ones). */
const keyOf = (id: 'permission.allow' | 'permission.always' | 'permission.deny'): string => shortcutInfo(id).keys[0] ?? '';
export const KEYS = { allow: keyOf('permission.allow'), always: keyOf('permission.always'), deny: keyOf('permission.deny') } as const;
/**
 * The card focuses itself when it arrives, so focus-within would keep the chips up the whole time it waits.
 * They show when the pointer is on the card, or when keyboard focus is on that decision.
 */
export const keyReveal = 'focus-visible:[&_[data-key-hint]]:opacity-100';
export function KeyHint({ keys, tone = 'default' }: { keys: string; tone?: 'default' | 'on-primary' }) {
  return <span data-key-hint className="opacity-0 transition-quick group-hover/permit:opacity-100"><Kbd keys={keys} tone={tone} /></span>;
}
export const KEY: Record<string, PermissionDecision> = { [KEYS.allow]: 'allow', [KEYS.always]: 'always', [KEYS.deny]: 'deny' };

/** Window keys while this card is the active one. The handler sees each key; typing in a field is ignored. */
export function useCardKeys(active: boolean, id: string, onKey: (e: KeyboardEvent) => boolean, deps: readonly unknown[]) {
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

export const denyMessage = (reason: string): string => `${PERMISSION_ANSWER.denyReasonPrefix}\n${reason.trim()}`;

/**
 * A short text box under a card: Enter sends, Shift+Enter is a new line, Esc closes it. Used for "Deny with a note…", a question's
 * "Skip, with a note…" and "Keep planning". Its label names the chat's own CLI (`agentName`), never a fixed one.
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
      <Textarea id={id} ref={ref} rows={2} value={text} maxLength={PERMISSION_ANSWER.messageMaxChars} placeholder={placeholder}
        onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown} />
      <div className="flex gap-2">
        <Button size="sm" onClick={send} disabled={!allowEmpty && text.trim() === ''}>{submitLabel} <Kbd keys="enter" tone="on-primary" /></Button>
        <Button size="sm" variant="ghost" onClick={onClose}>Cancel <Kbd keys="esc" /></Button>
      </div>
    </div>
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
      {resuming ? null : <ResumeFold />}
    </p>
  );
}

function ResumeFold() {
  const [open, setOpen] = useState(false);
  return (
    <span className="mt-1 block">
      <FoldToggle open={open} onToggle={() => setOpen((v) => !v)} className="text-xs">What resume does</FoldToggle>
      {open ? <span className="mt-1 block">{STOPPED_ASK.copy.note}</span> : null}
    </span>
  );
}

/** ticket 190: a quiet countdown, only when the judge will allow this request itself (never for a serious one). */
export function AutoAllowNote({ at }: { at: number | undefined }) {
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
  return <p data-bypass-held={held.key} title={BYPASS_HELD.copy.heldHint} className={cn('mt-2 text-sm font-medium text-attn-text', className)}>{BYPASS_HELD.copy.heldLine(held.reason)}</p>;
}


/** What is being approved: the whole command, the edit as a diff, an MCP call's arguments. */
export function PermissionBody({ permission }: { permission: Permission }) {
  const { tool, input } = permission;
  const root = useContext(ProjectRootContext);
  if (EDIT_TOOLS.includes(tool)) {
    const path = str(input, 'file_path') ?? str(input, 'notebook_path');
    const shown = path ? fileParts(projectRelative(root, path), CHANGED_FILES.elide) : null;
    return (
      <div className="mt-2 flex flex-col gap-2">
        {shown ? <p data-command className="type-code-inline wrap-anywhere text-foreground/80">{shown.name}{shown.dir ? <span className="text-subtle-foreground">{`  ${shown.dir}`}</span> : null}</p> : null}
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
  return (
    <>
      {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
      {/* The whole command wraps in the page. A max-height here was a second scrollbar inside the transcript. */}
      <div data-command className="mt-2 whitespace-pre-wrap wrap-anywhere rounded-md bg-well px-3 py-2 type-code text-well-foreground">
        {toolSummary(tool, input)}
      </div>
    </>
  );
}


export const agentName = (cli: string): string => (AGENT_CHOICE_LABEL as Record<string, string>)[cli] ?? AGENT_CHOICE_LABEL.claude;
/** The CLI behind one chat, by name. An Antigravity account runs a Gemini-kind chat, so the account decides, never the kind alone. */
export function useAgentName(sessionId: string): string {
  return useIdx((s) => {
    const session = s.sessions[sessionId];
    if (!session) return AGENT_CHOICE_LABEL.claude;
    return agentName(agentOfSession(session, s.profiles) ?? session.kind);
  });
}
