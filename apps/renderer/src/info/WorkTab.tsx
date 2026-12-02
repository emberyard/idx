import { AGENT_RUNS, BACKGROUND_WORK, CHAT_INFO } from '#config';
import { Bot } from 'lucide-react';
import { useMemo, useState } from 'react';
import { RosterLine, RosterRow } from '../agentruns/AgentsRoster';
import { showAgentRun } from '../agentruns/agentsMemory';
import { isActive, type RosterEntry } from '../agentruns/roster';
import { useChatRoster } from '../agentruns/useRoster';
import { type WorkItem, workModel } from '../chat/backgroundGroups';
import { lastUserAt, plainJobName } from '../chat/backgroundCount';
import { FailedJob, Job, useDismissedJobs } from '../chat/BackgroundWork';
import { ChatAgentRows } from '../chat/ChatAgentRows';
import { useChatAgents } from '../chat/chatAgents';
import { failedJobs, jobTitle } from '../chat/jobs';
import { chatTasks } from '../chat/timeline';
import type { Message } from '../host/rpc';
import { useWorkers } from '../orchestration/LeadStrip';
import { formatDuration } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useActions, useIdx } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import { Button, StopConfirm, Truncate, useStopConfirm } from '../ui';
import { Note, useCapped } from './shared';

/** Stop for one helper, asking first like every Stop (the question names the helper and how long it ran). */
function HelperStop({ name, ranMs, onStop }: { name: string; ranMs: number | null; onStop: () => void }) {
  const stop = useStopConfirm();
  return (
    <>
      <Button ref={stop.trigger} size="sm" variant="quiet" data-helper-stop aria-label={CHAT_INFO.work.stopLabel(name)} aria-expanded={stop.asking} onClick={stop.ask}>{CHAT_INFO.work.stop}</Button>
      {stop.asking ? (
        <span className="basis-full">
          <StopConfirm destructive initialFocus="cancel" question={BACKGROUND_WORK.confirmJob(name, formatDuration(ranMs ?? 0))} onCancel={stop.close} onConfirm={() => { stop.close(); onStop(); }} />
        </span>
      ) : null}
    </>
  );
}

/** One job, or one program the chat started, as the existing background rows draw them (output line, Stop, View log, Open log). */
function ItemRow({ item, sessionId, messages, now }: { item: WorkItem; sessionId: string; messages: readonly Message[]; now: number }) {
  if (item.task && item.running) return <Job task={item.task} sessionId={sessionId} messages={messages} now={now} />;
  if (item.proc) return <ChatAgentRows list={[{ ...item.proc, name: item.name }]} now={now} />;
  return (
    <li data-bg-row={item.id} data-bg-kind={item.kind} className="flex min-w-0 items-center gap-2 py-1 type-meta text-muted-foreground">
      <Bot aria-hidden className="size-icon-sm shrink-0" />
      <Truncate text={item.name} data-bg-name className="min-w-0 flex-1" />
      <span data-bg-state className="shrink-0 tabular-nums">{BACKGROUND_WORK.finished} {'·'} {formatDuration(Math.max(0, (item.endedAt ?? now) - item.startedAt))}</span>
    </li>
  );
}

/**
 * The jobs of one helper: a count that opens the list in place on one click. A flat sub-list, not a fold: the count is a plain button and the
 * list is a `ul` under the row.
 */
function JobsOf({ id, jobs, sessionId, messages, now }: { id: string; jobs: readonly WorkItem[]; sessionId: string; messages: readonly Message[]; now: number }) {
  const [open, setOpen] = useState(false);
  if (jobs.length === 0) return null;
  return (
    <div className="flex flex-col" data-helper-jobs={id}>
      <div><Button size="sm" variant="quiet" look="text" data-helper-jobs-toggle aria-expanded={open} onClick={() => setOpen((o) => !o)}>{CHAT_INFO.work.jobs(jobs.length, open)}</Button></div>
      {open ? <ul className="flex flex-col pl-3">{jobs.map((j) => <ItemRow key={j.id} item={j} sessionId={sessionId} messages={messages} now={now} />)}</ul> : null}
    </div>
  );
}

/**
 * Work: what runs for this chat, as flat rows. One header line (the roster's own counts, then the background jobs), the helpers (name, what it does
 * now, agent and model as reported, time, Stop, its jobs as a count), the chat's own background jobs, and ONE flat "Finished (N)" list.
 */
export function WorkTab({ sessionId, projectId }: { sessionId: string; projectId: string }) {
  const actions = useActions();
  const { entries, counts, now: rosterNow } = useChatRoster(sessionId);
  const w = useWorkers(sessionId);
  const messages = useIdx((s) => s.messages[sessionId] ?? EMPTY_MESSAGES);
  const procs = useChatAgents(sessionId);
  const dismissed = useDismissedJobs((s) => s.ids);
  const model = useMemo(() => workModel(chatTasks(messages), procs, (t) => plainJobName(jobTitle(t, messages)), lastUserAt(messages)), [messages, procs]);
  const failed = useMemo(() => { const gone = new Set(dismissed); return failedJobs(messages).filter((t) => !gone.has(t.taskId)).sort((a, b) => (b.endedAt ?? b.startedAt) - (a.endedAt ?? a.startedAt)); }, [messages, dismissed]);
  const running = entries.filter((e) => isActive(e.state));
  const done = entries.filter((e) => !isActive(e.state));
  const taskIdOf = (e: RosterEntry): string | undefined => e.run?.item.task?.taskId;
  const inRoster = new Set(entries.map(taskIdOf).filter((x): x is string => x !== undefined));
  // A helper the roster does not list (a program the chat started, or a task whose call is not in the loaded thread) keeps its own row.
  const extraGroups = model.groups.filter((g) => !inRoster.has(g.worker.id));
  const otherJobs = model.other;
  const finishedExtra = model.finished.filter((i) => !inRoster.has(i.id));
  const jobsOf = (e: RosterEntry): WorkItem[] => { const id = taskIdOf(e); return (id ? model.groups.find((g) => g.worker.id === id)?.jobs : undefined) ?? []; };
  const now = useNow(running.length + model.groups.length + model.other.length > 0 || failed.length > 0 ? 1000 : 30_000);
  const finishedCount = done.length + finishedExtra.length;
  // The roster's own line counts the helpers; everything else that runs behind the chat is a background job.
  const bgJobs = extraGroups.length + extraGroups.reduce((n, g) => n + g.jobs.length, 0) + otherJobs.length + model.groups.filter((g) => inRoster.has(g.worker.id)).reduce((n, g) => n + g.jobs.length, 0);
  const finishedAll = useMemo(() => [...done.map((e) => ({ kind: 'entry' as const, e })), ...finishedExtra.map((i) => ({ kind: 'item' as const, i }))], [done, finishedExtra]);
  const capped = useCapped(finishedAll);
  const empty = entries.length === 0 && failed.length === 0 && model.groups.length + model.other.length + model.finished.length === 0;
  if (empty) return <Note data-work-empty="">{CHAT_INFO.work.none}</Note>;
  const open = (id: string) => showAgentRun(actions, sessionId, id);
  const stoppable = (e: RosterEntry): boolean => !!e.run && e.run.item.task?.status === 'running';
  return (
    <div data-bg-region className="flex flex-col">
      <p data-info-background data-running={bgJobs} data-helpers={counts.running} data-finished={finishedCount} className="flex flex-wrap items-center gap-x-1.5 pb-2 type-meta text-muted-foreground">
        {entries.length > 0 ? <RosterLine counts={counts} /> : null}
        {entries.length > 0 && bgJobs > 0 ? <span aria-hidden>{'·'}</span> : null}
        {bgJobs > 0 ? <span data-info-bgjobs>{CHAT_INFO.work.backgroundJobs(bgJobs)}</span> : null}
      </p>
      {failed.length > 0 ? <ul data-bg-list className="flex flex-col">{failed.map((t) => <FailedJob key={t.taskId} task={t} sessionId={sessionId} messages={messages} now={now} />)}</ul> : null}
      <div role="list" aria-label={AGENT_RUNS.pane.listLabel} data-work-helpers className="flex flex-col">
        {running.map((e) => (
          <RosterRow key={e.key} e={e} chat={sessionId} projectId={projectId} w={w} at={rosterNow} onOpen={open} compact
            end={stoppable(e) ? <HelperStop name={e.title} ranMs={e.ranMs} onStop={() => { void actions.stopTask(sessionId, e.run!.item.task!.taskId); }} /> : undefined}
            below={e.run ? <JobsOf id={e.key} jobs={jobsOf(e)} sessionId={sessionId} messages={messages} now={now} /> : undefined} />
        ))}
      </div>
      {extraGroups.length > 0 ? (
        <ul data-work-extra className="flex flex-col">
          {extraGroups.map((g) => (
            <li key={g.worker.id} data-bg-group={g.worker.id} className="flex flex-col">
              <ul><ItemRow item={g.worker} sessionId={sessionId} messages={messages} now={now} /></ul>
              {g.jobs.length > 0 ? <div className="pl-5"><JobsOf id={g.worker.id} jobs={g.jobs} sessionId={sessionId} messages={messages} now={now} /></div> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {otherJobs.length > 0 ? <ul data-bg-group="other" className="flex flex-col">{otherJobs.map((j) => <ItemRow key={j.id} item={j} sessionId={sessionId} messages={messages} now={now} />)}</ul> : null}
      {finishedAll.length > 0 ? (
        <section aria-label={CHAT_INFO.work.finished(finishedCount)} data-bg-finished={finishedCount} className="flex flex-col pt-2">
          <div role="heading" aria-level={3} className="px-3 pb-1 type-caption text-muted-foreground">{CHAT_INFO.work.finished(finishedCount)}</div>
          <div role="list" className="flex flex-col">
            {capped.shown.map((f) => f.kind === 'entry'
              ? <RosterRow key={f.e.key} e={f.e} chat={sessionId} projectId={projectId} w={w} at={rosterNow} onOpen={open} compact />
              : <ul key={f.i.id} className="flex flex-col"><ItemRow item={f.i} sessionId={sessionId} messages={messages} now={now} /></ul>)}
          </div>
          {capped.hidden > 0 ? <div><Button size="sm" variant="quiet" data-work-show-all aria-expanded={capped.all} onClick={capped.toggle}>{capped.all ? CHAT_INFO.tabs.showLess : CHAT_INFO.tabs.showAll(finishedAll.length)}</Button></div> : null}
        </section>
      ) : null}
    </div>
  );
}
