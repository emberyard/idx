import { ThreadMarker } from './ThreadMarker';
import { echoesStopError, SMART_LINKS, AGENT_ACTIVITY, BACKGROUND_REPLY, TASK_END_ROWS, BACKGROUND_WORK, HOOK_BLOCK, LIMIT_REACHED, QUIET_WORK, RENDERER, REWIND, TRANSCRIPT_CHECK } from '#config';
import { Bot, Check, CircleAlert, CircleCheck, CircleStop, Gauge, Info, type LucideIcon, Minimize2, RotateCw, Rewind, Square, Webhook, Copy } from 'lucide-react';
import { memo, useRef, useState } from 'react';
import { useDetails } from '../details/useDetails';
import { useFindHidden } from '../ui/findReveal';
import { cn } from '../lib/cn';
import { formatDuration, formatTokens, plural } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useActions, useIdx, useIdxOr } from '../store/context';
import { Button, Fold, FOLD_HEADER, FoldChevron, type GlyphKind, IconButton, StatusGlyph, Tooltip, Truncate, useFold } from '../ui';
import type { NoticePart, TaskPart, TimelineItem } from './timeline';
import { Entry } from './WorkRow';
import { useFoldDefault } from './detailLevel';
import { LimitResume, LimitStoppedRow } from '../accounts/LimitStopped';
import { isLimitText, nameFromText } from '../accounts/limit';
import { blockOfNotice, isHookBlockNotice, parseHookDenial, type HookBlock } from './hookBlock';
import { usePrefs } from '../theme/prefs';
import { stripInlineMarkdown } from './inlineMarkdown';
import { LazyMarkdown as Markdown } from './LazyMarkdown';
import { ReplyBody } from './LongReplyFoldView';
import { replySummary } from './replySummary';
import { groupNames, groupTitle, isReplyText, noteRest, taskEnd } from './taskEnds';
import { JobEndRow, isJobTask } from './JobEndRow';
import { BACKGROUND_JOBS } from '@idx/protocol/config';

type AgentItem = Extract<TimelineItem, { kind: 'agent' }>;

/** ticket 62: working / done / failed / stopped, from the task (or, before the CLI reports one, from the tool call). */
export function taskState(task: TaskPart | null, live: boolean, isError = false, blocked = false): { glyph: GlyphKind; label: string } {
  // ticket 313: a hook of the user's refused the call: "Blocked", a calm grey dot, not a failure.
  if (blocked && !live) return { glyph: 'idle', label: HOOK_BLOCK.copy.blocked };
  const status = task?.status ?? (live ? 'running' : isError ? 'failed' : 'completed');
  switch (status) {
    case 'running': return { glyph: 'working', label: 'Working' };
    // ticket 398: a detached job's end is seen, not its exit code: "Ended", a calm grey dot, never a success check.
    case 'completed': return task?.exitUnknown ? { glyph: 'idle', label: BACKGROUND_WORK.ended } : { glyph: 'done', label: 'Done' };
    case 'failed': return { glyph: 'error', label: 'Failed' };
    case 'stopped': return { glyph: 'idle', label: 'Stopped' };
  }
}

/** Elapsed time of a task: live while it runs, its own duration once it ended. */
export function taskElapsed(task: TaskPart, now: number): number {
  if (task.status === 'running') return Math.max(0, now - task.startedAt);
  if (task.durationMs !== undefined) return task.durationMs;
  return Math.max(0, (task.endedAt ?? task.startedAt) - task.startedAt);
}

const noticeIcon: Record<NoticePart['kind'], LucideIcon> = {
  task_done: CircleCheck, compact: Minimize2, hook: Webhook, limit: Gauge, info: Info, stopped: CircleStop, rewind: Rewind, restarted: CircleStop,
};

/** "91k→12k tokens" / "was 91k tokens" for a compaction (ticket 735); "resets 15:45" for a limit. */
export function noticeSuffix(p: NoticePart): string | null {
  if (p.kind === 'compact' && p.preTokens !== undefined) {
    return p.postTokens !== undefined ? `${formatTokens(p.preTokens)}→${formatTokens(p.postTokens)} tokens` : `was ${formatTokens(p.preTokens)} tokens`;
  }
  if (p.kind === 'limit' && p.resetsAt !== undefined) return `resets ${resetLabel(p.resetsAt)}`;
  return null;
}

/** 15:45 today, or "Tue 15:45" further out. */
export function resetLabel(at: number, now = Date.now()): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return new Date(now).toDateString() === d.toDateString() ? time : `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`;
}

/** ticket 146: a hook's title as a calm line: markdown heading marks off ("# claude-mem status" → "claude-mem status"). */
export const hookTitle = (title: string): string => title.replace(/^#{1,6}\s+/, '').trim();
/** ticket 146: "SessionStart" from a hook notice's detail ("SessionStart:compact\n…"), when it says. */
const hookEvent = (p: NoticePart): string | null => /^([A-Za-z]+)(?::|\n|$)/.exec(p.detail ?? '')?.[1] ?? null;
/** ticket 222: a hook notice's own name ("SessionStart:resume", the first line of its detail) and its message (the rest). */
export const hookName = (p: NoticePart): string | null => {
  const first = (p.detail ?? '').split('\n')[0]?.trim() ?? '';
  return /^[A-Za-z]+(?::[\w-]+)?$/.test(first) ? first : null;
};
export const hookMessage = (p: NoticePart): string => {
  const lines = (p.detail ?? '').split('\n');
  return (hookName(p) !== null ? lines.slice(1) : lines).join('\n').trim();
};
/** What a notice opens to (a hook's own message, or the detail text); undefined = nothing to open. */
export const noticeDetail = (p: NoticePart): string | undefined => (isHookProblem(p) ? hookMessage(p) || p.detail : p.detail)?.trim() || undefined;
/** A hook that failed reads as "SessionStart:resume reported a problem": the hook's name, calm words. */
const isHookProblem = (p: NoticePart) => p.kind === 'hook' && p.tone === 'error';
const titleOf = (p: NoticePart) => (isHookProblem(p) ? `${hookName(p) ?? 'A hook'} ${QUIET_WORK.hookProblem}` : p.kind === 'hook' ? hookTitle(p.title) : p.title);

/**
 * ticket 146: a run of hook lines as one quiet row: "SessionStart hooks · 3 messages · 1 error", expandable to each one
 * (title and its output). Hook errors are muted here (a hook failing is not the chat failing); a block stays loud.
 */
function HookGroup({ parts, id }: { parts: NoticePart[]; id: string }) {
  const fold = useFold(id, useFoldDefault('notice'));
  const open = fold.open;
  const events = new Set(parts.map(hookEvent));
  const event = events.size === 1 ? [...events][0] : null;
  const problems = parts.filter(isHookProblem);
  const errors = problems.length;
  const names = [...new Set(problems.map((p) => hookName(p)).filter((n): n is string => n !== null))];
  const messages = parts.length - errors;
  const label = `${event ? `${event} hooks` : 'Hooks'}${messages > 0 ? ` · ${plural(messages, 'message', 'messages')}` : ''}${errors ? ` · ${names.length === 1 && errors === 1 ? `${names[0]} ${QUIET_WORK.hookProblem}` : `${plural(errors, 'hook', 'hooks')} ${QUIET_WORK.hookProblem}`}` : ''}`;
  return (
    <div data-notice="hook" data-hook-group={parts.length} className="text-xs text-muted-foreground">
      <Button look="text" variant="quiet" size="sm" {...fold.buttonProps} className="w-full justify-start gap-1.5">
        <FoldChevron open={open} />
        <Webhook aria-hidden className="size-icon-sm shrink-0" />
        <span className="min-w-0 truncate">{label}</span>
      </Button>
      {open ? <div {...fold.panelProps} className="ml-6 flex flex-col gap-0.5">{parts.map((p, i) => <NoticeRowImpl key={i} id={`${id}:${i}`} part={p} />)}</div> : null}
    </div>
  );
}

/**
 * ticket 1495: background tasks that ended together, as one row: "7 background agents stopped when the chat restarted · A, B, C +4 more".
 * Open, it lists each task by name with the CLI's own line. The icon says how they ended (a stop is never a done tick).
 */
function TaskEndGroup({ parts, id, sessionId }: { parts: NoticePart[]; id: string; sessionId?: string | undefined }) {
  const fold = useFold(id, false);
  const open = fold.open;
  const ends = parts.map(taskEnd);
  const stored = useIdxOr((s) => (sessionId ? parts.map((p) => (p.taskId ? taskDescription(s.messages[sessionId], p.taskId) : null)).join('\u0000') : ''), '');
  const storedNames = stored === '' ? [] : stored.split('\u0000');
  const names = parts.map((_, i) => storedNames[i] || ends[i]!.name);
  const verbs = new Set(ends.map((e) => e.verb));
  const Icon = verbs.has('failed') ? CircleAlert : verbs.size === 1 && verbs.has('finished') ? CircleCheck : CircleStop;
  const summary = groupNames(names);
  const actions = useActions();
  // Workers the session's end stopped can be picked up again: the request goes into the message box, never sent by itself.
  const resumable = ends.every((e) => e.verb === 'stopped' && e.orphan);
  const resumeNames = names.filter((n): n is string => !!n);
  return (
    <div data-notice="task_done" data-task-ends={parts.length} className="text-xs text-muted-foreground">
      <div className="flex min-w-0 items-center gap-2">
        <Button look="text" variant="quiet" size="sm" {...fold.buttonProps} className="min-w-0 flex-1 justify-start gap-1.5">
          <FoldChevron open={open} />
          <Icon aria-hidden className="size-icon-sm shrink-0" />
          <span className="shrink-0">{groupTitle(parts)}</span>
          {summary && !open ? <Truncate data-task-end-names text={`· ${summary}`} className="opacity-80" /> : null}
        </Button>
        {resumable && resumeNames.length > 0 ? (
          <Tooltip label={TASK_END_ROWS.resumeHint}>
            <Button variant="quiet" size="sm" data-task-ends-resume className="shrink-0" onClick={() => actions.mentionInComposer(TASK_END_ROWS.resumeText(resumeNames))}>{TASK_END_ROWS.resume}</Button>
          </Tooltip>
        ) : null}
      </div>
      {open ? (
        <ul {...fold.panelProps} className="mb-1 ml-6 flex flex-col gap-0.5">
          {parts.map((p, i) => {
            const e = ends[i]!;
            const name = names[i] ?? TASK_END_ROWS.unnamed;
            const note = p.detail?.trim();
            return (
              <li key={i} data-task-end className="flex min-w-0 items-center gap-1.5">
                <span className="shrink-0 text-foreground">{BACKGROUND_REPLY.endTitle(name, e.verb)}</span>
                {note ? <Truncate text={`· ${noteRest(note)}`} full={note} className="opacity-80" /> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

/** ticket 227: the record of a rewind: what it went back to and when, with the other branch one click away. */
function RewindNotice({ part }: { part: NoticePart }) {
  const actions = useActions();
  const other = useIdx((s) => (part.linkSessionId ? s.sessions[part.linkSessionId] : undefined));
  const from = other ? REWIND.copy.fromLine(other.title) : '';
  const tip = part.linkLabel;
  const fromButton = other ? (
    <Button size="sm" variant="quiet" data-rewind-from aria-description={tip && tip !== from ? tip : undefined} onClick={() => void actions.openChat(other.projectId, other.id)}>{from}</Button>
  ) : null;
  return (
    <div data-notice="rewind" role="separator" aria-label={part.title} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      <Rewind aria-hidden className="size-icon-sm shrink-0" />
      <Truncate text={part.title} className="font-normal text-foreground" />
      {part.detail ? <span className="shrink-0">· {part.detail}</span> : null}
      {fromButton && tip ? <Tooltip label={tip}>{fromButton}</Tooltip> : fromButton}
    </div>
  );
}

/**
 * ticket 313: a hook of the user's said no. Calm, not an alarm: "Blocked by your hook · 3 times · <message>". Open: who blocked it
 * in plain words, the hook's message once (full text), and a one-click Copy.
 */
function HookBlockNotice({ part, id, repeat }: { part: NoticePart; id: string | undefined; repeat: number }) {
  const block: HookBlock = blockOfNotice(part);
  const fold = useFold(id ?? null, useFoldDefault('notice'));
  const open = fold.open;
  const [copied, setCopied] = useState(false);
  const text = block.message || part.detail || '';
  const copy = () => { void navigator.clipboard.writeText(text).then(() => setCopied(true), () => setCopied(false)); };
  const first = text.split('\n')[0] ?? '';
  return (
    <div data-notice="hook" data-hook-block data-repeat={repeat > 1 ? repeat : undefined} className="text-xs text-muted-foreground">
      <div className="flex min-w-0 items-center gap-1">
        <Button look="text" variant="quiet" size="sm" {...fold.buttonProps} className="min-w-0 flex-1 shrink justify-start gap-1.5">
          <FoldChevron open={open} />
          <Webhook aria-hidden className="size-icon-sm shrink-0" />
          <span className="shrink-0">{HOOK_BLOCK.copy.title}{repeat > 1 ? ` \u00b7 ${HOOK_BLOCK.copy.times(repeat)}` : ''}</span>
          {!open && first ? <span className="min-w-0 truncate opacity-80">{`\u00b7 ${first}`}</span> : null}
        </Button>
        {text ? (
          <Button size="sm" variant="quiet" aria-label={HOOK_BLOCK.copy.copy} onClick={copy} onBlur={() => setCopied(false)}>
            {copied ? <Check /> : <Copy />}{copied ? HOOK_BLOCK.copy.copied : HOOK_BLOCK.copy.copy}
          </Button>
        ) : null}
      </div>
      {open ? (
        <div {...fold.panelProps} className="mb-1 ml-6 flex flex-col gap-1">
          <p data-hook-source>{HOOK_BLOCK.copy.source(block.event, block.tool, block.file)}. {HOOK_BLOCK.copy.sourceNote}</p>
          {text ? <pre aria-label={HOOK_BLOCK.copy.messageLabel} className="whitespace-pre-wrap rounded-md border border-well-border bg-well p-2 type-code text-well-foreground">{text}</pre> : null}
        </div>
      ) : null}
    </div>
  );
}

/** ticket 1724: a finished reply's one line: the arrow opens the report in the thread, the rest of the line reads it in Details (a click never moves focus). */
function ReplyHead({ chat, refId, open, toggle, controls, children }: { chat: string; refId: string; open: boolean; toggle: () => void; controls: string | undefined; children: React.ReactNode }) {
  const details = useDetails(chat);
  const ref = { kind: 'reply' as const, id: refId };
  return (
    <div className="flex min-w-0 items-center">
      <IconButton label={open ? BACKGROUND_REPLY.hideReply : BACKGROUND_REPLY.showReply} size="sm" variant="quiet" aria-expanded={open} aria-controls={controls} onClick={toggle}><FoldChevron open={open} /></IconButton>
      <Tooltip label={BACKGROUND_REPLY.details.openHint}>
        <Button look="text" variant="quiet" size="sm" data-reply-open={refId} onClick={(e) => details.toggle(ref, e.detail === 0 ? 'keyboard' : 'mouse')} className="min-w-0 flex-1 justify-start gap-1.5">{children}</Button>
      </Tooltip>
    </div>
  );
}

/** ticket 926: a finished background task whose summary is a reply written for the person (not a one-line status). */
export const isBackgroundReply = (p: NoticePart): boolean => isReplyText(p.kind === 'task_done' ? noticeDetail(p) : undefined);
/** ticket 1599: the task part a notice belongs to, when the chat still holds it. */
function taskOfId(messages: readonly { parts: readonly { type: string }[] }[] | undefined, taskId: string): TaskPart | null {
  for (let i = (messages?.length ?? 0) - 1; i >= 0; i--) for (const p of messages![i]!.parts) if (p.type === 'task' && (p as TaskPart).taskId === taskId) return p as TaskPart;
  return null;
}
/** The name of a background task from its own task part (the description the agent gave it), when the chat has it. */
function taskDescription(messages: readonly { parts: readonly { type: string }[] }[] | undefined, taskId: string): string | null {
  // ticket 1404: the agent's own words for the job (kept on the task) before its raw command.
  for (const m of messages ?? []) for (const p of m.parts) if (p.type === 'task' && (p as TaskPart).taskId === taskId && ((p as TaskPart).purpose || (p as TaskPart).description)) return ((p as TaskPart).purpose ?? (p as TaskPart).description).split('\n')[0]!.trim() || null;
  return null;
}
/** A reply's first line that only restates the task it answers ("Background command \"Send the invites…\" completed"). */
export function repeatsName(name: string | null, summary: string): boolean {
  if (!name) return false;
  const key = name.slice(0, SMART_LINKS.repeatNameChars).toLowerCase().replace(/[…."]+$/, '').trim();
  return key.length >= 8 && summary.toLowerCase().includes(key);
}
/** The folded row's one line (shared with the agent row). */
export { replySummary };

function NoticeRowImpl({ part, group, id, repeat = 1, sessionId }: { part: NoticePart; group?: NoticePart[] | undefined; id?: string | undefined; repeat?: number | undefined; sessionId?: string | undefined }) {
  const detail = noticeDetail(part);
  const reply = isBackgroundReply(part);
  // ticket 926: a reply is open by default (Settings ▸ General ▸ Open replies from background work); log-like notices follow the Detail level.
  const openReplies = usePrefs((p) => p.openBackgroundReplies);
  // ticket 926: a reply is titled by the task it answers ("Finished: Check model cards one to three"), not a generic "Background task finished".
  // ticket 1495: every task end is named (the task's own name, else the name in the CLI's note), never a bare "Background task finished".
  const end = part.kind === 'task_done' && taskEnd(part).generic ? taskEnd(part) : null;
  const storedName = useIdxOr((s) => (end && sessionId && part.taskId ? taskDescription(s.messages[sessionId], part.taskId) : null), null);
  const taskName = end ? storedName ?? end.name : null;
  // ticket 1599: a shell job's end (host "Background job ended", the CLI's finished or stopped command) is a step row, never prose or markdown.
  const jobTask = useIdxOr((s) => (part.kind === 'task_done' && sessionId && part.taskId ? taskOfId(s.messages[sessionId], part.taskId) : null), null);
  const stopRaw = useIdxOr((s) => (sessionId && s.sessions[sessionId]?.status === 'error' ? s.sessions[sessionId]?.lastError ?? '' : ''), '');
  const echoesCard = part.tone === 'error' && part.kind !== 'hook' && stopRaw !== '' && (echoesStopError(detail ?? '', stopRaw) || echoesStopError(part.title, stopRaw));
  const hostEnd = part.kind === 'task_done' && (part.detail ?? '').startsWith(BACKGROUND_JOBS.copy.endedDetail);
  const asJob = part.kind === 'task_done' && !(group && group.length > 1) && (isJobTask(jobTask) || (!jobTask && hostEnd));
  const fold = useFold(id ?? null, useFoldDefault('notice') || (reply && openReplies), { disabled: !detail });
  const open = fold.open;
  // ticket 1724: a finished reply is one line in the thread; a click on the line reads the full report in Details, the chevron opens it in place.
  const detailsChat = reply && !!detail && !!sessionId && !!id ? sessionId : null;
  const replyRef = useRef<HTMLDivElement>(null);
  useFindHidden(replyRef, reply && !!detail && !open, () => detail ?? '', () => { if (!fold.open) fold.toggle(); });
  // ticket 1803: a failed chat says it once, in the failure card: a notice that only repeats the card's reason is not drawn.
  if (echoesCard) return null;
  if (asJob) return <JobEndRow part={part} task={jobTask} id={id} />;
  if (group && group.length > 1 && part.kind === 'task_done') return <TaskEndGroup parts={group} id={id ?? `task-ends-${group.length}`} sessionId={sessionId} />;
  if (group && group.length > 1) return <HookGroup parts={group} id={id ?? `hooks-${group.length}`} />;
  if (part.kind === 'rewind') return <RewindNotice part={part} />;
  if (part.kind === 'limit' && part.limitStatus === 'rejected') return <LimitStoppedRow part={part} sessionId={sessionId} />;
  if (isHookBlockNotice(part)) return <HookBlockNotice part={part} id={id} repeat={repeat} />;
  // One quiet divider for thread events: a compaction and usage coming back read as markers, like a change of agent.
  if ((part.kind === 'compact' && part.tone !== 'error') || (part.kind === 'limit' && part.limitStatus === 'allowed')) {
    return (
      <div data-notice={part.kind}>
        <ThreadMarker kind={part.kind === 'compact' ? 'compacted' : 'resumed'} label={titleOf(part)} detail={noticeSuffix(part) ?? undefined} foldId={id}>
          {detail ? <p className="whitespace-pre-line text-center">{detail}</p> : undefined}
        </ThreadMarker>
      </div>
    );
  }
  // ticket 146: a hook that errored is a muted line (details on click); only a hook that blocked is toned.
  const quietHook = part.kind === 'hook' && part.tone === 'error';
  const toned = !quietHook && (part.tone === 'error' || part.tone === 'warning');
  const Icon = toned ? CircleAlert : end?.verb === 'stopped' ? CircleStop : noticeIcon[part.kind];
  const suffix = noticeSuffix(part);
  const noteOnly = !!detail && titleOf(part) === TRANSCRIPT_CHECK.notSavedTitle;
  // ticket 222: a hook's problem opens to the hook's own message, and says the hook is the user's (their Claude settings).
  const problem = isHookProblem(part);
  return (
    <div ref={replyRef} data-notice={part.kind} className="text-xs text-muted-foreground">
      {(() => {
        const label = (
          <>
            {/* ticket 1177 T15: one leading glyph. The "Claude Code isn't saving this chat" note has no action: ink, the chevron alone and the word Note first. */}
            {noteOnly ? null : <Icon aria-hidden className={cn('size-icon-sm shrink-0', toned && part.tone === 'error' && 'text-danger', toned && part.tone === 'warning' && 'text-muted-foreground')} />}
            {/* ticket 926: the title never shrinks to a letter next to the summary ("I · All six …" was "Background task finished" squeezed). */}
            <span className={cn('truncate', part.kind === 'task_done' && !taskName ? 'shrink-0' : 'min-w-0')}>{taskName && end ? BACKGROUND_REPLY.endTitle(taskName, end.verb) : noteOnly ? `Note: ${titleOf(part)}` : titleOf(part)}</span>
            {suffix ? <span className="shrink-0">· {suffix}</span> : null}
            {/* A reply's first sentence is shown, unless it only repeats the task's name (the row already says it). A job that ended has its note behind the chevron. */}
            {part.kind === 'task_done' && detail && !open && (reply ? !repeatsName(taskName, replySummary(detail)) : detail.length <= SMART_LINKS.inlineNoteMaxChars)
              ? <Truncate data-reply-summary text={`· ${reply ? replySummary(detail) : taskName ? noteRest(detail) : detail}`} full={reply ? undefined : detail} className="opacity-80" /> : null}
          </>
        );
        if (!detailsChat) {
          return (
            <Button look="text" variant="quiet" size="sm" {...fold.buttonProps} aria-expanded={detail ? open : undefined} disabled={!detail} className="w-full justify-start gap-1.5 disabled:opacity-100">
              {detail ? <FoldChevron open={open} /> : <span aria-hidden className="size-icon shrink-0" />}
              {label}
            </Button>
          );
        }
        return <ReplyHead chat={detailsChat} refId={id!.replace(/^calm:/, '')} open={open} toggle={fold.toggle} controls={fold.buttonProps['aria-controls']}>{label}</ReplyHead>;
      })()}
      {open && problem ? <p data-hook-source className="mb-1 ml-6 text-xs text-muted-foreground">{QUIET_WORK.hookSource}</p> : null}
      {open && detail && reply ? (
        // ticket 926: a reply reads like any answer: markdown at the reading size, full height (a very long one folds after its opening block).
        <div {...fold.panelProps} data-background-reply className="mb-1 ml-6 mt-1 text-foreground">
          <ReplyBody id={(id ?? 'notice') + ':rest'} text={detail} />
        </div>
      ) : open && detail && !detail.includes('\n') && detail.length < AGENT_ACTIVITY.shortReplyChars ? (
        <p {...fold.panelProps} className="mb-1 ml-6 text-sm text-foreground">{detail}</p>
      ) : open && detail ? (
        <pre {...fold.panelProps} className="mb-1 ml-6 whitespace-pre-wrap rounded-md border border-well-border bg-well p-2 type-code text-well-foreground">{detail}</pre>
      ) : null}
    </div>
  );
}
export const NoticeRow = memo(NoticeRowImpl);


/** ticket 62: the quiet "Retrying… (2/10)" / "Compacting conversation…" line under a working turn. */
export function ActivityLine({ sessionId }: { sessionId: string }) {
  const activity = useIdx((s) => s.activity[sessionId]);
  if (!activity || activity.kind === 'none') return null;
  const text = activity.kind === 'retry'
    ? `Retrying…${activity.maxRetries > 0 ? ` (${activity.attempt}/${activity.maxRetries})` : ''}${activity.error ? ` · ${activity.error.replaceAll('_', ' ')}` : ''}`
    : activity.kind === 'note' ? activity.text : 'Compacting conversation…';
  const Icon = activity.kind === 'retry' ? RotateCw : Minimize2;
  return (
    <p role="status" data-testid="chat-activity" className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <Icon aria-hidden className="size-icon-sm shrink-0" />
      <span>{text}</span>
    </p>
  );
}
