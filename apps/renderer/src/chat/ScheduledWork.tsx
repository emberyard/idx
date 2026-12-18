import { SCHEDULED_WORK } from '#config';
import { endedWatches, scheduledJobs, type ScheduledJob } from '@idx/protocol/scheduled';
import { CalendarClock } from 'lucide-react';
import { useMemo } from 'react';
import { compactTime } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useClient, useIdx } from '../store/context';
import { useLab } from '../store/labs';
import { EMPTY_MESSAGES } from '../store/store';
import { Button, Tooltip, Truncate } from '../ui';

const C = SCHEDULED_WORK.copy;

/** ticket 235: the pure row text, so a test reads it without a DOM. */
export function jobLine(j: ScheduledJob, now: number): string {
  const kind = j.kind === 'wakeup' ? C.wakeup : j.recurring ? C.repeats : C.once;
  const when = j.nextAt === null ? C.nextUnknown : C.next(compactTime(j.nextAt, now));
  return `${kind} · ${when}`;
}

/**
 * ticket 235: the jobs this chat's CLI is waiting to run (/loop, CronCreate, ScheduleWakeup): when each fires next, its prompt, and Cancel,
 * which sends the CLI's own cancel as a message (the person's click; nothing else changes). Read from the chat's own tool calls; shown
 * only while the CLI runs (a stopped CLI lost its jobs). Settings ▸ Chats ▸ Beta features ▸ Scheduled work.
 */
export function ScheduledWork({ sessionId }: { sessionId: string }) {
  const on = useLab(SCHEDULED_WORK.labId).state !== 'off';
  const messages = useIdx((s) => s.messages[sessionId] ?? EMPTY_MESSAGES);
  const live = useIdx((s) => s.live[sessionId] === true);
  const client = useClient();
  const now = useNow(SCHEDULED_WORK.clockTickMs);
  const jobs = useMemo(() => (on && live ? scheduledJobs(messages, now) : []), [on, live, messages, now]);
  // ticket 1480: a watch that stopped without a word keeps its row, with the reason, until the chat moves on.
  const ended = useMemo(() => {
    if (!on) return [];
    const last = messages.reduce((t, m) => Math.max(t, m.ts), 0);
    return endedWatches(messages, now, { runningSince: live ? 0 : null, lastActivityAt: last }).filter((e) => !jobs.some((j) => j.key === e.job.key));
  }, [on, live, messages, now, jobs]);
  if (jobs.length === 0 && ended.length === 0) return null;
  if (jobs.length === 0) {
    return (
      <section data-testid="scheduled-work-ended" aria-label={C.endedTitle} className="transcript-card min-w-0 shrink-0 border-border bg-card text-xs">
        <h3 className="flex items-center gap-2 px-2 pt-1.5 group-label text-muted-foreground">
          <CalendarClock aria-hidden className="size-icon-sm shrink-0" />
          <span>{C.endedTitle}</span>
        </h3>
        <ul>
          {ended.slice(0, SCHEDULED_WORK.maxRows).map((e) => (
            <li key={e.job.key} data-ended-watch={e.reason} className="min-w-0 px-2 py-1">
              <p className="text-muted-foreground">{C.ended[e.reason]}</p>
              <Truncate text={e.job.prompt.slice(0, SCHEDULED_WORK.promptChars)} full={e.job.prompt.length > SCHEDULED_WORK.promptChars ? e.job.prompt : undefined} className="block" />
            </li>
          ))}
        </ul>
      </section>
    );
  }
  const shown = jobs.slice(0, SCHEDULED_WORK.maxRows);
  const cancel = (j: ScheduledJob): void => {
    void client.call('session.send', { sessionId, text: C.cancelMessage(j.kind === 'cron' ? j.jobId : null), attachments: [] }).catch(() => undefined);
  };
  return (
    <section data-testid="scheduled-work" aria-label={C.title} className="transcript-card min-w-0 shrink-0 border-border bg-card text-xs">
      <h3 className="flex items-center gap-2 px-2 pt-1.5 group-label text-muted-foreground">
        <CalendarClock aria-hidden className="size-icon-sm shrink-0" />
        <span>{C.title}</span>
        <span className="font-normal tabular-nums">{C.count(jobs.length)}</span>
      </h3>
      <ul>
        {shown.map((j) => (
          <li key={j.key} data-scheduled-job className="flex min-w-0 items-center gap-2 px-2 py-1">
            <div className="min-w-0 flex-1">
              <p className="truncate text-muted-foreground">{jobLine(j, now)}</p>
              <Truncate text={j.prompt.slice(0, SCHEDULED_WORK.promptChars)} full={j.prompt.length > SCHEDULED_WORK.promptChars ? j.prompt : undefined} className="block" />
            </div>
            <Tooltip label={C.cancelHint}><Button size="sm" variant="ghost" onClick={() => cancel(j)}>{C.cancel}</Button></Tooltip>
          </li>
        ))}
      </ul>
      {jobs.length > shown.length ? <p className="px-2 pb-1.5 text-muted-foreground">{C.more(jobs.length - shown.length)}</p> : null}
    </section>
  );
}
