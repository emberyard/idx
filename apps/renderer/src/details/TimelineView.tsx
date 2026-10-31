import { HEALTH } from '#config';
import { History } from 'lucide-react';
import { useAsync } from '../lib/useAsync';
import { formatDuration } from '../lib/format';
import { useClient } from '../store/context';
import { EmptyState, SkeletonList } from '../ui';
import type { ChatTimeline } from '../host/rpc';

type Event = ChatTimeline['events'][number];

/** One line in words: "Tool failed · Bash", "Approval asked · Edit · allowed", "Waited for you · 2m 3s". */
export function timelineLine(e: Event): string {
  const C = HEALTH.copy;
  const parts: string[] = [C.timelineKinds[e.kind] ?? e.kind];
  if (e.subject) parts.push(e.subject);
  if (e.kind === 'approval') parts.push(e.outcome && e.outcome !== 'pending' ? (C.approvalOutcome[e.outcome] ?? e.outcome) : C.pending);
  if (e.durationMs !== undefined) parts.push(formatDuration(e.durationMs));
  return parts.join(' · ');
}

/** Ticket 521: one chat's timeline from its stored rows (Details, Labs ▸ Health panel and chat timeline). Names and times only. */
export function TimelineView({ sessionId }: { sessionId: string }) {
  const client = useClient();
  const data = useAsync(() => client.call('session.timeline', { id: sessionId }), [client, sessionId]);
  if (data.status === 'loading' && !data.data) return <div className="p-3"><SkeletonList rows={3} label="Loading timeline" /></div>;
  const events = data.data?.events ?? [];
  if (events.length === 0) return <EmptyState icon={History} title={HEALTH.copy.timelineEmpty} />;
  return (
    <ol className="flex flex-col gap-0.5 p-3 text-sm" data-testid="chat-timeline">
      {events.map((e, i) => (
        <li key={`${e.ts}:${i}`} data-timeline-kind={e.kind} className="flex gap-3">
          <time className="w-20 shrink-0 tabular-nums text-xs text-muted-foreground" dateTime={new Date(e.ts).toISOString()}>{new Date(e.ts).toLocaleTimeString()}</time>
          <span className="min-w-0 flex-1 break-words">{timelineLine(e)}</span>
        </li>
      ))}
    </ol>
  );
}
