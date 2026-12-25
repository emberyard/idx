import { AGENT_CHOICE_LABEL, APPROVAL_RISK, approvalRiskLine, APPROVALS, PERMISSION_ANSWER, shortcutInfo, STOPPED_ASK } from '#config';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { useNow } from '../lib/useNow';
import type { Permission, PermissionDecision } from '../host/rpc';
import { isEditableTarget } from '../lib/dom';
import { Button, Fold, Kbd, Textarea, Tooltip } from '../ui';
import { agentOfSession } from '../ui/CliMark';
import { useIdx } from '../store/context';
import { useStoppedChat } from '../chat/stoppedAsk';
import { clearTyped, hasTyped, typedId, useTypedText } from '../store/typedDrafts';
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
export const KEYS = {
  allow: shortcutInfo('permission.allow').keys[0] ?? '',
  always: shortcutInfo('permission.always').keys[0] ?? '',
  deny: shortcutInfo('permission.deny').keys[0] ?? '',
} as const;
export function KeyHint({ keys, tone = 'default' }: { keys: string; tone?: 'default' | 'on-primary' }) {
  return <span data-key-hint><Kbd keys={keys} size="sm" tone={tone} /></span>;
}
export const KEY: Record<string, PermissionDecision> = { [KEYS.allow]: 'allow', [KEYS.always]: 'always', [KEYS.deny]: 'deny' };

/**
 * ticket 2018: do the card's number keys answer it now? Only for the card that takes them, and only while the keyboard is free (not in the
 * message box or another control). The card says so as `data-keys-live`; without it a key number takes no room, so the label is centred.
 */
export function useKeysLive(active: boolean): { 'data-keys-live'?: '' } {
  const [idle, setIdle] = useState(() => focusIsIdle());
  useEffect(() => {
    let alive = true;
    // After the move has landed: on focusout nothing has the focus yet.
    const read = () => queueMicrotask(() => { if (alive) setIdle(focusIsIdle()); });
    read();
    window.addEventListener('focusin', read);
    window.addEventListener('focusout', read);
    return () => { alive = false; window.removeEventListener('focusin', read); window.removeEventListener('focusout', read); };
  }, []);
  return active && idle ? { 'data-keys-live': '' } : {};
}

/** The open note box of one request, if any. */
export const noteBox = (permissionId: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-reason-box="${typedId.why(permissionId)}"]`);

/** Window keys while this card is the active one. The handler sees each key; typing in a field is ignored. */
export function useCardKeys(active: boolean, id: string, onKey: (e: KeyboardEvent) => boolean, deps: readonly unknown[]) {
  const ref = useRef(onKey);
  ref.current = onKey;
  const armed = useArmed(id);
  useEffect(() => {
    if (!active) return;
    const h = (e: KeyboardEvent) => {
      if (e.repeat) return; // ticket 1921: a held key never walks down the queue of requests
      // ticket 384: not for a key that began before the card appeared, and not while focus sits in some other control.
      if (!armed() || !focusIsIdle()) return;
      // Typing in a field is not an answer; a focused radio / checkbox (after a click on an option) still takes 1/2/3.
      const choice = e.target instanceof HTMLInputElement && (e.target.type === 'radio' || e.target.type === 'checkbox');
      if (e.metaKey || e.ctrlKey || e.altKey || (isEditableTarget(e.target) && !choice)) return;
      // ticket 1971: a note box that came back has its words but not the keyboard. While it is open no key answers the card (the person
      // may be typing on into it); Enter and Esc go to the box, where they do what it says.
      const box = noteBox(id);
      if (box) {
        if ((e.key === 'Enter' || e.key === 'Escape') && !(e.target instanceof HTMLButtonElement || e.target instanceof HTMLAnchorElement)) { e.preventDefault(); box.querySelector('textarea')?.focus(); }
        return;
      }
      if (ref.current(e)) e.preventDefault();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [active, ...deps]);
}

export const denyMessage = (reason: string): string => `${PERMISSION_ANSWER.denyReasonPrefix}\n${reason.trim()}`;

/**
 * A short text box under a card: Enter sends, Shift+Enter is a new line, Esc closes it. Used for "Deny with a note…", a question's
 * "Don't answer" and "Keep planning". Its label names the chat's own CLI (`agentName`), never a fixed one.
 */
export function ReasonBox({ draftId, label, placeholder, submitLabel, onSubmit, onClose, allowEmpty = false }: {
  /** Where the words are kept until they are sent or cancelled (ticket 1971). */
  draftId: string; label: string; placeholder: string; submitLabel: string; onSubmit: (text: string) => void; onClose: () => void; allowEmpty?: boolean;
}) {
  const [text, setText] = useTypedText(draftId);
  // A box that comes back with its words takes no keyboard; only the one the person just opened does.
  const [restored] = useState(() => hasTyped(draftId));
  const ref = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  useEffect(() => { if (!restored) ref.current?.focus(); }, [restored]);
  const close = () => { clearTyped(draftId); onClose(); };
  const send = () => { if (allowEmpty || text.trim() !== '') onSubmit(text); };
  const onKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
  };
  return (
    <div data-reason-box={draftId} className="mt-3 flex flex-col gap-2">
      <label htmlFor={id} className="text-xs text-muted-foreground">{label}</label>
      <Textarea id={id} ref={ref} rows={2} value={text} maxLength={PERMISSION_ANSWER.messageMaxChars} placeholder={placeholder}
        onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown} />
      <div className="flex gap-2">
        <Button size="sm" variant="primary" onClick={send} disabled={!allowEmpty && text.trim() === ''}>{submitLabel} <Kbd keys="enter" tone="on-primary" /></Button>
        <Button size="sm" variant="ghost" onClick={close}>Cancel <Kbd keys="esc" /></Button>
      </div>
    </div>
  );
}

/** ticket 371: the chat behind this request is not running; says so, once, with what the next click does. */
export function StoppedNote({ sessionId }: { sessionId: string }) {
  const { stopped, resuming } = useStoppedChat(sessionId);
  if (!stopped) return null;
  return (
    <div className="mt-2" data-stopped-note>
      <p role="status" className="text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{resuming ? STOPPED_ASK.copy.resuming : STOPPED_ASK.copy.title}</span>
        {resuming ? null : <span> · {STOPPED_ASK.copy.noteShort}</span>}
      </p>
      {resuming ? null : (
        <Fold label={STOPPED_ASK.copy.resumeHelp} className="mt-1">
          <p className="pb-1 text-xs text-muted-foreground">{STOPPED_ASK.copy.note}</p>
        </Fold>
      )}
    </div>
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
  const hint = APPROVAL_RISK[r.level].hint;
  return (
    <Tooltip label={hint} className="block w-full">
      <p data-risk-reason={r.level} aria-description={hint} className={cn('mt-1 text-sm', plain ? 'text-foreground' : riskStyle(r.level).reason, className)}>{plain ? r.reason : approvalRiskLine(r.level, r.reason)}</p>
    </Tooltip>
  );
}

/** ticket 739: "Held in Bypass: <reason>" under the headline of a request the Bypass held list stopped. */
export function HeldLine({ held, className }: { held: NonNullable<Permission['held']>; className?: string }) {
  return (
    <Tooltip label={BYPASS_HELD.copy.heldHint} className="block w-full">
      <p data-bypass-held={held.key} aria-description={BYPASS_HELD.copy.heldHint} className={cn('mt-2 text-sm font-medium text-attn-text', className)}>{BYPASS_HELD.copy.heldLine(held.reason)}</p>
    </Tooltip>
  );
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
      <div data-command className="mt-2 whitespace-pre-wrap wrap-anywhere rounded-md border border-well-border bg-well px-3 py-2 type-code text-well-foreground">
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
