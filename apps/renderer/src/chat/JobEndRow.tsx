import { AGENT_RUNS, STEP_ROWS } from '#config';
import { BACKGROUND_JOBS } from '@idx/protocol/config';
import { isFragmentName, readableJobName } from '@idx/protocol/jobs';
import { type NoticePart } from '@idx/protocol/schemas';
import { cn } from '../lib/cn';
import { formatDuration } from '../lib/format';
import { Button, FoldChevron, useFold } from '../ui';
import { useFoldDefault } from './detailLevel';
import { ResultMark, StepParts } from './ToolStep';
import { commandHint, jobTail, markedExitCode, stepResult, type StepResult } from './stepResult';
import { taskEnd } from './taskEnds';
import type { TaskPart } from './timeline';

/**
 * ticket 1599: how a background job's end reads. A job is a SHELL task (not a helper agent): its end notice is a step row like any other,
 * [mark] [plain name] [time], and opens to What ran, Result, Last lines. It is never drawn as Markdown. The mark is the true result:
 * a known exit code, else a failure marker in the captured last lines, else "not known" (hollow, never a tick).
 */
export const isJobTask = (t: Pick<TaskPart, 'taskType' | 'workflow'> | null | undefined): boolean => !!t && t.taskType !== 'local_agent' && !t.workflow;

/** The result of a finished job from its end notice and (when the chat still holds it) its task. */
export function jobResult(part: NoticePart, tail: string): { result: StepResult; code: number | null } {
  const end = taskEnd(part);
  const text = `${part.detail ?? ''}\n${tail}`;
  // The CLI's own note for a finished command names its exit code ("completed (exit code 0)"): that one is a known code.
  const known = /\(exit code (\d+)\)/i.exec(part.detail ?? '');
  const exitCode = known ? Number(known[1]) : null;
  if (end.verb === 'failed' || part.tone === 'error') return { result: 'failed', code: exitCode ?? markedExitCode(text) };
  if (end.verb === 'stopped') return { result: 'unknown', code: null };
  const result = stepResult({ exitCode, text: tail || (known ? '' : '') });
  return { result, code: result === 'failed' ? markedExitCode(text) : null };
}

// Red here is the word Failed (and the failed cross) beside it: a failed job says so, it never paints red alone.
export function JobEndRow({ part, task, id }: { part: NoticePart; task: TaskPart | null; id?: string | undefined }) {
  const detail = part.detail?.trim() ?? '';
  const end = taskEnd(part);
  // ticket 1605: the job is named even when its task row is not loaded: the CLI's own note quotes the command ('Background command "x" stopped').
  const quoted = /"([^"\n]{2,})"/.exec(detail)?.[1]?.trim();
  const command = task?.description?.trim() ? task.description.trim() : quoted ? quoted : null;
  const rawTail = jobTail(detail, BACKGROUND_JOBS.copy.endedDetail);
  // The CLI sometimes repeats the command as its note: the script shows once, under What ran.
  const tail = command !== null && rawTail.trim() === command ? '' : rawTail;
  const { result, code } = jobResult(part, tail);
  const stopped = end.verb === 'stopped' || /^Background (?:job|task) stopped/i.test(part.title);
  const byRestart = stopped && (task?.error === AGENT_RUNS.restartReason || detail.includes(AGENT_RUNS.restartReason));
  const name = task?.purpose?.trim() || (stopped ? STEP_ROWS.stoppedBackgroundJob : STEP_ROWS.ranBackgroundJob);
  // ticket 1605: when the first words are variables or flags, the job's plain name stands in (never an echo or a redirect fragment).
  const plain = command ? readableJobName(command.split('\n').find((l) => l.trim() !== '' && !l.trim().startsWith('#')) ?? command) : '';
  const hint = command ? commandHint(command) || (plain && !isFragmentName(plain) ? plain.slice(0, STEP_ROWS.commandHintMax) : '') : '';
  const ms = task ? (task.durationMs ?? (task.endedAt !== undefined ? task.endedAt - task.startedAt : undefined)) : undefined;
  const open = useFoldDefault('notice');
  const fold = useFold(id ?? null, open);
  return (
    <div data-notice="task_done" data-job-end={result} className="text-xs text-muted-foreground">
      <div className="flex min-w-0 items-center rounded-md hover:bg-hover">
        <Button look="text" variant="quiet" size="sm" {...fold.buttonProps} aria-expanded={fold.open} className="min-w-0 flex-1 justify-start gap-2 font-normal">
          <ResultMark result={result} />
          <span data-step-label className="type-ui min-w-0 shrink truncate text-foreground">{name}</span>
          {hint ? <span data-tool-summary className="type-meta min-w-0 truncate text-subtle-foreground">{hint}</span> : null}
          {result === 'failed' ? <span data-failed className="shrink-0 text-xs text-danger-text">{STEP_ROWS.result.failed(code)}</span> : result === 'unknown' ? <span data-result-words className="shrink-0 text-xs text-muted-foreground">{stopped ? (byRestart ? STEP_ROWS.stoppedByRestart : end.verb) : STEP_ROWS.marks.unknown.toLowerCase()}</span> : null}
          <FoldChevron open={fold.open} className="text-muted-foreground" />
          {ms !== undefined && ms > 0 ? <span data-elapsed className="ml-auto shrink-0 pl-2 tabular-nums text-subtle-foreground">{formatDuration(ms)}</span> : null}
        </Button>
      </div>
      {fold.open ? <div {...fold.panelProps} className={cn('mb-1 ml-8 mt-0.5 min-w-0')}><StepParts command={command} result={result} code={code} output={tail} unknownWhy={result === 'unknown' && !stopped} /></div> : null}
    </div>
  );
}
