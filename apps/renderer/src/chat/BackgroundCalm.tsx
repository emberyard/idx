import { BACKGROUND_CALM, BACKGROUND_WORK, resolveEndOfTurnLimits } from '#config';
import { Bot, Copy, SquareTerminal, X, XCircle } from 'lucide-react';
import { useMemo } from 'react';
import type { Message } from '../host/rpc';
import { formatAge, formatDuration } from '../lib/format';
import { copyText } from '../lib/clipboard';
import { useNow } from '../lib/useNow';
import { cn } from '../lib/cn';
import { useActions, useIdx } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import { usePrefs } from '../theme/prefs';
import { Button, Fold, IconButton, StopConfirm, Truncate, useStopConfirm } from '../ui';
import { useDetails } from '../details/useDetails';
import { outputFileOf } from './ChatStatus';
import { NoticeRow } from './AgentActivity';
import { plainNote, workModel, type WorkItem } from './backgroundGroups';
import { lastUserAt, plainJobName, tailNotes, useBackgroundCount } from './backgroundCount';
import { useDismissedJobs } from './BackgroundWork';
import { useChatAgents } from './chatAgents';
import { failedJobs, jobTitle } from './jobs';
import { useRawTranscript } from './replayRepair';
import { buildTimeline, chatTasks } from './timeline';

/*
 * ticket 1552 (design options, not shipped). Details > Background work in the calm design: workers first; the shell jobs a worker started grouped
 * under it, closed with a count; everything that ended in one "N finished" row; the notes in one "N notes" row. Nothing here is a model call.
 */

function WorkRow({ item, sessionId, now, nested = false }: { item: WorkItem; sessionId: string; now: number; nested?: boolean }) {
  const actions = useActions();
  const stop = useStopConfirm();
  const worker = item.kind === 'worker';
  const Icon = worker ? Bot : SquareTerminal;
  const word = item.running ? BACKGROUND_WORK.running : worker ? BACKGROUND_WORK.finished : BACKGROUND_WORK.ended;
  const ran = formatDuration(Math.max(0, (item.running ? now : (item.endedAt ?? now)) - item.startedAt));
  const hover = item.command ? BACKGROUND_WORK.commandHover(item.command) : item.name;
  const copy = item.command && !worker ? (
    <IconButton label={BACKGROUND_CALM.copy} size="xs" variant="quiet" data-bg-copy className="shrink-0 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100" onClick={() => void copyText(item.command!, BACKGROUND_CALM.copied)}><Copy /></IconButton>
  ) : null;
  const meta = BACKGROUND_CALM.ranFor(word, ran);
  return (
    <li data-bg-row={item.id} data-bg-kind={item.kind} data-bg-running={item.running ? '' : undefined} className={cn('group/row flex min-w-0 flex-col py-1 type-meta text-muted-foreground', nested && 'pl-1')}>
      <span className="flex min-w-0 items-center gap-2">
        <Icon aria-hidden className="size-icon-sm shrink-0" />
        <Truncate text={item.name} full={hover !== item.name ? hover : undefined} data-bg-name className={cn('min-w-0 flex-1', item.running ? 'text-foreground' : 'text-muted-foreground')} />
        {/* An ended row is one line, its time at the end ("Ended" is said once, by the fold above). Copy appears on hover or focus. */}
        {item.running ? null : <span data-bg-state className="shrink-0 tabular-nums">{ran}</span>}
        {item.running ? null : copy}
      </span>
      {item.running ? (
        <span className="flex min-w-0 items-center gap-1 pl-6">
          <span data-bg-state className="shrink-0 tabular-nums">{meta}</span>
          <span className="flex-1" />
          {copy}
          {item.stop ? (
            <Button ref={stop.trigger} size="sm" variant="quiet" data-bg-stop aria-expanded={stop.asking} aria-label={`${BACKGROUND_WORK.stop} ${item.name}`} onClick={stop.ask}>{BACKGROUND_WORK.stopAsk}</Button>
          ) : null}
        </span>
      ) : null}
      {worker && item.line && item.running ? <Truncate text={item.line} data-bg-line className="pl-6" /> : null}
      {stop.asking && item.stop ? (
        <StopConfirm destructive initialFocus="cancel" question={BACKGROUND_WORK.confirmJob(item.name, ran)} onCancel={stop.close}
          onConfirm={() => { stop.close(); const s = item.stop!; if (s.kind === 'task') void actions.stopTask(sessionId, s.taskId); else void actions.stopChatAgent(sessionId, s.pid); }} />
      ) : null}
    </li>
  );
}

function FailedRow({ taskId, name, command, endedAt, sessionId, messages, now }: { taskId: string; name: string; command: string; endedAt: number | undefined; sessionId: string; messages: readonly Message[]; now: number }) {
  const details = useDetails(sessionId);
  const dismiss = useDismissedJobs((s) => s.dismiss);
  const task = chatTasks(messages).find((t) => t.taskId === taskId);
  const file = task ? outputFileOf(task, messages) : null;
  return (
    <li data-bg-row={taskId} data-bg-failed="" className="flex min-w-0 items-center gap-2 py-1 type-meta text-muted-foreground">
      <XCircle aria-hidden className="size-icon-sm shrink-0 text-danger" />
      <Truncate text={name} full={BACKGROUND_WORK.commandHover(command)} data-bg-name className="min-w-0 flex-1 text-foreground" />
      <span data-bg-state className="shrink-0 font-medium text-danger-text">{BACKGROUND_WORK.failed}{endedAt !== undefined ? ` · ${formatAge(Math.max(0, now - endedAt))}` : ''}</span>
      {file ? <Button size="sm" variant="quiet" data-bg-view-log onClick={() => details.open({ kind: 'job', id: taskId })}>{BACKGROUND_WORK.viewLog}</Button> : null}
      <IconButton label={`${BACKGROUND_WORK.dismiss}: ${name}`} size="xs" variant="quiet" data-bg-dismiss onClick={() => dismiss(taskId)}><X /></IconButton>
    </li>
  );
}

const foldHead = 'type-meta text-muted-foreground';

/** The list in Details. `null` when the chat has nothing running, ended or noted. */
export function BackgroundList({ sessionId }: { sessionId: string }) {
  const messages = useIdx((s) => s.messages[sessionId] ?? EMPTY_MESSAGES);
  const working = useIdx((s) => s.sessions[sessionId]?.status === 'working');
  const count = useBackgroundCount(sessionId);
  const procs = useChatAgents(sessionId);
  const now = useNow(count.running > 0 ? 1000 : 30_000);
  const dismissed = useDismissedJobs((s) => s.ids);
  const endSeconds = usePrefs((p) => p.endOfTurnSeconds);
  const endSteps = usePrefs((p) => p.endOfTurnSteps);
  const rawView = useRawTranscript((s) => s.raw[sessionId] === true);
  const model = useMemo(() => workModel(chatTasks(messages), procs, (t) => plainJobName(jobTitle(t, messages)), lastUserAt(messages)), [messages, procs]);
  const failed = useMemo(() => { const gone = new Set(dismissed); return failedJobs(messages).filter((t) => !gone.has(t.taskId)); }, [messages, dismissed]);
  // The notes under the last answer (the same rows the thread used to fold in), with a plain title when a held category ran.
  const notes = useMemo(() => tailNotes(buildTimeline(messages, working, resolveEndOfTurnLimits(endSeconds, endSteps), rawView), working), [messages, working, endSeconds, endSteps, rawView]);
  if (model.groups.length + model.other.length + model.finished.length + failed.length + notes.length === 0) return null;
  const row = (i: WorkItem, nested = false) => <WorkRow key={i.id} item={i} sessionId={sessionId} now={now} nested={nested} />;
  return (
    <ul data-bg-list className="mt-2 flex flex-col">
      {failed.map((t) => <FailedRow key={t.taskId} taskId={t.taskId} name={plainJobName(jobTitle(t, messages))} command={t.description} endedAt={t.endedAt} sessionId={sessionId} messages={messages} now={now} />)}
      {model.groups.map((g) => (
        <li key={g.worker.id} data-bg-group={g.worker.id} className="flex flex-col">
          <ul>{row(g.worker)}</ul>
          {g.jobs.length > 0 ? (
            <Fold id={`bg-jobs:${sessionId}:${g.worker.id}`} defaultOpen={false} className="pl-5" headerClassName={foldHead} label={BACKGROUND_CALM.jobsFold(g.jobs.length)}>
              <ul>{g.jobs.map((j) => row(j, true))}</ul>
            </Fold>
          ) : null}
        </li>
      ))}
      {model.other.length > 0 ? (
        <li data-bg-group="other">
          <Fold id={`bg-other:${sessionId}`} defaultOpen={model.groups.length === 0} headerClassName={foldHead} label={`${BACKGROUND_CALM.otherJobs} · ${model.other.length}`}>
            <ul>{model.other.map((j) => row(j, true))}</ul>
          </Fold>
        </li>
      ) : null}
      {model.finished.length > 0 ? (
        <li data-bg-finished={model.finished.length}>
          <Fold id={`bg-finished:${sessionId}`} defaultOpen={false} headerClassName={foldHead} label={BACKGROUND_CALM.finishedFold(model.finished.length)}>
            <ul>{model.finished.map((j) => row(j, true))}</ul>
          </Fold>
        </li>
      ) : null}
      {notes.length > 0 ? (
        <li data-bg-notes={notes.length}>
          <Fold id={`bg-notes-calm:${sessionId}`} defaultOpen={false} title={BACKGROUND_WORK.notesHelp} headerClassName={foldHead} label={BACKGROUND_CALM.notesFold(notes.length)}>
            {notes.map((n) => { const plain = plainNote(n.part); return <NoticeRow key={n.id} id={`calm:${n.id}`} part={plain ? { ...n.part, title: plain.title, detail: plain.detail } : n.part} group={n.group} repeat={n.repeat} sessionId={sessionId} />; })}
          </Fold>
        </li>
      ) : null}
    </ul>
  );
}
