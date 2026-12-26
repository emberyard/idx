import { BACKGROUND_WORK, CHAT_INFO, PROJECTS_PAGE, RENDERER, WORDS } from '#config';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { ChevronRight, FileCode, FileText, Image as ImageIcon } from 'lucide-react';
import { type ReactNode, useMemo } from 'react';
import { RunDot } from '../agentruns/RunDot';
import { type RosterEntry } from '../agentruns/roster';
import { type RunState } from '../agentruns/runs';
import { useChatRoster } from '../agentruns/useRoster';
import { detailsMemory } from '../details/detailsMemory';
import { useChatFacts } from '../details/useChatItems';
import { liveStepOf } from '../inbox/liveStep';
import { activeGoal, GoalLine } from '../chat/GoalLine';
import { lastSummaryId, MeasuredChip } from '../chat/MeasuredChip';
import { RecapFacts } from '../chat/RecapCard';
import { latestUsage, useMetered } from '../chat/usage';
import { compactTime, formatDuration, formatUsd } from '../lib/format';
import { EMPTY_MESSAGES } from '../store/store';
import { useNow } from '../lib/useNow';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { Button, Row, StopConfirm, Tooltip, Truncate, useStopConfirm } from '../ui';
import { plainJobName, useBackgroundCount } from '../chat/backgroundCount';
import { ChatAgentRows } from '../chat/ChatAgentRows';
import { jobTitle } from '../chat/jobs';
import { CommandWell, stopWords } from '../chat/LiveStatusLine';
import { useMessageFacts } from '../chat/useMessageFacts';
import type { TaskPart } from '../chat/timeline';
import { chatOutputs, type OutputKind, type OutputRow } from './outputs';
import { shownPath } from './paths';
import { Section } from './shared';
import { type InfoTab, useMadeAll } from './infoTab';

const ICON: Record<OutputKind, typeof FileText> = { report: FileText, picture: ImageIcon, changed: FileCode };
const dotOf = (e: RosterEntry): RunState => (e.state === 'needs' ? 'needs' : e.state === 'failed' || e.state === 'stopped' ? 'stopped' : e.state === 'done' ? 'done' : 'working');


/** One fact of the chat: its name in a column, then the value. */
const Fact = ({ k, children, ...rest }: { k: string; children: ReactNode } & Record<`data-${string}`, string | undefined>) => (
  <div {...rest} className="flex min-h-7 min-w-0 items-center gap-2 type-ui">
    <span className="w-24 shrink-0 text-subtle-foreground">{k}</span>
    <div className="min-w-0 flex-1 text-foreground">{children}</div>
  </div>
);

/** The chat's time on the app's clock, its goal, and its cost for an account billed per token (never a figure on a plan). */
function ThisChat({ sessionId, timed, cost }: { sessionId: string; timed: boolean; cost: number | null }) {
  const T = CHAT_INFO.overview;
  return (
    <section data-overview-part="time" aria-label={T.thisChat} className="flex flex-col">
      <Section title={T.thisChat} />
      <div>
        {timed ? <Fact k={T.wholeChat}><MeasuredChip sessionId={sessionId} withSteps className="h-auto px-0" /></Fact> : null}
        {cost !== null ? <Fact k={T.cost}><span data-overview-cost className="tabular-nums">{formatUsd(cost)}</span></Fact> : null}
        <GoalLine sessionId={sessionId} />
      </div>
    </section>
  );
}

/** One background task: its exact command, its name and time, and its own Stop (which asks first). The thread folds it to one line meanwhile. */
function TaskBlock({ task, sessionId, name, now }: { task: TaskPart; sessionId: string; name: string; now: number }) {
  const actions = useActions();
  const stop = useStopConfirm();
  const elapsed = formatDuration(Math.max(0, now - task.startedAt));
  const command = task.taskType === 'local_bash' || task.detached ? task.description : '';
  // A detached job without a pid cannot be stopped from here (there is no process to signal).
  const stoppable = !task.detached || task.pid !== undefined;
  return (
    <li data-overview-task={task.taskId} className="flex min-w-0 flex-col pt-px">
      {command ? <CommandWell command={command} /> : null}
      <div className="flex min-h-7 min-w-0 items-center gap-2">
        <Truncate className="min-w-0 flex-1 type-meta text-subtle-foreground" text={`${name} · ${elapsed}`} />
        {stoppable ? <Tooltip label={WORDS.work.stopTaskHelp}><Button ref={stop.trigger} size="sm" variant="secondary" data-overview-stop aria-expanded={stop.asking} onClick={stop.ask}>{stopWords(name)}</Button></Tooltip> : null}
      </div>
      {stop.asking ? <StopConfirm destructive initialFocus="cancel" question={BACKGROUND_WORK.confirmJob(name, elapsed)} onConfirm={() => { stop.close(); void actions.stopTask(sessionId, task.taskId); }} onCancel={stop.close} /> : null}
    </li>
  );
}

/** What the chat left running that is not a helper: its background tasks, and the programs it started on its own. */
function Tasks({ sessionId }: { sessionId: string }) {
  const bg = useBackgroundCount(sessionId);
  const messages = useMessageFacts(sessionId);
  const tasks = bg.jobs.filter((t) => t.taskType !== 'local_agent');
  const count = tasks.length + bg.ownRunning.length;
  const now = useNow(count > 0 ? RENDERER.clockTickMs : 0);
  if (count === 0) return null;
  return (
    <section data-overview-part="tasks" aria-label={CHAT_INFO.overview.tasks(count)} className="flex flex-col">
      <Section title={CHAT_INFO.overview.tasks(count)} />
      <ul className="flex flex-col">{tasks.map((t) => <TaskBlock key={t.taskId} task={t} sessionId={sessionId} name={plainJobName(jobTitle(t, messages))} now={now} />)}</ul>
      {bg.ownRunning.length > 0 ? <ul className="flex flex-col"><ChatAgentRows list={bg.ownRunning} now={now} /></ul> : null}
    </section>
  );
}

/**
 * The one line for what there is no figure for: a cost nobody reported (never said of a cost the agent did report), and the way to set a goal.
 * The press only writes the command into the message box; nothing is sent.
 */
function Missing({ sessionId, noCost }: { sessionId: string; noCost: boolean }) {
  const actions = useActions();
  const messages = useMessageFacts(sessionId);
  const canGoal = useIdx((s) => s.sessions[sessionId]?.kind === 'claude') && activeGoal(messages) === null;
  const T = CHAT_INFO.overview;
  const words = [noCost ? T.costNotReported : '', canGoal ? T.setGoal : ''].filter(Boolean).join(' · ');
  if (!words) return null;
  if (!canGoal) return <p data-overview-missing className="type-meta flex min-h-7 items-center text-muted-foreground">{words}</p>;
  return (
    <div>
      <Button size="sm" variant="quiet" data-overview-missing className="-ml-3 text-muted-foreground" onClick={() => actions.mentionInComposer(T.goalCommand, { command: true })}><ChevronRight aria-hidden />{words}</Button>
    </div>
  );
}

/** A working chat with nothing made or started yet says the step it is on (the same words as its Home row), never that nothing is running. */
function RunningNow({ sessionId }: { sessionId: string }) {
  const store = useIdxStore();
  const now = useNow(RENDERER.clockTickMs);
  return <p data-testid="info-overview-now" className="py-1 type-meta text-muted-foreground">{liveStepOf(store.getState(), sessionId, now) ?? PROJECTS_PAGE.recentWorking}</p>;
}

/**
 * What the chat and its helpers made, newest first. ticket 1899: "Show all" lists every file in place (it had a tab of its own), and the full list
 * also says when each was written and which ones the chat itself wrote.
 */
function Made({ sessionId, rows, root, onOpen }: { sessionId: string; rows: readonly OutputRow[]; root: string; onOpen(path: string): void }) {
  const T = CHAT_INFO.overview;
  const O = CHAT_INFO.outputsTab;
  const now = useNow(RENDERER.clockTickMs);
  const all = useMadeAll((s) => s.chat === sessionId);
  const more = rows.length > T.rowsMax;
  const full = all && more;
  return (
    <section data-overview-part="made" aria-label={T.made} className="flex flex-col">
      <Section title={T.made} />
      <ul data-info-outputs className="flex flex-col">
        {(full ? rows : rows.slice(0, T.rowsMax)).map((r) => {
          const shown = shownPath(r.path, root);
          const Icon = ICON[r.kind];
          const who = r.by ?? (full ? O.thisChat : null);
          // A file inside the project reads from the project folder; one outside it is its name, with the folder on hover.
          const path = root && r.path.startsWith(`${root}/`) ? r.path.slice(root.length + 1) : shown.name;
          return (
            <li key={r.path}>
              <Row title={path} titleFull={`${path}${shown.hover ? ` \u00b7 ${shown.hover}` : ''}`} leading={<Icon aria-hidden className="size-icon-sm text-subtle-foreground" />}
                meta={<span className="type-meta tabular-nums text-subtle-foreground">{[O.kinds[r.kind], who, full && r.at !== null ? compactTime(r.at, now).replace(/^Today /, '') : null].filter(Boolean).join(' \u00b7 ')}</span>}
                onClick={() => onOpen(r.path)} className="-mx-2" controlProps={{ className: 'font-mono [&_[data-row-title]]:text-meta', 'aria-label': CHAT_INFO.outputs.open(shown.name), 'data-overview-output': shown.name }} />
            </li>
          );
        })}
      </ul>
      {more ? <div><Button size="sm" variant="quiet" data-overview-more="outputs" aria-expanded={full} onClick={() => useMadeAll.getState().set(full ? null : sessionId)}>{full ? CHAT_INFO.tabs.showLess : T.showAllOutputs(rows.length)}</Button></div> : null}
    </section>
  );
}

/**
 * ticket 1725, ticket 2034: the chat at a glance, first tab of Details: its time, its background tasks, what it made, and the chats it started.
 * Helpers are the Helpers tab's. Reads only what the window already holds; no host call, no model. A zero is never printed; it never takes focus.
 */
export function OverviewTab({ sessionId, projectId }: { sessionId: string; projectId: string; goTo(tab: InfoTab): void }) {
  const actions = useActions();
  const T = CHAT_INFO.overview;
  const items = useChatFacts(sessionId);
  const root = useIdx((s) => s.projects[projectId]?.path ?? '');
  const working = useIdx((s) => s.sessions[sessionId]?.status === 'working');
  const { entries, board } = useChatRoster(sessionId);
  const outputs = useMemo(() => chatOutputs(items, root, board && !board.child ? board.rows : []), [items, root, board]);
  const chats = entries.filter((e) => e.worker);
  const bg = useBackgroundCount(sessionId);
  const hasTasks = bg.ownRunning.length > 0 || bg.jobs.some((t) => t.taskType !== 'local_agent');
  const metered = useMetered(sessionId);
  const timed = useIdx((s) => s.sessions[sessionId]?.status === 'working' || lastSummaryId(s.messages[sessionId]) !== '');
  const reported = useIdx((s) => latestUsage(s.messages[sessionId] ?? EMPTY_MESSAGES)?.totalCostUsd ?? null);
  const cost = metered ? reported : null;
  const facts = useIdx((s) => { const m = s.messages[sessionId] ?? EMPTY_MESSAGES; return activeGoal(m) !== null || lastSummaryId(m) !== ''; });
  const openFile = (path: string) => { detailsMemory.open(sessionId, { kind: 'file', id: path }); actions.openPanel('details'); };
  if (outputs.length === 0 && chats.length === 0 && !hasTasks && !facts && cost === null) {
    if (working) return <RunningNow sessionId={sessionId} />;
    return <p data-testid="info-overview-empty" className="py-1 type-meta text-subtle-foreground">{T.nothing}</p>;
  }
  return (
    <div data-info-overview aria-label={T.label} className="flex flex-col">
      {timed || cost !== null || facts ? <ThisChat sessionId={sessionId} timed={timed} cost={cost} /> : null}
      <RecapFacts sessionId={sessionId} />
      <Tasks sessionId={sessionId} />
      {outputs.length > 0 ? <Made sessionId={sessionId} rows={outputs} root={root} onOpen={openFile} /> : null}
      {chats.length > 0 ? (
        <section data-overview-part="chats" aria-label={T.chats} className="flex flex-col">
          <Section title={T.chats} />
          <ul className="flex flex-col">
            {chats.slice(0, T.rowsMax).map((e) => (
              <li key={e.key}>
                <Row size="lg" title={e.title} leading={<RunDot state={dotOf(e)} label={e.word} />}
                  note={<span className="type-caption text-subtle-foreground">{e.word}</span>}
                  {...(e.worker?.sessionId ? { onClick: () => { void actions.openChat(projectId, e.worker!.sessionId!); } } : {})}
                  controlProps={{ 'aria-label': T.openRow(e.title), 'data-overview-chat': e.key }} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <Missing sessionId={sessionId} noCost={reported === null} />
    </div>
  );
}
