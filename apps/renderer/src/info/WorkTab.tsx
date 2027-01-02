import { AGENT_RUNS, BACKGROUND_WORK, CHAT_INFO, WORDS, WORKFLOW_ROWS } from '#config';
import { useMessageFacts } from '../chat/useMessageFacts';
import { LEAD } from '@idx/protocol/config-lead';
import { Bot, Ellipsis } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { Facts, Keys, RosterLine, RosterRow } from '../agentruns/AgentsRoster';
import { useAgentsMemory, useAgentsView, useWorkOpen } from '../agentruns/agentsMemory';
import { isActive, type RosterEntry, rosterLine as rosterLineText } from '../agentruns/roster';
import { useChatRoster } from '../agentruns/useRoster';
import { useHelperUsage } from '../agentruns/useHelperUsage';
import { type WorkItem, workModel } from '../chat/backgroundGroups';
import { lastUserAt, plainJobName } from '../chat/backgroundCount';
import { FailedJob, Job, useDismissedJobs } from '../chat/BackgroundWork';
import { ChatAgentRows } from '../chat/ChatAgentRows';
import { useWorkflowRuns, WorkflowRow } from '../chat/WorkflowRows';
import { useChatAgents } from '../chat/chatAgents';
import { failedJobs, jobTitle } from '../chat/jobs';
import { chatTasks } from '../chat/timeline';
import type { Message } from '../host/rpc';
import { useLeadSwitch, useWorkers } from '../orchestration/LeadStrip';
import { copyText } from '../lib/clipboard';
import { formatDuration } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useActions, useIdx } from '../store/context';
import { Button, DropdownMenu, IconButton, type MenuEntry, Reveal, StopConfirm, Tooltip, Truncate, useStopConfirm } from '../ui';
import { RowDetail } from './RowDetail';
import { Note, Section, useCapped } from './shared';

/** Stop for one helper, asking first like every Stop (the question names the helper and how long it ran). */
function HelperStop({ name, ranMs, onStop }: { name: string; ranMs: number | null; onStop: () => void }) {
  const stop = useStopConfirm();
  return (
    <>
      <Reveal shown={stop.asking} className="shrink-0">
        <Button ref={stop.trigger} size="sm" variant="quiet" data-helper-stop className="-my-1" aria-label={CHAT_INFO.work.stopLabel(name)} aria-expanded={stop.asking} onClick={stop.ask}>{CHAT_INFO.work.stop}</Button>
      </Reveal>
      {stop.asking ? (
        <span className="order-last basis-full">
          <StopConfirm destructive initialFocus="cancel" question={BACKGROUND_WORK.confirmJob(name, formatDuration(ranMs ?? 0))} onCancel={stop.close} onConfirm={() => { stop.close(); onStop(); }} />
        </span>
      ) : null}
    </>
  );
}

/** One job, or one program the chat started, as the existing background rows draw them (output line, Stop, View log, Open log). */
function ItemRow({ item, sessionId, messages, now }: { item: WorkItem; sessionId: string; messages: readonly Message[]; now: number }) {
  const workflows = useWorkflowRuns(messages);
  if (item.task && item.running && workflows.some((t) => t.taskId === item.id)) return <WorkflowRow task={item.task} sessionId={sessionId} now={now} />;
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
 * The jobs of one helper, as a ladder step: a count under the row; one click shows them in place (the row's own detail, so only one thing is
 * ever open under a row). A plain button and a `ul`, not a fold.
 */
function JobsOf({ id, jobs, open, onToggle }: { id: string; jobs: readonly WorkItem[]; open: boolean; onToggle: () => void }) {
  if (jobs.length === 0) return null;
  return (
    <div className="flex flex-col" data-helper-jobs={id}>
      <div><Button size="sm" variant="quiet" look="text" data-helper-jobs-toggle aria-expanded={open} onClick={onToggle}>{CHAT_INFO.work.jobs(jobs.length, open)}</Button></div>
    </div>
  );
}

/** The tab's own ... menu: the workers switch, Follow, Copy this list. Stop helpers is the button beside it. */
function WorkMenu({ sessionId, list }: { sessionId: string; list: () => string }) {
  const lead = useLeadSwitch(sessionId);
  const follow = useAgentsView(sessionId).follow;
  const [open, setOpen] = useState(false);
  const entries = (): MenuEntry[] => [
    ...(lead.visible ? [{ kind: 'item', id: 'lead-switch', label: LEAD.switchLabel, checked: lead.on, tooltip: LEAD.switchHelp, onSelect: () => lead.set(!lead.on) } satisfies MenuEntry] : []),
    { kind: 'item', id: 'follow', label: CHAT_INFO.work.follow, checked: follow, tooltip: AGENT_RUNS.pane.followHint, onSelect: () => useAgentsMemory.getState().setFollow(sessionId, !follow) },
    { kind: 'item', id: 'copy-list', label: CHAT_INFO.work.copyList, onSelect: () => void copyText(list(), 'The work list') },
  ];
  return (
    <DropdownMenu label={CHAT_INFO.work.menu} align="end" entries={open ? entries() : []} open={open} onOpenChange={setOpen}
      trigger={(p) => <IconButton {...p} label={CHAT_INFO.work.menu} size="sm" variant="quiet" data-work-menu><Ellipsis /></IconButton>} />
  );
}

/**
 * ticket 2006, ticket 2034: nothing for the Helpers tab to show: no helper, no failed task, no task of a helper and nothing finished; null while the
 * Mac has not said which helper chats it has. Before the first helper the switch for them is in Overview's menu (`ChatMenu`).
 */
export function useWorkEmpty(sessionId: string): boolean | null {
  const { entries } = useChatRoster(sessionId);
  const messages = useMessageFacts(sessionId);
  const procs = useChatAgents(sessionId);
  const w = useWorkers(sessionId);
  const workflows = useWorkflowRuns(messages);
  const nothing = useMemo(() => {
    const m = workModel(chatTasks(messages), procs, (t) => plainJobName(jobTitle(t, messages)), lastUserAt(messages));
    return entries.length === 0 && workflows.length === 0 && failedJobs(messages).length === 0 && m.groups.length + m.other.length + m.finished.length === 0;
  }, [entries, messages, procs, workflows]);
  return nothing && w.on && !w.board && !w.error ? null : nothing;
}

/**
 * Work: THE list of who works for this chat (ticket 1600; the Agents panel is the same list and is no longer a second copy). One header line
 * ("3 helpers, 2 working", Stop helpers, the ... menu), then one list: the helpers (name, the step it is on, time; Stop on hover), the running ones
 * first, under a helper its jobs as a count, and for a coordinator chat its Workers as rows that open the Worker chat. A click on a row opens its detail
 * IN PLACE under it (one at a time; Enter opens, Esc closes). The ... menu holds Let this chat start workers, Follow and Copy this list.
 * Background tasks of no helper are listed under the helpers (ticket 2067: this is where the thread's one line opens).
 */
export function WorkTab({ sessionId, projectId }: { sessionId: string; projectId: string }) {
  const actions = useActions();
  const { entries: roster, counts, now: rosterNow } = useChatRoster(sessionId);
  const entries = useHelperUsage(sessionId, roster);
  const w = useWorkers(sessionId);
  const lead = useLeadSwitch(sessionId);
  const openKey = useWorkOpen((s) => s.byChat[sessionId] ?? null);
  const toggleOpen = (key: string) => useWorkOpen.getState().set(sessionId, openKey === key ? null : key);
  const follow = useAgentsView(sessionId).follow;
  const stopAll = useStopConfirm();
  const messages = useMessageFacts(sessionId);
  const procs = useChatAgents(sessionId);
  const dismissed = useDismissedJobs((s) => s.ids);
  const model = useMemo(() => workModel(chatTasks(messages), procs, (t) => plainJobName(jobTitle(t, messages)), lastUserAt(messages)), [messages, procs]);
  const workflows = useWorkflowRuns(messages);
  // ticket 2067: one row per run. A failed workflow that does not ask for the person is a finished run, with its own figures; one that does is the
  // failed row (its three choices), the figures under it.
  const failed = useMemo(() => { const gone = new Set(dismissed); const quietRuns = new Set(workflows.filter((t) => t.needsYou !== true).map((t) => t.taskId)); return failedJobs(messages).filter((t) => !gone.has(t.taskId) && !quietRuns.has(t.taskId)).sort((a, b) => Number(b.needsYou === true) - Number(a.needsYou === true) || (b.endedAt ?? b.startedAt) - (a.endedAt ?? a.startedAt)); }, [messages, dismissed, workflows]);
  const running = entries.filter((e) => isActive(e.state));
  const done = entries.filter((e) => !isActive(e.state)).sort((a, b) => Number(b.state === 'failed') - Number(a.state === 'failed'));
  const taskIdOf = (e: RosterEntry): string | undefined => e.run?.item.task?.taskId;
  const inRoster = new Set(entries.map(taskIdOf).filter((x): x is string => x !== undefined));
  // A helper the roster does not list (a program the chat started, or a task whose call is not in the loaded thread) keeps its own row.
  const extraGroups = model.groups.filter((g) => !inRoster.has(g.worker.id));
  const finishedExtra = model.finished.filter((i) => !inRoster.has(i.id));
  const jobsOf = (e: RosterEntry): WorkItem[] => { const id = taskIdOf(e); return (id ? model.groups.find((g) => g.worker.id === id)?.jobs : undefined) ?? []; };
  const now = useNow(running.length + model.groups.length + model.other.length > 0 || failed.length > 0 ? 1000 : 30_000);
  const listedRuns = new Set([...failed.map((t) => t.taskId), ...inRoster, ...model.finished.map((i) => i.id)]);
  const finishedRuns = workflows.filter((t) => t.status !== 'running' && !listedRuns.has(t.taskId));
  const finishedCount = done.length + finishedExtra.length + finishedRuns.length;
  const finishedAll = useMemo(() => [...finishedRuns.map((t) => ({ kind: 'run' as const, t })), ...done.map((e) => ({ kind: 'entry' as const, e })), ...finishedExtra.map((i) => ({ kind: 'item' as const, i }))], [finishedRuns, done, finishedExtra]);
  const capped = useCapped(finishedAll);
  // Follow: the helper that works now opens in place, once per helper.
  const working = useMemo(() => entries.filter((e) => e.run && (e.state === 'working' || e.state === 'needs')).at(-1)?.key ?? null, [entries]);
  useEffect(() => { if (follow && working) useWorkOpen.getState().set(sessionId, working); }, [follow, working, sessionId]);
  const stoppableRows = running.filter((e) => (e.run ? e.run.item.task?.status === 'running' : !!e.worker));
  const empty = entries.length === 0 && failed.length === 0 && model.groups.length + model.other.length + model.finished.length + finishedRuns.length === 0;
  // ticket 2067: with no helper at all, the header names the background tasks instead of counting helpers.
  const noHelpers = entries.length === 0 && extraGroups.length === 0 && finishedExtra.length === 0;
  const tasksOnly = model.other.length > 0 && noHelpers && finishedRuns.length === 0;
  const runsOnly = finishedRuns.length > 0 && noHelpers && model.other.length === 0;
  // Nothing running and nothing finished: the note, and still the tab's menu (the workers switch is reachable on a chat that has none yet).
  if (empty) {
    return (
      <div data-bg-region className="flex flex-col">
        <div className="flex items-start gap-2"><div className="min-w-0 flex-1"><Note data-work-empty="">{CHAT_INFO.work.none}</Note></div><WorkMenu sessionId={sessionId} list={() => CHAT_INFO.work.none} /></div>
        {lead.visible && lead.cannot ? <p data-testid="lead-cannot" className="pb-2 type-meta text-muted-foreground">{lead.cannot}</p> : null}
      </div>
    );
  }
  const stoppable = (e: RosterEntry): boolean => !!e.run && e.run.item.task?.status === 'running';
  const doStopAll = () => {
    stopAll.close();
    for (const e of stoppableRows) if (e.run?.item.task) void actions.stopTask(sessionId, e.run.item.task.taskId);
    if (stoppableRows.some((e) => e.worker)) w.stopAll();
  };
  const listText = (): string => [rosterLineText(counts), ...entries.map((e) => `${e.title} · ${e.word}${e.ranMs !== null ? ` · ${formatDuration(e.ranMs)}` : ''}`)].join('\n');
  const detailOf = (e: RosterEntry, jobs: readonly WorkItem[]) => <RowDetail e={e} jobs={jobs.map((j) => <ItemRow key={j.id} item={j} sessionId={sessionId} messages={messages} now={now} />)} sessionId={sessionId} projectId={projectId} at={rosterNow} />;
  return (
    <div data-bg-region className="flex flex-col">
      <Section data-info-background="" data-running={String(counts.jobs)} data-helpers={String(counts.helpers)} data-finished={String(finishedCount)}
        title={tasksOnly ? CHAT_INFO.overview.tasks(model.other.length) : runsOnly ? WORKFLOW_ROWS.copy.section : entries.length > 0 && counts.needs === 0
          ? <span data-roster-line>{WORDS.work.helpers(entries.length, running.length)}</span>
          : <RosterLine counts={{ ...counts, jobs: 0 }} />}
        action={<span className="flex shrink-0 items-center gap-1 font-normal">
          {stoppableRows.length > 0 ? <Tooltip label={WORDS.work.stopHelpersHelp}><Button size="sm" variant="secondary" data-stop-helpers aria-expanded={stopAll.asking} onClick={stopAll.ask}>{WORDS.work.stopHelpers}</Button></Tooltip> : null}
          <WorkMenu sessionId={sessionId} list={listText} />
        </span>} />
      {stopAll.asking ? <StopConfirm className="pb-1.5" question={AGENT_RUNS.panel.stopAllAsk(stoppableRows.length)} onConfirm={doStopAll} onCancel={stopAll.close} /> : null}
      {w.error ? <p className="py-1 type-meta text-danger-text">{w.error}</p> : null}
      {lead.visible && lead.cannot ? <p data-testid="lead-cannot" className="pb-2 type-meta text-muted-foreground">{lead.cannot}</p> : null}
      {failed.length > 0 ? <ul data-bg-list className="flex flex-col">{failed.map((t) => <FailedJob key={t.taskId} task={t} sessionId={sessionId} messages={messages} now={now}
        below={workflows.some((r) => r.taskId === t.taskId) ? <ul><WorkflowRow task={t} sessionId={sessionId} now={now} bare /></ul> : undefined} />)}</ul> : null}
      <div role="list" aria-label={AGENT_RUNS.pane.listLabel} data-work-helpers className="flex flex-col">
        {running.map((e) => {
          const jobs = jobsOf(e);
          return (
            <RosterRow key={e.key} e={e} chat={sessionId} projectId={projectId} w={w} at={rosterNow} onOpen={toggleOpen} expanded={openKey === e.key}
              detail={detailOf(e, jobs)}
              end={stoppable(e) ? <HelperStop name={e.title} ranMs={e.ranMs} onStop={() => { void actions.stopTask(sessionId, e.run!.item.task!.taskId); }} /> : undefined}
              below={e.run && jobs.length > 0 ? <JobsOf id={e.key} jobs={jobs} open={openKey === e.key} onToggle={() => toggleOpen(e.key)} /> : undefined} />
          );
        })}
      </div>
      {extraGroups.length > 0 ? (
        <ul data-work-extra className="flex flex-col">
          {extraGroups.map((g) => (
            <li key={g.worker.id} data-bg-group={g.worker.id} className="flex flex-col">
              <ul><ItemRow item={g.worker} sessionId={sessionId} messages={messages} now={now} /></ul>
              {g.jobs.length > 0 ? (
                <div className="pl-5">
                  <JobsOf id={g.worker.id} jobs={g.jobs} open={openKey === g.worker.id} onToggle={() => toggleOpen(g.worker.id)} />
                  {openKey === g.worker.id ? <ul data-helper-jobs-list className="flex flex-col pl-3">{g.jobs.map((j) => <ItemRow key={j.id} item={j} sessionId={sessionId} messages={messages} now={now} />)}</ul> : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {/* ticket 2067: the thread no longer lists them, so the one list holds the background tasks that are no helper's too. */}
      {model.other.length > 0 ? (
        <section data-work-tasks={model.other.length} aria-label={CHAT_INFO.overview.tasks(model.other.length)} className="flex flex-col">
          {tasksOnly ? null : <Section title={CHAT_INFO.overview.tasks(model.other.length)} />}
          <ul className="flex flex-col">{model.other.map((j) => <ItemRow key={j.id} item={j} sessionId={sessionId} messages={messages} now={now} />)}</ul>
        </section>
      ) : null}
      {finishedAll.length > 0 ? (
        <section aria-label={CHAT_INFO.work.finished(finishedCount)} data-bg-finished={finishedCount} className="flex flex-col">
          <div role="list" className="flex flex-col">
            {capped.shown.map((f) => f.kind === 'run'
              ? <ul key={f.t.taskId} className="flex flex-col"><WorkflowRow task={f.t} sessionId={sessionId} now={now} /></ul>
              : f.kind === 'entry'
              ? <RosterRow key={f.e.key} e={f.e} chat={sessionId} projectId={projectId} w={w} at={rosterNow} onOpen={toggleOpen} expanded={openKey === f.e.key} detail={detailOf(f.e, [])} />
              : <ul key={f.i.id} className="flex flex-col"><ItemRow item={f.i} sessionId={sessionId} messages={messages} now={now} /></ul>)}
          </div>
          {capped.hidden > 0 ? <div><Button size="sm" variant="quiet" data-work-show-all aria-expanded={capped.all} onClick={capped.toggle}>{capped.all ? CHAT_INFO.tabs.showLess : CHAT_INFO.tabs.showAll(finishedAll.length)}</Button></div> : null}
        </section>
      ) : null}
    </div>
  );
}

