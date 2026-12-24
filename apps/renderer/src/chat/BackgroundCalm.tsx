import { AGENT_ACTIVITY, BACKGROUND_CALM, BACKGROUND_WORK, resolveEndOfTurnLimits } from '#config';
import { Bot } from 'lucide-react';
import { useEffect, useMemo, useRef, type KeyboardEvent } from 'react';
import type { Message } from '../host/rpc';
import { formatDuration } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useActions, useIdx } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import { usePrefs } from '../theme/prefs';
import { Fold, Truncate } from '../ui';
import { turnOpen } from './turnOpen';
import { NoticeRow } from './AgentActivity';
import { foldIdentical, plainNote, workModel, type WorkItem } from './backgroundGroups';
import { lastUserAt, plainJobName, tailNotes, useBackgroundCount } from './backgroundCount';
import { FailedJob, Job, useBackgroundAsk, useDismissedJobs } from './BackgroundWork';
import { ChatAgentRows } from './ChatAgentRows';
import { useChatAgents } from './chatAgents';
import { failedJobs, jobTitle } from './jobs';
import { useRawTranscript } from './replayRepair';
import { buildTimeline, chatTasks } from './timeline';

/*
 * ticket 1552. Details > Background work: failed jobs first (they need you), then the running workers newest first with the jobs each started folded
 * under it, identical jobs folded with a count, everything that ended in one "N finished" row, the notes in one "N notes" row; all inside one region
 * of bounded height that scrolls on its own. Nothing here is a model call.
 */

const foldHead = 'type-meta text-muted-foreground';

/** One row: a chat task is the full job row (output tail, stuck note, View log, Stop); a program the chat started on its own is the compact row. */
function Row({ item, sessionId, messages, now }: { item: WorkItem; sessionId: string; messages: readonly Message[]; now: number }) {
  if (item.task && item.running) return <Job task={item.task} sessionId={sessionId} messages={messages} now={now} />;
  // A program the chat started: its row, under the plain name the rules gave it (the program stays in the hover).
  if (item.proc) return <ChatAgentRows list={[{ ...item.proc, name: item.name }]} now={now} />;
  // An ended task of the chat (a sub-agent): name, state and time on one line.
  return (
    <li data-bg-row={item.id} data-bg-kind={item.kind} className="flex min-w-0 items-center gap-2 py-1 type-meta text-muted-foreground">
      <Bot aria-hidden className="size-icon-sm shrink-0" />
      <Truncate text={item.name} data-bg-name className="min-w-0 flex-1" />
      <span data-bg-state className="shrink-0 tabular-nums">{BACKGROUND_WORK.finished} · {formatDuration(Math.max(0, (item.endedAt ?? now) - item.startedAt))}</span>
    </li>
  );
}

/** The list in Details. `null` when the chat has nothing running, ended or noted. */
export function BackgroundList({ sessionId }: { sessionId: string }) {
  const actions = useActions();
  const messages = useIdx((s) => s.messages[sessionId] ?? EMPTY_MESSAGES);
  const working = useIdx((s) => turnOpen(s, sessionId));
  const count = useBackgroundCount(sessionId);
  const procs = useChatAgents(sessionId);
  const now = useNow(count.running > 0 ? 1000 : 30_000);
  const dismissed = useDismissedJobs((s) => s.ids);
  const endSeconds = usePrefs((p) => p.endOfTurnSeconds);
  const endSteps = usePrefs((p) => p.endOfTurnSteps);
  const rawView = useRawTranscript((s) => s.raw[sessionId] === true);
  // A running helper whose call is in the thread is listed once, in its reply's agents block; here it is only counted.
  const inThread = useMemo(() => {
    const ids = new Set<string>();
    const tools: readonly string[] = AGENT_ACTIVITY.subagentTools;
    for (const m of messages) for (const p of m.parts) if (p.type === 'tool_use' && tools.includes(p.name)) ids.add(p.id);
    return ids;
  }, [messages]);
  const model = useMemo(() => workModel(chatTasks(messages).filter((t) => !(t.taskType === 'local_agent' && t.toolUseId !== undefined && inThread.has(t.toolUseId))), procs, (t) => plainJobName(jobTitle(t, messages)), lastUserAt(messages)), [messages, procs, inThread]);
  // Failed jobs: the ones that need the person first (amber), then the quiet ones, newest first.
  const failed = useMemo(() => { const gone = new Set(dismissed); return failedJobs(messages).filter((t) => !gone.has(t.taskId)).sort((a, b) => Number(b.needsYou === true) - Number(a.needsYou === true) || (b.endedAt ?? b.startedAt) - (a.endedAt ?? a.startedAt)); }, [messages, dismissed]);
  // The notes under the last answer (the same rows the thread used to fold in), with a plain title when a held category ran.
  const notes = useMemo(() => tailNotes(buildTimeline(messages, working, resolveEndOfTurnLimits(endSeconds, endSteps), rawView), working), [messages, working, endSeconds, endSteps, rawView]);
  const region = useRef<HTMLDivElement>(null);
  // The line in the thread asked for this list: bring it into view and put the keyboard on it (once per ask; nothing opens by itself).
  const ask = useBackgroundAsk((s) => s.nonce);
  const handled = useRef(ask);
  useEffect(() => {
    if (ask === handled.current) return;
    handled.current = ask;
    region.current?.scrollIntoView?.({ block: 'nearest' });
    region.current?.focus({ preventScroll: true });
  }, [ask]);
  if (model.groups.length + model.other.length + model.finished.length + failed.length + notes.length === 0) return null;
  // Esc leaves the list: the panel closes if the line opened it, and the keyboard goes back to the message box.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault(); e.stopPropagation();
    const own = useBackgroundAsk.getState();
    if (own.openedByLine) { own.clear(); actions.closePanel(); }
    actions.focusComposer();
  };
  const list = (items: readonly WorkItem[]) => foldIdentical(items).map((f) => f.items.length === 1
    ? <Row key={f.key} item={f.items[0]!} sessionId={sessionId} messages={messages} now={now} />
    : (
      <li key={f.key} data-bg-same={f.items.length}>
        <Fold id={`bg-same:${sessionId}:${f.name}`} defaultOpen={false} headerClassName={foldHead} label={BACKGROUND_CALM.identical(f.name, f.items.length, f.items.filter((i) => i.running).length)}>
          <ul>{f.items.map((i) => <Row key={i.id} item={i} sessionId={sessionId} messages={messages} now={now} />)}</ul>
        </Fold>
      </li>
    ));
  return (
    <div ref={region} role="region" tabIndex={0} aria-label={BACKGROUND_CALM.regionLabel} data-bg-region onKeyDown={onKeyDown} style={{ maxHeight: `${BACKGROUND_CALM.regionMaxVh}vh` }}
      className="mt-2 overflow-y-auto overscroll-contain rounded-md focus-visible:outline-2 focus-visible:outline-ring">
      <ul data-bg-list className="flex flex-col">
        {failed.map((t) => <FailedJob key={t.taskId} task={t} sessionId={sessionId} messages={messages} now={now} />)}
        {model.groups.map((g) => (
          <li key={g.worker.id} data-bg-group={g.worker.id} className="flex flex-col">
            <ul><Row item={g.worker} sessionId={sessionId} messages={messages} now={now} /></ul>
            {g.jobs.length > 0 ? (
              <Fold id={`bg-jobs:${sessionId}:${g.worker.id}`} defaultOpen={false} className="pl-5" headerClassName={foldHead} label={BACKGROUND_CALM.jobsFold(g.jobs.length)}>
                <ul>{list(g.jobs)}</ul>
              </Fold>
            ) : null}
          </li>
        ))}
        {model.other.length > 0 ? (
          <li data-bg-group="other">
            <Fold id={`bg-other:${sessionId}`} defaultOpen={model.groups.length === 0} headerClassName={foldHead} label={`${BACKGROUND_CALM.otherJobs} · ${model.other.length}`}>
              <ul>{list(model.other)}</ul>
            </Fold>
          </li>
        ) : null}
        {model.finished.length > 0 ? (
          <li data-bg-finished={model.finished.length}>
            <Fold id={`bg-finished:${sessionId}`} defaultOpen={false} headerClassName={foldHead} label={BACKGROUND_CALM.finishedFold(model.finished.length)}>
              <ul>{list(model.finished)}</ul>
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
    </div>
  );
}
