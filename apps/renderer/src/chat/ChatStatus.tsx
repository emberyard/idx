import { ACCOUNTS, AGENT_ACTIVITY, BACKGROUND_WORK, CHECKLIST, CLI_FEATURES, CONTEXT_MAP, LONG_CHAT, TASKS_CHIP, DETAILS, RENDERER } from '#config';
import { ChatAgentRows } from './ChatAgentRows';
import { runningChatAgents, useChatAgents } from './chatAgents';
import { OpenChip } from '../details/OpenChip';
import { useIsAntigravityChat } from '../antigravity/AntigravityChat';
import { chatCli } from './cliFeatures';
import { ContextMapView } from './ContextMapView';
import { LimitReached } from '../accounts/LimitReached';
import { Bot, PanelRight, ChevronsRight, Circle, CircleCheck, CircleDashed, CircleDot, CircleSlash, Eye, ListChecks, FileText, Gauge, Layers, type LucideIcon, Minimize2, Square, SquareTerminal, X } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { Message } from '../host/rpc';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';
import { formatDuration, formatTokens } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useActions, useIdx } from '../store/context';
import { useDetails } from '../details/useDetails';
import { EMPTY_MESSAGES } from '../store/store';
import { Button, contextFillTone, contextTextTone, IconButton, Popover as KitPopover, StatusGlyph, Tooltip, Truncate } from '../ui';
import { contextLevel } from '@idx/protocol/limit-view';
import { resetLabel, taskElapsed, taskState } from './AgentActivity';
import { InlineMarkdown, stripInlineMarkdown } from './inlineMarkdown';
import { chatTasks, latestContext, latestLimit, type TaskPart } from './timeline';
import { runningWork } from './jobs';
import { useFootInView } from './footInView';
import { chatChecklist, type ItemStatus } from './checklist';

export const chip = 'inline-flex min-h-control-xs min-w-0 shrink items-center gap-1 overflow-hidden rounded-md px-1.5 text-xs text-muted-foreground transition-quick hover:bg-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-icon-sm [&_svg]:shrink-0';

/** ticket 926 (audit c033): one popover at a time. The open one's close; opening another closes it (a key or a click inside one chip no longer stacks panels). */
let closeOpenPopover: (() => void) | null = null;

/** A small anchored panel (outside click and Escape close it; opening another popover closes it too). */
export function Popover({ anchor, open, onClose, label, children, side = 'bottom', align = 'end' }: { anchor: React.RefObject<HTMLElement | null>; open: boolean; onClose: () => void; label: string; children: ReactNode; side?: 'bottom' | 'top'; align?: 'start' | 'end' }) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return undefined;
    const mine = () => closeRef.current();
    if (closeOpenPopover && closeOpenPopover !== mine) closeOpenPopover();
    closeOpenPopover = mine;
    return () => { if (closeOpenPopover === mine) closeOpenPopover = null; };
  }, [open]);
  // ticket 1164: the panel itself is the kit's Popover (focus stays where it was; a press outside and Esc close it).
  return <KitPopover open={open} onOpenChange={(o) => { if (!o) onClose(); }} anchorRef={anchor} label={label} side={side} align={align} focus="stay" className="max-h-[calc(100dvh-var(--idx-size-topbar)-var(--idx-size-spacing)*4)] w-tray overflow-y-auto p-1 text-sm">{children}</KitPopover>;
}

const taskIcon = (t: TaskPart): LucideIcon =>
  t.taskType === 'local_agent' ? Bot : t.monitor || t.taskType.includes('monitor') ? Eye : t.taskType === 'local_bash' ? SquareTerminal : Layers;
const taskKind = (t: TaskPart): string =>
  t.taskType === 'local_agent' ? (t.subagentType ?? 'Subagent') : t.monitor || t.taskType.includes('monitor') ? 'Monitor' : t.taskType === 'local_bash' || t.detached ? 'Shell' : 'Task';

/** A running background shell's output path, from its "Output is being written to: …" tool result. */
export function outputFileOf(task: TaskPart, messages: readonly Message[]): string | null {
  if (task.outputFile) return task.outputFile;
  if (!task.toolUseId) return null;
  for (let i = messages.length - 1; i >= 0; i--) {
    for (const p of messages[i]!.parts) {
      if (p.type !== 'tool_result' || p.id !== task.toolUseId) continue;
      const m = /Output is being written to: (.+)$/m.exec(p.output);
      if (!m?.[1]) return null;
      const cut = m[1].search(/\.\s/);
      const path = (cut === -1 ? m[1] : m[1].slice(0, cut)).trim().replace(/\.$/, '');
      return path || null;
    }
  }
  return null;
}

function TaskRow({ task, sessionId, messages, now, nested = false, onOpened }: { task: TaskPart; sessionId: string; messages: readonly Message[]; now: number; nested?: boolean; onOpened?: () => void }) {
  const actions = useActions();
  const details = useDetails(sessionId);
  const state = taskState(task, task.status === 'running');
  const Icon = taskIcon(task);
  const file = outputFileOf(task, messages);
  return (
    <li data-task={task.taskId} data-status={task.status} className={cn('flex min-w-0 items-start gap-2 rounded-md px-2 py-1.5 hover:bg-hover', nested && 'ml-4')}>
      <Icon aria-hidden className="mt-0.5 size-icon shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col">
        <Truncate text={task.purpose || task.description || taskKind(task)} className="text-foreground" />
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
          <StatusGlyph kind={state.glyph} label={state.label} />
          <span>{state.label}</span>
          <span aria-hidden>·</span>
          <span>{formatDuration(taskElapsed(task, now))}</span>
          <span aria-hidden>·</span>
          <span className="truncate">{taskKind(task)}{task.background ? ' · background' : ''}</span>
          {task.tokens !== undefined ? <><span aria-hidden>·</span><span>{formatTokens(task.tokens)} tokens</span></> : null}
        </span>
        {/* A subagent's summary is its whole report (the card shows it); shells and monitors get their one line, unless it only repeats the title. */}
        {task.summary && task.status !== 'running' && task.taskType !== 'local_agent' && !task.summary.includes(task.description) ? <Truncate text={stripInlineMarkdown(task.summary)} className="text-xs text-muted-foreground"><InlineMarkdown text={task.summary} /></Truncate> : null}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {/* ticket 258 (absorbs 200): a sub-agent's row opens the same Details view the chat's chip opens. */}
        {task.taskType === 'local_agent' && task.toolUseId ? (
          <IconButton label={`Open ${task.description || taskKind(task)} in Details`} size="xs" variant="quiet" onClick={() => { details.open({ kind: 'agent', id: task.toolUseId! }); onOpened?.(); }}><PanelRight /></IconButton>
        ) : null}
        {/* ticket 1410: a job's output opens as its log in Details, never in another app. */}
        {file ? (
          <IconButton label={`${BACKGROUND_WORK.viewLog}: ${task.description || taskKind(task)}`} size="xs" variant="quiet" data-task-view-log onClick={() => { details.open({ kind: 'job', id: task.taskId }); onOpened?.(); }}><FileText /></IconButton>
        ) : null}
        {/* ticket 200: a task the turn is waiting on can go to the background (the terminal's Ctrl+B); the SDK moves it, the turn goes on. */}
        {task.status === 'running' && !task.background && task.toolUseId ? (
          <IconButton label={`Move ${task.description || taskKind(task)} to the background`} size="xs" variant="quiet" onClick={() => void actions.moveToBackground(sessionId, task.toolUseId)}><ChevronsRight /></IconButton>
        ) : null}
        {task.status === 'running' ? (
          <IconButton label={`Stop ${task.description || taskKind(task)}`} size="xs" variant="quiet" onClick={() => void actions.stopTask(sessionId, task.taskId)}><Square /></IconButton>
        ) : null}
      </div>
    </li>
  );
}

/** ticket 200: each task right after the task that launched it (parentTaskId), the child indented; order otherwise unchanged. */
export function nestUnder(tasks: readonly TaskPart[]): Array<{ task: TaskPart; nested: boolean }> {
  const ids = new Set(tasks.map((t) => t.taskId));
  const children = new Map<string, TaskPart[]>();
  for (const t of tasks) {
    if (t.parentTaskId === undefined || !ids.has(t.parentTaskId)) continue;
    const list = children.get(t.parentTaskId) ?? [];
    list.push(t);
    children.set(t.parentTaskId, list);
  }
  const out: Array<{ task: TaskPart; nested: boolean }> = [];
  const seen = new Set<string>();
  const walk = (t: TaskPart, nested: boolean): void => {
    if (seen.has(t.taskId)) return;
    seen.add(t.taskId);
    out.push({ task: t, nested });
    for (const c of children.get(t.taskId) ?? []) walk(c, true);
  };
  for (const t of tasks) {
    if (t.parentTaskId !== undefined && ids.has(t.parentTaskId)) continue;
    walk(t, false);
  }
  for (const t of tasks) if (!seen.has(t.taskId)) walk(t, false);
  return out;
}

/**
 * ticket 62: the chat header's running chip and its tray: every background shell, monitor and subagent of the chat, running first,
 * then the few that finished last. Stop and output per row.
 * ticket 632 (H2/H3): the chip counts exactly what the Background work list at the foot of the chat counts (`runningWork`), in the same
 * words ("2 running"), and shows only while something runs AND that list is scrolled out of view. Finished jobs no longer keep a chip:
 * the chat menu's "Background jobs…" opens this same tray (`open` / `onOpenChange`, anchored to `anchor` when the chip is hidden).
 * The chip's ring is static (ticket 630: the only spinner of a chat is the header's working ring).
 */
export function RunningTray({ sessionId, open: openProp, onOpenChange, anchor: anchorProp, chip = true }: { sessionId: string; open?: boolean; onOpenChange?: (open: boolean) => void; anchor?: React.RefObject<HTMLElement | null>; /** ticket 1183 (R2A2): false = no chip of its own (the chat menu's Background jobs row opens the list). */ chip?: boolean }) {
  const messages = useIdx((s) => s.messages[sessionId] ?? EMPTY_MESSAGES);
  const working = useIdx((s) => s.sessions[sessionId]?.status === 'working');
  const tasks = useMemo(() => chatTasks(messages), [messages]);
  const running = useMemo(() => runningWork(messages, working), [messages, working]);
  // ticket 1399: what the chat started on its own counts in the same number as the foot list.
  const ownAll = useChatAgents(sessionId);
  const own = useMemo(() => runningChatAgents(ownAll), [ownAll]);
  const footVisible = useFootInView(sessionId);
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = (o: boolean) => { setOpenState(o); onOpenChange?.(o); };
  const chipRef = useRef<HTMLButtonElement>(null);
  const now = useNow(open || running.length + own.length > 0 ? RENDERER.clockTickMs : AGENT_ACTIVITY.idleTickMs);
  if (tasks.length === 0 && own.length === 0) return null;
  const runningIds = new Set(running.map((t) => t.taskId));
  // A task the turn is waiting on (not counted: it is the live line's step) stays listed so it can still go to the background.
  const inTurn = tasks.filter((t) => t.status === 'running' && !runningIds.has(t.taskId));
  const finished = tasks.filter((t) => t.status !== 'running').slice(0, AGENT_ACTIVITY.trayRecentFinished);
  const count = running.length + own.length;
  const chipShown = chip && count > 0 && !footVisible;
  const hint = TASKS_CHIP.title(count, tasks.length - running.length);
  const anchor = chipShown || !anchorProp ? chipRef : anchorProp;
  return (
    <>
      {chipShown ? (
        <Tooltip label={hint}>
          <Button ref={chipRef} variant="quiet" size="sm" data-testid="running-badge" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}
            aria-label={hint} className="tabular-nums text-foreground">
            <Layers aria-hidden />
            <span>{TASKS_CHIP.running(count)}</span>
          </Button>
        </Tooltip>
      ) : null}
      <Popover anchor={anchor} open={open && (chipShown || anchorProp !== undefined)} onClose={() => setOpen(false)} label={TASKS_CHIP.listLabel}>
        <div className="max-h-tray-list-max overflow-y-auto">
          {count > 0 ? <p className="px-2 py-1 text-xs font-medium text-muted-foreground">Running</p> : null}
          {own.length > 0 ? <ChatAgentRows list={own} now={now} className="px-2" /> : null}
          <ul>{nestUnder(running).map(({ task: t, nested }) => <TaskRow key={t.taskId} task={t} nested={nested} sessionId={sessionId} messages={messages} now={now} onOpened={() => setOpen(false)} />)}</ul>
          {inTurn.length > 0 ? <p className="px-2 py-1 text-xs font-medium text-muted-foreground">{TASKS_CHIP.inTurn}</p> : null}
          <ul>{inTurn.map((t) => <TaskRow key={t.taskId} task={t} sessionId={sessionId} messages={messages} now={now} onOpened={() => setOpen(false)} />)}</ul>
          {finished.length > 0 ? <p className="px-2 py-1 text-xs font-medium text-muted-foreground">Finished</p> : null}
          <FinishedTray tasks={finished} sessionId={sessionId} messages={messages} now={now} onOpened={() => setOpen(false)} />
        </div>
      </Popover>
    </>
  );
}

/** ticket 802: finished sub-agents in the background list share one row. Other finished jobs stay one row each. Running rows are above this. */
function FinishedTray({ tasks, sessionId, messages, now, onOpened }: { tasks: readonly TaskPart[]; sessionId: string; messages: readonly Message[]; now: number; onOpened: () => void }) {
  const [open, setOpen] = useState(false);
  const agents = tasks.filter((t) => t.taskType === 'local_agent' && t.status !== 'failed');
  const rest = tasks.filter((t) => !(t.taskType === 'local_agent' && t.status !== 'failed'));
  const folded = agents.length >= LONG_CHAT.foldAt;
  const rows = folded ? rest : tasks;
  return (
    <ul>
      {folded ? (
        <li data-bg-finished-agents={agents.length} className="px-2 py-1">
          <Button variant="quiet" size="sm" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="text-left text-muted-foreground">{LONG_CHAT.finishedAgents(agents.length)}</Button>
          {open ? <ul className="mt-1 flex flex-col motion-safe:transition-opacity motion-safe:duration-(--idx-motion-quick) motion-reduce:transition-none">{agents.map((t) => <TaskRow key={t.taskId} task={t} sessionId={sessionId} messages={messages} now={now} onOpened={onOpened} />)}</ul> : null}
        </li>
      ) : null}
      {rows.map((t) => <TaskRow key={t.taskId} task={t} sessionId={sessionId} messages={messages} now={now} onOpened={onOpened} />)}
    </ul>
  );
}

const ITEM_ICON: Record<ItemStatus, LucideIcon> = { pending: Circle, in_progress: CircleDot, completed: CircleCheck, cancelled: CircleSlash, blocked: CircleDashed };

/** ticket 243: one checklist line with its glyph and a plain status word (the glyph alone is not the only signal). */
export function ChecklistItemRow({ text, activeText, status, blocked }: { text: string; activeText?: string | undefined; status: ItemStatus; blocked?: boolean }) {
  const Icon = ITEM_ICON[status];
  const label = CHECKLIST.statusLabels[status] ?? status;
  return (
    <li data-checklist-item={status} className="flex min-w-0 items-start gap-2 rounded-md px-2 py-1 text-sm">
      <Icon aria-hidden className={cn('mt-0.5 size-icon shrink-0', status === 'in_progress' ? 'text-foreground' : 'text-muted-foreground')} />
      <span className="min-w-0 flex-1">
        <span className={cn('wrap-anywhere', status === 'completed' || status === 'cancelled' ? 'text-muted-foreground line-through' : 'text-foreground')}>{status === 'in_progress' && activeText ? activeText : text}</span>
        <span className="sr-only"> ({label})</span>
        {blocked && status !== 'blocked' ? <span className="block text-xs text-muted-foreground">Waiting on another item</span> : null}
      </span>
    </li>
  );
}

/**
 * ticket 243: "To-do 3/7" in the chat header: the agent's own checklist (Claude's task tools or TodoWrite, Gemini's plan), live, with
 * the item being worked on first in the tooltip. A chip with a small list, not a second inspector; hidden until the agent makes one.
 */
export function ChecklistChip({ sessionId }: { sessionId: string }) {
  const messages = useIdx((s) => s.messages[sessionId] ?? EMPTY_MESSAGES);
  const list = useMemo(() => chatChecklist(messages), [messages]);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  if (list.items.length === 0) return null;
  const count = CHECKLIST.count(list.done, list.items.length);
  const now = list.current ? (list.current.activeText ?? list.current.text) : undefined;
  const label = `${CHECKLIST.title} ${count}${now ? `. Now: ${now}` : ''}`;
  const tip = now ? CHECKLIST.working(now) : `${CHECKLIST.title} ${count}`;
  return (
    <>
      <Tooltip label={tip}>
        <Button variant="quiet" size="sm" ref={anchor} data-testid="checklist-chip" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}
          aria-label={label} aria-description={tip !== label ? tip : undefined} className={cn('tabular-nums', now && 'text-foreground')}>
          <ListChecks aria-hidden />
          <span>{`${CHECKLIST.title} ${count}`}</span>
        </Button>
      </Tooltip>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} label="Checklist of this chat">
        {/* ticket 272: the same list at full size, live, in Details. */}
        <div className="flex justify-end px-2 pt-1"><OpenChip chat={sessionId} item={{ kind: 'todos', id: DETAILS.todosLatestId }} onToggle={() => setOpen(false)} /></div>
        <ul className="max-h-tray-list-max overflow-y-auto">
          {list.items.slice(0, CHECKLIST.popoverMax).map((i) => <ChecklistItemRow key={i.id} text={i.text} activeText={i.activeText} status={i.status} blocked={i.blockedBy.some((b) => list.items.find((x) => x.id === b && x.status !== 'completed') !== undefined)} />)}
        </ul>
        {list.items.length > CHECKLIST.popoverMax ? <p className="px-2 py-1 text-xs text-muted-foreground">{`and ${list.items.length - CHECKLIST.popoverMax} more`}</p> : null}
      </Popover>
    </>
  );
}

/**
 * ticket 62: "72% context" in the chat header, with the token counts, the context map and "Compact now". ticket 632 (H4): the chip shows
 * only from the warn level up; below it the chat menu's "Context window…" opens the same panel (`open` / `onOpenChange`, anchored to
 * `anchor` while the chip is hidden).
 */
export function ContextMeter({ sessionId, open: openProp, onOpenChange, anchor: anchorProp, showChip = true }: { sessionId: string; open?: boolean; onOpenChange?: (open: boolean) => void; anchor?: React.RefObject<HTMLElement | null>; showChip?: boolean }) {
  const messages = useIdx((s) => s.messages[sessionId] ?? EMPTY_MESSAGES);
  const ctx = useMemo(() => latestContext(messages), [messages]);
  const working = useIdx((s) => s.sessions[sessionId]?.status === 'working');
  const actions = useActions();
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = (o: boolean) => { setOpenState(o); onOpenChange?.(o); };
  const [mapOpen, setMapOpen] = useState(false);
  const chipRef = useRef<HTMLButtonElement>(null);
  const kind = useIdx((s) => s.sessions[sessionId]?.kind);
  const cli = chatCli(kind, useIsAntigravityChat(sessionId));
  // ticket 632 (H4): the chip shows only when the context needs attention (at the warn level and above). Below it, and before the CLI
  // reports anything, the figure (or why there is none: ticket 473) is in Chat settings and the chat menu's "Context window…".
  if (!ctx || ctx.maxTokens === 0) return null;
  const pct = Math.round(ctx.percentage);
  const chipShown = showChip && pct >= AGENT_ACTIVITY.contextWarnPercent;
  const anchor = chipShown || !anchorProp ? chipRef : anchorProp;
  // ticket 630: amber and red belong to "Needs you"; a filling context is a neutral notice (showing up at all is the signal).
  const tone = 'text-foreground';
  const compact = () => {
    setOpen(false);
    void actions.send({ text: AGENT_ACTIVITY.compactCommand, attachments: [], mode: 'send' });
  };
  const compactTip = working ? 'Available when Claude finishes this reply' : '';
  const compactButton = (
    <Button size="sm" variant="secondary" disabled={working} aria-description={compactTip || undefined} onClick={compact} className="self-start">
      <Minimize2 />Compact now
    </Button>
  );
  return (
    <>
      {chip && chipShown ? (
        <Button variant="quiet" size="sm" ref={chipRef} data-testid="context-meter" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}
          aria-label={`Context ${pct}% used`} className={cn('tabular-nums', tone)}>
          <Gauge aria-hidden />
          <span>{`${pct}% context`}</span>
        </Button>
      ) : null}
      <Popover anchor={anchor} open={open && (chipShown || anchorProp !== undefined)} onClose={() => { setOpen(false); setMapOpen(false); }} label={CLI_FEATURES.contextPanel}>
        <div className="flex flex-col gap-2 p-2">
          <p className="text-sm text-foreground">{CLI_FEATURES.memoryFull(pct)}</p>
          {(() => {
            // The context meter fills up (fill = used): ink, amber when close to full, red when almost full, one phrase (`contextLevel`).
            const step = contextLevel(ctx.percentage);
            return (
              <>
                <div aria-hidden data-context-level={step.level} className="h-1 overflow-hidden rounded-full bg-hover">
                  <div className={cn('h-full rounded-full', contextFillTone(step.level))} style={{ width: `${Math.min(100, Math.max(0, ctx.percentage))}%` }} />
                </div>
                {step.word ? <p data-testid="context-level" className={cn('text-xs', contextTextTone(step.level))}>{step.word}</p> : null}
              </>
            );
          })()}
          {/* ticket 537: what fills it, read from the CLI when asked (never after a turn). */}
          <Button size="sm" variant="ghost" aria-expanded={mapOpen} data-testid="context-map-toggle" onClick={() => setMapOpen(!mapOpen)} className="self-start">
            {mapOpen ? CONTEXT_MAP.close : CONTEXT_MAP.open}
          </Button>
          {mapOpen && cli ? <ContextMapView sessionId={sessionId} cli={cli} cliName={CLI_FEATURES.names[cli]} /> : null}
          <p className="text-xs text-muted-foreground">Compacting summarises the conversation so far to free space. Claude Code also does it on its own when the context fills up.</p>
          {compactTip ? <Tooltip label={compactTip} className="self-start">{compactButton}</Tooltip> : compactButton}
        </div>
      </Popover>
    </>
  );
}

/** ticket 62 / 314: the reached-limit strip above the composer (see accounts/LimitReached). */
export function LimitBanner({ sessionId }: { sessionId: string }) { return <LimitReached sessionId={sessionId} />; }
