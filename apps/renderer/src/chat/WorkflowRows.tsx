import { BACKGROUND_WORK, WORKFLOW_ROWS } from '#config';
import { ChevronDown, ChevronRight, FolderOpen } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Message } from '../host/rpc';
import { preload } from '../host/preload';
import { formatDuration, formatTokens } from '../lib/format';
import { useActions } from '../store/context';
import { useLab } from '../store/labs';
import { Button, StopConfirm, Truncate, useStopConfirm } from '../ui';
import { chatTasks, type TaskPart } from './timeline';

const C = WORKFLOW_ROWS.copy;
const NONE: TaskPart[] = [];

/** ticket 237: the chat's Workflow runs, newest first, each at its latest state (one row per task id). Pure. */
export function workflowTasks(messages: readonly Message[]): TaskPart[] {
  const seen = new Set<string>();
  return chatTasks(messages).filter((t) => t.taskType === WORKFLOW_ROWS.taskType && !seen.has(t.taskId) && !!seen.add(t.taskId));
}

/** ticket 237: the collapsed line, only from what was reported: tokens and steps are left out when the CLI sent none (never 0). */
export function workflowSummary(t: TaskPart, now: number): string {
  const ms = t.status === 'running' ? Math.max(0, now - t.startedAt) : t.durationMs ?? (t.endedAt !== undefined ? Math.max(0, t.endedAt - t.startedAt) : undefined);
  return [
    C.state[t.status] ?? t.status,
    ms === undefined ? null : formatDuration(ms),
    t.tokens === undefined ? null : C.tokens(formatTokens(t.tokens)),
    t.toolUses === undefined ? null : C.steps(t.toolUses),
  ].filter((x): x is string => x !== null).join(' · ');
}

/**
 * One run, collapsed: name, state, time, tokens and steps; opened, its declared phases, last line and transcripts folder. A running one can be
 * stopped (it asks first). `bare`: no name, for a row that already says it (a failed run that needs the person).
 */
export function WorkflowRow({ task, sessionId, now, bare = false }: { task: TaskPart; sessionId: string; now: number; bare?: boolean }) {
  const [open, setOpen] = useState(false);
  const actions = useActions();
  const stop = useStopConfirm();
  const wf = task.workflow;
  const name = wf?.name ?? (task.description !== '' ? task.description : C.unnamed);
  const phases = wf?.phases ?? [];
  const folder = wf?.transcriptDir;
  return (
    <li data-workflow-row={task.taskId} data-workflow-state={task.status} className="min-w-0 type-meta">
      <div className="flex min-w-0 items-center gap-1">
        <Button variant="quiet" size="sm" data-workflow-toggle aria-expanded={open} aria-label={C.expand(name)} onClick={() => setOpen((v) => !v)} className="min-w-0 flex-1 shrink justify-start gap-2 text-left font-normal">
          {open ? <ChevronDown aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" /> : <ChevronRight aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />}
          {/* The figures stand under the name: the column is narrow. */}
          <span className="flex min-w-0 flex-col">
            {bare ? null : <Truncate text={name} data-workflow-name className="text-foreground" />}
            <span data-workflow-summary className="min-w-0 whitespace-normal tabular-nums text-muted-foreground">{workflowSummary(task, now)}</span>
          </span>
        </Button>
        {task.status === 'running' ? <Button ref={stop.trigger} size="sm" variant="quiet" data-bg-stop aria-label={`${BACKGROUND_WORK.stop} ${name}`} aria-expanded={stop.asking} onClick={stop.ask}>{BACKGROUND_WORK.stopAsk}</Button> : null}
      </div>
      {stop.asking ? <StopConfirm destructive initialFocus="cancel" question={BACKGROUND_WORK.confirmJob(name, formatDuration(Math.max(0, now - task.startedAt)))} onConfirm={() => { stop.close(); void actions.stopTask(sessionId, task.taskId); }} onCancel={stop.close} /> : null}
      {open ? (
        <dl data-workflow-details className="flex min-w-0 flex-col gap-1 px-2 pb-2 pl-8 text-muted-foreground">
          <div data-workflow-phases className="min-w-0">
            <dt className="font-normal">{phases.length > 0 ? C.phases(phases.length) : C.noPhases}</dt>
            {phases.length > 0 ? (
              <dd><ol className="list-decimal pl-4">{phases.map((p, i) => <li key={i} className="min-w-0"><Truncate text={p.title} full={p.detail && p.detail !== p.title ? p.detail : undefined} className="block" /></li>)}</ol></dd>
            ) : null}
          </div>
          {task.summary ? <Truncate text={task.summary} data-workflow-line className="block" /> : null}
          {folder ? (
            <Button size="sm" variant="quiet" data-workflow-folder className="self-start" onClick={() => { void preload().revealInFinder(folder).catch(() => undefined); }}>
              <FolderOpen aria-hidden />{C.transcripts}
            </Button>
          ) : <p data-workflow-folder-unknown>{C.transcriptsUnknown}</p>}
        </dl>
      ) : null}
    </li>
  );
}

/**
 * ticket 237: the chat's Workflow runs, for the Work list (ticket 2067: no card of their own at the foot of the chat). Current phase, per-agent
 * progress and cost are in no Claude Code event. None while the feature's lab state is Off. Reads the chat's stored task rows; writes nothing.
 */
export function useWorkflowRuns(messages: readonly Message[]): TaskPart[] {
  const on = useLab(WORKFLOW_ROWS.labId).state !== 'off';
  return useMemo(() => (on ? workflowTasks(messages) : NONE), [on, messages]);
}
