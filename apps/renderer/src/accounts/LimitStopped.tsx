import { LIMIT_REACHED } from '#config';
import { CircleStop } from 'lucide-react';
import { useState } from 'react';
import type { NoticePart } from '../chat/timeline';
import { latestLimit } from '../chat/timeline';
import { useIdx } from '../store/context';
import { useSessionActions } from '../store/sessionActions';
import { Button } from '../ui';
import { nameFromText, useChatLimit, whenText } from './limit';

const C = LIMIT_REACHED.copy;

/**
 * ticket 314: "Resume" after a limit stopped work. Manual: before the reset it says when you can; after it, one press carries on
 * in the same chat (the same as Continue after a stop). Nothing resumes by itself.
 */
export function LimitResume({ sessionId }: { sessionId: string }) {
  const sa = useSessionActions();
  const { reach, now } = useChatLimit(sessionId);
  const working = useIdx((s) => s.sessions[sessionId]?.status === 'working');
  const [busy, setBusy] = useState(false);
  if (working) return null;
  if (reach?.resetsAt !== undefined) return <span data-testid="limit-resume-after" className="text-xs text-muted-foreground">{C.resumeAfter(whenText(reach.resetsAt, now))}</span>;
  return <Button size="sm" variant="quiet" data-action="resume" disabled={busy} onClick={() => { setBusy(true); void sa.continueTurn(sessionId).finally(() => setBusy(false)); }}>{C.resume}</Button>;
}

/**
 * The limit notice in the transcript, as what it means for the work: "Stopped: weekly limit · resets Sun 3:30 PM", calm, once per
 * reached limit (the CLI's own notice is already one row per change). The newest one carries Resume.
 */
export function LimitStoppedRow({ part, sessionId }: { part: NoticePart; sessionId: string | undefined }) {
  const newest = useIdx((s) => {
    if (!sessionId) return false;
    const l = latestLimit(s.messages[sessionId] ?? []);
    return l !== null && l.title === part.title && l.resetsAt === part.resetsAt && l.limitStatus === part.limitStatus;
  });
  const { now, reach } = useChatLimit(sessionId ?? null);
  // ticket 1340: the newest line shows the reset the app knows for the account (its usage report) when the agent's sentence named none.
  const at = part.resetsAt ?? (newest ? reach?.resetsAt : undefined);
  const stillOn = at === undefined || at > now;
  return (
    <div data-notice="limit" data-limit-stopped className="flex min-h-control-xs flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
      <CircleStop aria-hidden className="size-icon-sm shrink-0" />
      {/* ticket 1328: the one line a limit leaves in the chat: what stopped it and, while it is still ahead, when it resets. */}
      <span data-testid="limit-stopped-line" className="font-medium text-foreground">{C.stoppedLine(nameFromText(part.title), stillOn && at !== undefined ? whenText(at, now) : null)}</span>
      {newest && sessionId && !stillOn ? <LimitResume sessionId={sessionId} /> : null}
    </div>
  );
}
