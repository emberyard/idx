import { CLI_MARK, LIMIT_CARD, LIMIT_REACHED } from '#config';
import { ArrowRightLeft, BellRing, ExternalLink, TriangleAlert, X } from 'lucide-react';
import { useState } from 'react';
import { preload } from '../host/preload';
import { useClient, useIdxStore } from '../store/context';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';
import { openLink } from '../links/openLink';
import { forkTargets, useForkTo } from '../chat/ForkToCli';
import { useIdx } from '../store/context';
import { useLab } from '../store/labs';
import { Button, IconButton, toast } from '../ui';
import { ContinueWithAccount } from './ContinueWithAccount';
import { useAccountCapabilities } from './capabilities';
import { reminderKey, useChatLimit, useLimitReminders, whenText } from './limit';

const L = LIMIT_CARD.copy;
const C = { ...LIMIT_REACHED.copy, fallbackAccount: LIMIT_REACHED.fallbackAccount };

/**
 * ticket 314: a plan limit that is reached, above the composer, calm: "Weekly limit reached on Personal · resets Sun 3:30 PM".
 * Sending stays allowed (the CLI answers with its own limit message). Next steps, all the user's own press: switch account for
 * this chat (another sign-in of the same agent, only if there is one), a local reminder at the reset (off until asked), and
 * Claude's usage page. It clears itself when the window resets. Never switches or rotates accounts by itself.
 */
export function LimitReached({ sessionId }: { sessionId: string }) {
  const { reach, account, now } = useChatLimit(sessionId);
  const session = useIdx((s) => s.sessions[sessionId]);
  const { caps } = useAccountCapabilities(account?.id);
  const card = useLab(LIMIT_CARD.labId).allows();
  const profiles = useIdx((s) => s.profiles);
  const openFork = useForkTo((s) => s.open);
  const width = useReadingWidth();
  const [dismissed, setDismissed] = useState<string | null>(null);
  const rkey = reminderKey(session?.profileId ?? sessionId);
  const reminded = useLimitReminders((s) => s.at[rkey]);
  const marks = useLimitReminders.getState();
  const client = useClient();
  const store = useIdxStore();
  const armedAt = useIdx((s) => s.resumeAt[sessionId]);
  if (!reach || !session) return null;
  const accountName = account?.label ?? C.fallbackAccount;
  const key = `${reach.name}:${reach.resetsAt ?? ''}`;
  if (dismissed === key) return null;
  const resets = reach.resetsAt !== undefined ? whenText(reach.resetsAt, now) : null;
  // ticket 728: the card says the CLI by name, and offers the hand-off only when another CLI has an account to receive it.
  const cli = CLI_MARK.names[session.kind as keyof typeof CLI_MARK.names] ?? C.fallbackAccount;
  const canHandOff = card && forkTargets(profiles).some((p) => p.provider !== session.kind);
  const waiting = reach.resetsAt !== undefined && reminded === reach.resetsAt;
  const wait = (): void => {
    const at = reach.resetsAt;
    if (at === undefined) return;
    void preload().setReminder({ key: rkey, at, title: C.notifyTitle(accountName), body: C.notifyBody(reach.name), projectId: session.projectId, sessionId })
      .then((ok) => { if (ok) marks.mark(rkey, at); else toast({ title: "Couldn't set the reminder", tone: 'error' }); });
  };
  const cancel = (): void => { marks.clear(rkey); void preload().cancelReminder(rkey); };
  const armed = reach.resetsAt !== undefined && armedAt === reach.resetsAt;
  const armResume = (): void => {
    const at = reach.resetsAt;
    if (at === undefined) return;
    void client.call('limitResume.arm', { sessionId, at }).then(
      (row) => store.setState((s) => ({ resumeAt: { ...s.resumeAt, [row.sessionId]: row.at } })),
      () => toast({ title: "Couldn't set this chat to continue", tone: 'error' }),
    );
  };
  const undoResume = (): void => {
    store.setState((s) => { const { [sessionId]: _gone, ...resumeAt } = s.resumeAt; return { resumeAt }; });
    void client.call('limitResume.clear', { sessionId }).catch(() => undefined);
  };
  return (
    <div className={cn('mx-auto w-full px-gutter pb-1', width)}>
      {/* ticket 589: IMPORTANT level: warning tint, warning icon, dashed left edge. Red is only for danger, so never an error token here. */}
      <div role="status" data-testid="limit-banner" data-limit="rejected" data-level="important"
        className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-l-sm rounded-r-lg border-l-2 border-dashed border-warning-border bg-warning-surface px-3 py-1.5 text-sm text-foreground">
        <TriangleAlert aria-hidden className="size-icon shrink-0 text-warning-foreground" />
        <span className="flex min-w-0 flex-1 basis-48 flex-col">
          <span data-testid="limit-title"><span className="font-medium text-warning-foreground">{C.lead}</span> {C.title(reach.name, accountName, resets)}</span>
          <span data-testid="limit-next" className="text-xs text-muted-foreground">{card && session.kind !== 'claude' ? L.next(cli, resets) : C.next(resets)}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
            {armed && reach.resetsAt !== undefined ? (
              <span data-testid="limit-resume-armed" className="flex items-center gap-1">
                {L.resumeArmed(whenText(reach.resetsAt, now))}
                <Button size="xs" variant="ghost-muted" data-testid="limit-resume-undo" onClick={undoResume}>{L.resumeUndo}</Button>
              </span>
            ) : (
              <label className={cn('flex items-center gap-1.5', reach.resetsAt === undefined ? 'cursor-default' : 'cursor-pointer')}>
                <input type="checkbox" className="accent-primary" data-testid="limit-resume-tick" checked={false}
                  disabled={reach.resetsAt === undefined} title={reach.resetsAt === undefined ? L.resumeNoTime : undefined}
                  onChange={armResume} />
                {L.resumeTick}
              </label>
            )}
            <span data-testid="limit-resume-closed">{L.resumeClosed}</span>
          </span>
        </span>
        <span className="flex flex-wrap items-center gap-1">
          <ContinueWithAccount sessionId={sessionId} label={C.switchAccount} signInOnly />
          {canHandOff ? (
            <Button size="xs" variant="ghost" data-testid="limit-handoff" title={L.continueTip} onClick={() => openFork(sessionId)}><ArrowRightLeft />{L.continueElsewhere}</Button>
          ) : null}
          {reach.resetsAt !== undefined ? (
            waiting ? (
              <span data-testid="limit-waiting" className="flex items-center gap-1 text-xs text-muted-foreground" title={C.waitingNote}>
                <BellRing aria-hidden className="size-icon-sm" />{C.waiting(whenText(reach.resetsAt, now))}
                <Button size="xs" variant="ghost-muted" onClick={cancel}>{C.cancelWait}</Button>
              </span>
            ) : (
              <Button size="xs" variant="ghost" data-testid="limit-wait" title={C.waitingNote} onClick={wait}><BellRing />{C.wait}</Button>
            )
          ) : null}
          {caps.usageStyle === 'plan-windows' ? (
            <Button size="xs" variant="ghost" data-testid="limit-usage" onClick={() => openLink(LIMIT_REACHED.usageUrl)}><ExternalLink />{C.openUsage}</Button>
          ) : null}
          <IconButton label={C.dismiss} size="xs" variant="ghost-muted" onClick={() => setDismissed(key)}><X /></IconButton>
        </span>
      </div>
    </div>
  );
}
