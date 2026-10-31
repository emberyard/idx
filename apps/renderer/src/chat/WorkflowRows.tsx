import { WORKFLOW_ROWS } from '#config';
import { ChevronDown, ChevronRight, FolderOpen, GitBranch } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Message } from '../host/rpc';
import { preload } from '../host/preload';
import { formatDuration, formatTokens } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useIdx } from '../store/context';
import { useLab } from '../store/labs';
import { EMPTY_MESSAGES } from '../store/store';
import { Button } from '../ui';
import { chatTasks, type TaskPart } from './timeline';

const C = WORKFLOW_ROWS.copy;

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

function Row({ task, now }: { task: TaskPart; now: number }) {
  const [open, setOpen] = useState(false);
  const wf = task.workflow;
  const name = wf?.name ?? (task.description !== '' ? task.description : C.unnamed);
  const phases = wf?.phases ?? [];
  const folder = wf?.transcriptDir;
  return (
    <li data-workflow-row={task.taskId} data-workflow-state={task.status} className="min-w-0">
      <button type="button" data-workflow-toggle aria-expanded={open} aria-label={C.expand(name)} onClick={() => setOpen((v) => !v)} className="flex w-full min-w-0 items-center gap-2 px-2 py-1.5 text-left">
        {open ? <ChevronDown aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" /> : <ChevronRight aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />}
        <GitBranch aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
        <span data-workflow-name className="min-w-0 truncate text-foreground/90" title={name}>{name}</span>
        <span data-workflow-summary className="ml-auto shrink-0 tabular-nums text-muted-foreground">{workflowSummary(task, now)}</span>
      </button>
      {open ? (
        <dl data-workflow-details className="flex min-w-0 flex-col gap-1 px-2 pb-2 pl-8 text-muted-foreground">
          <div data-workflow-phases className="min-w-0">
            <dt className="font-medium">{phases.length > 0 ? C.phases(phases.length) : C.noPhases}</dt>
            {phases.length > 0 ? (
              <dd><ol className="list-decimal pl-4">{phases.map((p, i) => <li key={i} className="min-w-0 truncate" title={p.detail ?? p.title}>{p.title}</li>)}</ol></dd>
            ) : null}
          </div>
          {/* None of these three is in any Claude Code event: said so, never guessed. */}
          <div data-workflow-current className="flex gap-2"><dt className="font-medium">{C.currentPhase}</dt><dd>{C.unknown}</dd></div>
          <div data-workflow-agents className="flex gap-2"><dt className="font-medium">{C.agents}</dt><dd>{C.unknown}</dd></div>
          <div data-workflow-cost className="flex gap-2"><dt className="font-medium">{C.cost}</dt><dd>{C.unknown}</dd></div>
          {task.summary ? <p data-workflow-line className="min-w-0 truncate" title={task.summary}>{task.summary}</p> : null}
          {folder ? (
            <Button size="xs" variant="ghost-muted" data-workflow-folder className="self-start" onClick={() => { void preload().revealInFinder(folder).catch(() => undefined); }}>
              <FolderOpen aria-hidden />{C.transcripts}
            </Button>
          ) : <p data-workflow-folder-unknown>{C.transcriptsUnknown}</p>}
        </dl>
      ) : null}
    </li>
  );
}

/**
 * ticket 237: a Claude Workflow run as one row, collapsed by default: name, state, time, tokens and steps so far; opened it lists the declared
 * phases and the transcripts folder. Current phase, per-agent progress and cost are in no Claude Code event, so they read "Not reported".
 * Settings ▸ Labs ▸ Workflow rows (Off by default). Reads the chat's stored task rows; writes nothing.
 */
export function WorkflowRows({ sessionId }: { sessionId: string }) {
  const on = useLab(WORKFLOW_ROWS.labId).state !== 'off';
  const messages = useIdx((s) => s.messages[sessionId] ?? EMPTY_MESSAGES);
  const rows = useMemo(() => (on ? workflowTasks(messages) : []), [on, messages]);
  const running = rows.some((t) => t.status === 'running');
  const now = useNow(running ? WORKFLOW_ROWS.clockTickMs : WORKFLOW_ROWS.idleTickMs);
  if (rows.length === 0) return null;
  return (
    <section data-testid="workflow-rows" aria-label={C.section} className="min-w-0 rounded-md border border-border/60 text-xs">
      <ul>{rows.map((t) => <Row key={t.taskId} task={t} now={now} />)}</ul>
    </section>
  );
}
