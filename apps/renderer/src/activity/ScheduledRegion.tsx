import { SCHEDULED_WORK, USAGE_ACTIVITY } from '#config';
import { scheduledJobs, type ScheduledJob } from '@idx/protocol/scheduled';
import { useMemo, useState } from 'react';
import { brandIconForAccountKind } from '@idx/protocol/brand-icons';
import type { Message, Project, Session } from '../host/rpc';
import { cn } from '../lib/cn';
import { useAsync } from '../lib/useAsync';
import { useNow } from '../lib/useNow';
import { useActions, useClient, useIdx } from '../store/context';
import { Button, SkeletonList, toast, Tooltip } from '../ui';
import { BrandIcon } from '../ui/BrandIcon';
import { leftText } from './limitsModel';
import { Card, Region } from './parts';

const C = USAGE_ACTIVITY.page.copy.scheduled;
const P = USAGE_ACTIVITY.page;

export interface ScheduledItem { sessionId: string; projectId: string; job: ScheduledJob }

/** Soonest first; a task with no known next run goes last. */
export const byNextRun = (items: readonly ScheduledItem[]): ScheduledItem[] => [...items].sort((a, b) => (a.job.nextAt ?? Infinity) - (b.job.nextAt ?? Infinity));

/**
 * The stand-in while the host cannot answer `schedule.list` (an older host): the same pure `scheduledJobs()` over the chats whose messages this window
 * already holds. It sees only open chats, which is why the region then says "Open a running chat to see its tasks".
 */
export function localScheduled(sessions: Readonly<Record<string, Session>>, messages: Readonly<Record<string, readonly Message[]>>, live: Readonly<Record<string, boolean>>, now: number): ScheduledItem[] {
  return byNextRun(Object.values(sessions).flatMap((s) => (live[s.id] && messages[s.id] ? scheduledJobs(messages[s.id]!, now).map((job) => ({ sessionId: s.id, projectId: s.projectId, job })) : [])));
}

const kindWord = (j: ScheduledJob): string => (j.kind === 'wakeup' ? C.wakeup : j.recurring ? C.repeats : C.once);

function Row({ item, session, project, now, onCancel }: { item: ScheduledItem; session: Session | undefined; project: Project | undefined; now: number; onCancel: (i: ScheduledItem) => void }) {
  const actions = useActions();
  const [asking, setAsking] = useState(false);
  const j = item.job;
  const icon = brandIconForAccountKind(session?.kind);
  const title = session?.title ?? USAGE_ACTIVITY.copy.unknown.chat;
  return (
    <li data-reveal-group="" data-testid="activity-scheduled-row" data-session={item.sessionId} data-kind={j.kind} className="group relative flex h-11 items-center gap-3 px-3 state-fill">
      <button type="button" aria-label={`Open chat ${title}`} onClick={() => void actions.openChat(item.projectId, item.sessionId)} className="flex min-w-0 flex-1 flex-col rounded-sm py-1 text-left focus-ring">
        <span className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 truncate type-ui">{title}</span>
        </span>
        <span className="flex min-w-0 items-center gap-1.5 type-meta text-muted-foreground">
          {icon ? <BrandIcon id={icon} size="icon-sm" /> : null}
          <span className="truncate">{project?.name ?? C.noProject}</span>
        </span>
      </button>
      <span className="flex min-w-0 max-w-[45%] shrink-0 flex-col items-end">
        <Tooltip bare label={j.prompt}><span className="block truncate text-right type-code text-muted-foreground" aria-description={j.prompt}>{j.prompt.slice(0, P.promptChars)}</span></Tooltip>
        <span className="block text-right type-meta text-muted-foreground tabular-nums">{kindWord(j)} · {j.nextAt === null ? C.nextUnknown : `in ${leftText(j.nextAt - now)}`}</span>
      </span>
      {asking ? (
        <span className="absolute inset-y-0 right-0 flex items-center gap-1 bg-card pl-3 pr-2" data-testid="activity-scheduled-confirm">
          <span className="type-meta">{C.cancelAsk}</span>
          <Button size="sm" variant="secondary" onClick={() => { setAsking(false); onCancel(item); }}>{C.cancelYes}</Button>
          <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>{C.cancelKeep}</Button>
        </span>
      ) : (
        <Tooltip label={C.cancelHint}><Button data-reveal="" size="sm" variant="ghost" className={cn('shrink-0 transition-quick')} onClick={() => setAsking(true)}>{C.cancel}</Button></Tooltip>
      )}
    </li>
  );
}

/**
 * ticket 1165 (wave 4): the Scheduled region: every task (/loop, CronCreate, ScheduleWakeup) waiting in a running chat, soonest first. The host lists them
 * (`schedule.list`); Cancel asks inline, then sends the CLI's own cancel with `session.send`, exactly as the chat's Scheduled work card does.
 */
export function ScheduledRegion({ nonce }: { nonce: number }) {
  const client = useClient();
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const messages = useIdx((s) => s.messages);
  const live = useIdx((s) => s.live);
  const now = useNow(SCHEDULED_WORK.clockTickMs);
  const data = useAsync(() => client.call('schedule.list', {}), [client, nonce]);
  const failed = data.status === 'error';
  const items = useMemo<ScheduledItem[]>(() => (failed ? localScheduled(sessions, messages, live, now) : byNextRun(data.data?.items ?? [])), [failed, data.data, sessions, messages, live, now]);
  const cancel = (i: ScheduledItem): void => {
    void client.call('session.send', { sessionId: i.sessionId, text: SCHEDULED_WORK.copy.cancelMessage(i.job.kind === 'cron' ? i.job.jobId : null), attachments: [] }).then(
      () => { toast({ title: 'Asked the agent to cancel the task' }); data.retry(); },
      () => toast({ title: 'Could not ask the agent to cancel', tone: 'error' }),
    );
  };
  // ticket 1350: nothing waiting is no region at all (a failed read falls back to the chats' own transcripts, so it is never shown as an error or as an empty box).
  if (data.status !== 'loading' && items.length === 0) return null;
  return (
    <Region id="activity-scheduled" title={<>{C.title} <span className="ml-1.5 type-meta font-normal text-muted-foreground tabular-nums">{C.count(items.length)}</span></>}>
      {data.status === 'loading' && !data.data && items.length === 0 ? <SkeletonList rows={2} rowClassName="h-10" label={USAGE_ACTIVITY.copy.loading} /> : (
        <Card>
          <ul>
            {items.map((i) => <Row key={`${i.sessionId}:${i.job.key}`} item={i} session={sessions[i.sessionId]} project={projects[i.projectId]} now={now} onCancel={cancel} />)}
          </ul>
        </Card>
      )}
      {failed ? <p className="type-meta text-muted-foreground" data-testid="activity-scheduled-note">{C.openChat}</p> : null}
    </Region>
  );
}
