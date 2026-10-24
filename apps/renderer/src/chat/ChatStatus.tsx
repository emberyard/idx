import { AGENT_ACTIVITY, CHECKLIST, CLI_FEATURES, CONTEXT_MAP, TASKS_CHIP, DETAILS, RENDERER } from '#config';
import { OpenChip } from '../details/OpenChip';
import { DimmedChip } from '../composer/DimmedChip';
import { useIsAntigravityChat } from '../antigravity/AntigravityChat';
import { chatCli, featureState } from './cliFeatures';
import { ContextMapView } from './ContextMapView';
import { LimitReached } from '../accounts/LimitReached';
import { Bot, PanelRight, ChevronsRight, Circle, CircleCheck, CircleDashed, CircleDot, CircleSlash, Eye, ListChecks, FileText, Gauge, Layers, type LucideIcon, Minimize2, Square, SquareTerminal, X } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { Message } from '../host/rpc';
import { cn } from '../lib/cn';
import { useEditor } from '../lib/editor';
import { useReadingWidth } from '../lib/readingWidth';
import { formatDuration, formatTokens } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useActions, useIdx } from '../store/context';
import { useDetails } from '../details/useDetails';
import { EMPTY_MESSAGES } from '../store/store';
import { Button, IconButton, Portal, StatusGlyph, useFloating } from '../ui';
import { resetLabel, taskElapsed, taskState } from './AgentActivity';
import { chatTasks, latestContext, latestLimit, type TaskPart } from './timeline';
import { chatChecklist, type ItemStatus } from './checklist';

export const chip = 'inline-flex h-control-xs min-w-0 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground transition-quick hover:bg-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-icon-sm [&_svg]:shrink-0';

/** A small anchored panel (outside click and Escape close it). */
export function Popover({ anchor, open, onClose, label, children }: { anchor: React.RefObject<HTMLElement | null>; open: boolean; onClose: () => void; label: string; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const pos = useFloating(anchor, panel, open, { side: 'bottom', align: 'end' });
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !anchor.current?.contains(t)) onClose();
    };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); anchor.current?.focus(); } };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key, true); };
  }, [open, onClose, anchor]);
  if (!open) return null;
  return (
    <Portal>
      <div ref={panel} role="dialog" aria-label={label} style={pos ? { left: pos.left, top: pos.top, maxHeight: pos.maxHeight, maxWidth: pos.maxWidth } : { visibility: 'hidden' }}
        className="glass app-no-drag fixed z-50 w-tray animate-popup-in overflow-y-auto overscroll-contain rounded-lg border border-border p-1 text-sm shadow-menu outline-none">
        {children}
      </div>
    </Portal>
  );
}

const taskIcon = (t: TaskPart): LucideIcon =>
  t.taskType === 'local_agent' ? Bot : t.taskType === 'local_bash' ? SquareTerminal : t.taskType.includes('monitor') ? Eye : Layers;
const taskKind = (t: TaskPart): string =>
  t.taskType === 'local_agent' ? (t.subagentType ?? 'Subagent') : t.taskType === 'local_bash' ? 'Shell' : t.taskType.includes('monitor') ? 'Monitor' : 'Task';

/** A running background shell's output path, from its "Output is being written to: …" tool result. */
export function outputFileOf(task: TaskPart, messages: readonly Message[]): string | null {
  if (task.outputFile) return task.outputFile;
  if (!task.toolUseId) return null;
  for (let i = messages.length - 1; i >= 0; i--) {
    for (const p of messages[i]!.parts) {
      if (p.type !== 'tool_result' || p.id !== task.toolUseId) continue;
      const m = /Output is being written to: (\S+?)\.?(\s|$)/.exec(p.output);
      return m?.[1] ?? null;
    }
  }
  return null;
}

function TaskRow({ task, sessionId, messages, now, nested = false, onOpened }: { task: TaskPart; sessionId: string; messages: readonly Message[]; now: number; nested?: boolean; onOpened?: () => void }) {
  const actions = useActions();
  const details = useDetails(sessionId);
  const editor = useEditor();
  const state = taskState(task, task.status === 'running');
  const Icon = taskIcon(task);
  const file = outputFileOf(task, messages);
  return (
    <li data-task={task.taskId} data-status={task.status} className={cn('flex min-w-0 items-start gap-2 rounded-md px-2 py-1.5 hover:bg-hover', nested && 'ml-4')}>
      <Icon aria-hidden className="mt-0.5 size-icon shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-foreground/90" title={task.description}>{task.description || taskKind(task)}</span>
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
        {task.summary && task.status !== 'running' && task.taskType !== 'local_agent' && !task.summary.includes(task.description) ? <span className="truncate text-xs text-muted-foreground" title={task.summary}>{task.summary}</span> : null}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {/* ticket 258 (absorbs 200): a sub-agent's row opens the same Details view the chat's chip opens. */}
        {task.taskType === 'local_agent' && task.toolUseId ? (
          <IconButton label={`Open ${task.description || taskKind(task)} in Details`} size="xs" variant="ghost-muted" onClick={() => { details.open({ kind: 'agent', id: task.toolUseId! }); onOpened?.(); }}><PanelRight /></IconButton>
        ) : null}
        {file ? (
          <IconButton label={`Open output in ${editor.label}`} size="xs" variant="ghost-muted" onClick={() => editor.open(file)}><FileText /></IconButton>
        ) : null}
        {/* ticket 200: a task the turn is waiting on can go to the background (the terminal's Ctrl+B); the SDK moves it, the turn goes on. */}
        {task.status === 'running' && !task.background && task.toolUseId ? (
          <IconButton label={`Move ${task.description || taskKind(task)} to the background`} size="xs" variant="ghost-muted" onClick={() => void actions.moveToBackground(sessionId, task.toolUseId)}><ChevronsRight /></IconButton>
        ) : null}
        {task.status === 'running' ? (
          <IconButton label={`Stop ${task.description || taskKind(task)}`} size="xs" variant="ghost-muted" onClick={() => void actions.stopTask(sessionId, task.taskId)}><Square /></IconButton>
        ) : null}
      </div>
    </li>
  );
}

/** ticket 200: each task right after the task that launched it (parentTaskId), the child indented; order otherwise unchanged. */
export function nestUnder(tasks: readonly TaskPart[]): Array<{ task: TaskPart; nested: boolean }> {
  const ids = new Set(tasks.map((t) => t.taskId));
  const out: Array<{ task: TaskPart; nested: boolean }> = [];
  for (const t of tasks) {
    if (t.parentTaskId !== undefined && ids.has(t.parentTaskId)) continue;
    out.push({ task: t, nested: false });
    for (const c of tasks.filter((x) => x.parentTaskId === t.taskId)) out.push({ task: c, nested: true });
  }
  return out;
}

/**
 * ticket 62: the chat header's "Running" badge and its tray: every background shell, monitor and subagent of the chat,
 * running first, then the few that finished last. Stop and output per row. Hidden when the chat never ran a task.
 */
export function RunningTray({ sessionId }: { sessionId: string }) {
  const messages = useIdx((s) => s.messages[sessionId] ?? EMPTY_MESSAGES);
  const tasks = useMemo(() => chatTasks(messages), [messages]);
  const running = tasks.filter((t) => t.status === 'running');
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const now = useNow(open || running.length > 0 ? RENDERER.clockTickMs : AGENT_ACTIVITY.idleTickMs);
  if (tasks.length === 0) return null;
  const finished = tasks.filter((t) => t.status !== 'running').slice(0, AGENT_ACTIVITY.trayRecentFinished);
  // ticket 396: "Tasks · 1" said nothing. Running jobs say so; otherwise the chip says what the number counts (finished jobs and sub-agents).
  const label = running.length > 0 ? TASKS_CHIP.running(running.length) : TASKS_CHIP.finished(tasks.length);
  const hint = TASKS_CHIP.title(running.length, tasks.length - running.length);
  return (
    <>
      <button ref={anchor} type="button" data-testid="running-badge" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}
        aria-label={hint} title={hint} className={cn(chip, 'tabular-nums', running.length > 0 && 'text-foreground')}>
        {running.length > 0 ? <StatusGlyph kind="working" label="Running" /> : <Layers aria-hidden />}
        <span>{label}</span>
      </button>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} label={TASKS_CHIP.listLabel}>
        <div className="max-h-tray-list-max overflow-y-auto">
          {running.length > 0 ? <p className="px-2 py-1 text-xs font-medium text-subtle-foreground">Running</p> : null}
          <ul>{nestUnder(running).map(({ task: t, nested }) => <TaskRow key={t.taskId} task={t} nested={nested} sessionId={sessionId} messages={messages} now={now} onOpened={() => setOpen(false)} />)}</ul>
          {finished.length > 0 ? <p className="px-2 py-1 text-xs font-medium text-subtle-foreground">Finished</p> : null}
          <ul>{finished.map((t) => <TaskRow key={t.taskId} task={t} sessionId={sessionId} messages={messages} now={now} onOpened={() => setOpen(false)} />)}</ul>
        </div>
      </Popover>
    </>
  );
}

const ITEM_ICON: Record<ItemStatus, LucideIcon> = { pending: Circle, in_progress: CircleDot, completed: CircleCheck, cancelled: CircleSlash, blocked: CircleDashed };

/** ticket 243: one checklist line with its glyph and a plain status word (the glyph alone is not the only signal). */
export function ChecklistItemRow({ text, activeText, status, blocked }: { text: string; activeText?: string | undefined; status: ItemStatus; blocked?: boolean }) {
  const Icon = ITEM_ICON[status];
  const label = CHECKLIST.statusLabels[status] ?? status;
  return (
    <li data-checklist-item={status} className="flex min-w-0 items-start gap-2 rounded-md px-2 py-1 text-sm">
      <Icon aria-hidden className={cn('mt-0.5 size-icon shrink-0', status === 'in_progress' ? 'text-status-working' : 'text-muted-foreground')} />
      <span className="min-w-0 flex-1">
        <span className={cn('wrap-anywhere', status === 'completed' || status === 'cancelled' ? 'text-muted-foreground line-through' : 'text-foreground/90')}>{status === 'in_progress' && activeText ? activeText : text}</span>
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
  return (
    <>
      <button ref={anchor} type="button" data-testid="checklist-chip" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}
        aria-label={`${CHECKLIST.title} ${count}${now ? `. Now: ${now}` : ''}`} title={now ? CHECKLIST.working(now) : `${CHECKLIST.title} ${count}`} className={cn(chip, 'tabular-nums', now && 'text-foreground')}>
        <ListChecks aria-hidden />
        <span>{`${CHECKLIST.title} ${count}`}</span>
      </button>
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

/** ticket 62: "62% context" in the chat header, with the token counts and "Compact now". */
export function ContextMeter({ sessionId }: { sessionId: string }) {
  const messages = useIdx((s) => s.messages[sessionId] ?? EMPTY_MESSAGES);
  const ctx = useMemo(() => latestContext(messages), [messages]);
  const working = useIdx((s) => s.sessions[sessionId]?.status === 'working');
  const actions = useActions();
  const [open, setOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const kind = useIdx((s) => s.sessions[sessionId]?.kind);
  const cli = chatCli(kind, useIsAntigravityChat(sessionId));
  if (!ctx || ctx.maxTokens === 0) {
    // ticket 473 (D2): the meter keeps its place. A CLI that reports nothing says so ("Not reported by Cursor"); one that does
    // report says when it will (after the first reply). Same chip look, dimmed, the reason on hover and focus.
    if (cli === null) return null;
    const name = CLI_FEATURES.names[cli];
    const s = featureState(cli, 'context');
    return (
      <DimmedChip label={CLI_FEATURES.contextLabel} reason={s.supported ? CLI_FEATURES.contextWaiting : s.reason} data-testid="context-meter" className={cn(chip, 'tabular-nums hover:bg-transparent hover:text-muted-foreground')}>
        <Gauge aria-hidden /><span>{s.supported ? CLI_FEATURES.contextLabel : CLI_FEATURES.contextNotReported(name)}</span>
      </DimmedChip>
    );
  }
  const pct = Math.round(ctx.percentage);
  const tone = pct >= AGENT_ACTIVITY.contextAlertPercent ? 'text-error-foreground' : pct >= AGENT_ACTIVITY.contextWarnPercent ? 'text-warning-foreground' : undefined;
  const compact = () => {
    setOpen(false);
    void actions.send({ text: AGENT_ACTIVITY.compactCommand, attachments: [], mode: 'send' });
  };
  return (
    <>
      <button ref={anchor} type="button" data-testid="context-meter" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}
        aria-label={`Context ${pct}% used`} className={cn(chip, 'tabular-nums', tone)}>
        <Gauge aria-hidden />
        <span>{`${pct}% context`}</span>
      </button>
      <Popover anchor={anchor} open={open} onClose={() => { setOpen(false); setMapOpen(false); }} label="Context window">
        <div className="flex flex-col gap-2 p-2">
          <p className="text-sm text-foreground/90">{`${formatTokens(ctx.usedTokens)} of ${formatTokens(ctx.maxTokens)} tokens in context`}</p>
          <div aria-hidden className="h-1 overflow-hidden rounded-full bg-hover">
            <div className={cn('h-full rounded-full bg-status-working', pct >= AGENT_ACTIVITY.contextWarnPercent && 'bg-status-approval', pct >= AGENT_ACTIVITY.contextAlertPercent && 'bg-status-error')} style={{ width: `${Math.min(100, Math.max(0, ctx.percentage))}%` }} />
          </div>
          {/* ticket 537: what fills it, read from the CLI when asked (never after a turn). */}
          <Button size="sm" variant="ghost" aria-expanded={mapOpen} data-testid="context-map-toggle" onClick={() => setMapOpen(!mapOpen)} className="self-start">
            {mapOpen ? CONTEXT_MAP.close : CONTEXT_MAP.open}
          </Button>
          {mapOpen && cli ? <ContextMapView sessionId={sessionId} cli={cli} cliName={CLI_FEATURES.names[cli]} /> : null}
          <p className="text-xs text-muted-foreground">Compacting summarises the conversation so far to free space. Claude Code also does it on its own when the context fills up.</p>
          <Button size="sm" variant="outline" disabled={working} title={working ? 'Available when Claude finishes this turn' : undefined} onClick={compact} className="self-start">
            <Minimize2 />Compact now
          </Button>
        </div>
      </Popover>
    </>
  );
}

/** ticket 62 / 314: the reached-limit strip above the composer (see accounts/LimitReached). */
export function LimitBanner({ sessionId }: { sessionId: string }) { return <LimitReached sessionId={sessionId} />; }
