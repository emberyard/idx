import { CLI_MARK, LIMIT_CARD, LIMIT_CONTINUE_COPY, LIMIT_REACHED } from '#config';
import { ArrowRightLeft, BellRing, ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { preload } from '../host/preload';
import { useClient, useIdxStore } from '../store/context';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';
import { openLink } from '../links/openLink';
import { forkTargets } from '../chat/ForkToCli';
import { switcherScope, useSwitcher } from '../composer/switcher/ModelSwitcher';
import { useIdx } from '../store/context';
import { useLab } from '../store/labs';
import { Button, Check, Notice, toast, Tooltip } from '../ui';
import { ContinueWithAccount } from './ContinueWithAccount';
import { useAccountCapabilities } from './capabilities';
import { reminderKey, switchTargets, useChatLimit, useLimitReminders, whenText } from './limit';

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
  // ticket 1266: Switch agent opens the one model picker on its agents; another agent continues this chat in place, the conversation carried.
  const openFork = (id: string) => useSwitcher.getState().open(switcherScope(id, null), 'rail');
  const width = useReadingWidth();
  const [dismissed, setDismissed] = useState<string | null>(null);
  const rkey = reminderKey(session?.profileId ?? sessionId);
  const reminded = useLimitReminders((s) => s.at[rkey]);
  const marks = useLimitReminders.getState();
  const client = useClient();
  const store = useIdxStore();
  const resume = useIdx((s) => s.resumeAt[sessionId]);
  if (!reach || !session) return null;
  const accountName = account?.label ?? C.fallbackAccount;
  const key = `${reach.name}:${reach.resetsAt ?? ''}`;
  if (dismissed === key) return null;
  const resets = reach.resetsAt !== undefined ? whenText(reach.resetsAt, now) : null;
  // ticket 728: the card says the CLI by name, and offers the hand-off only when another CLI has an account to receive it.
  const cli = CLI_MARK.names[session.kind as keyof typeof CLI_MARK.names] ?? C.fallbackAccount;
  const canHandOff = card && forkTargets(profiles).some((p) => p.provider !== session.kind);
  const canSwitch = switchTargets(profiles, account ?? undefined, true).length > 0;
  const waiting = reach.resetsAt !== undefined && reminded === reach.resetsAt;
  const wait = (): void => {
    const at = reach.resetsAt;
    if (at === undefined) return;
    void preload().setReminder({ key: rkey, at, title: C.notifyTitle(accountName), body: C.notifyBody(reach.name), projectId: session.projectId, sessionId })
      .then((ok) => { if (ok) marks.mark(rkey, at); else toast({ title: "Couldn't set the reminder", tone: 'error' }); });
  };
  const cancel = (): void => { marks.clear(rkey); void preload().cancelReminder(rkey); };
  // ticket 897: the host keeps the wait (armed by itself at the limit, or by this tick) and continues the chat once at the reset.
  const armed = resume?.state === 'waiting' ? resume : undefined;
  const stoppedReason = resume?.state === 'stopped' ? resume.reason : undefined;
  const armResume = (): void => {
    const at = reach.resetsAt;
    if (at === undefined) return;
    void client.call('limitResume.arm', { sessionId, at }).then(
      (row) => store.setState((s) => ({ resumeAt: { ...s.resumeAt, [row.sessionId]: row } })),
      () => toast({ title: "Couldn't set this chat to continue", tone: 'error' }),
    );
  };
  const undoResume = (): void => {
    store.setState((s) => { const { [sessionId]: _gone, ...resumeAt } = s.resumeAt; return { resumeAt }; });
    void client.call('limitResume.clear', { sessionId }).catch(() => undefined);
  };
  // ticket 1328: the single place to act on a limit, two rows at most. Row 1: who hit the limit and when it resets, with the one filled action
  // (Switch agent; Switch account when no other agent can take the chat). Row 2: the quiet ways to wait. The amber glyph is the only colour.
  const primary = canHandOff ? (
    <Tooltip label={L.continueTip}><Button size="sm" variant="primary" data-testid="limit-handoff" onClick={() => openFork(sessionId)}><ArrowRightLeft />{L.continueElsewhere}</Button></Tooltip>
  ) : canSwitch ? <ContinueWithAccount sessionId={sessionId} label={C.switchAccount} signInOnly variant="primary" /> : null;
  return (
    <div data-testid="limit-banner" data-limit="rejected" data-level="important" className={cn('mx-auto w-full px-gutter pb-2', width)}>
      <Notice variant="action" onDismiss={() => setDismissed(key)} dismissLabel={C.dismiss} {...(primary ? { className: '[&>svg]:mt-1.5' } : {})}>
        <span className="flex min-w-0 flex-col gap-1">
          <span data-testid="limit-row-main" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <span data-testid="limit-title" className="min-w-0 flex-1 basis-48 font-medium text-foreground-strong">{LIMIT_CONTINUE_COPY.cardTitle(cli, accountName, resets ?? undefined)}</span>
            {primary ? <span data-testid="limit-continue-now" className="flex shrink-0 items-center gap-2">{primary}</span> : null}
          </span>
          {/* What happens next, for a screen reader (the title and the tick's own words say it on screen). */}
          <span data-testid="limit-next" className="sr-only">{card && session.kind !== 'claude' ? L.next(cli, resets) : C.next(resets)}</span>
          {/* Row 2, all quiet: wait for the reset (the host continues the chat once, or only reminds), another sign-in, the agent's usage page. */}
          <span data-testid="limit-fallback" className="-ml-2 flex flex-wrap items-center gap-x-1 gap-y-1 text-muted-foreground">
            {armed ? (
              <span data-testid="limit-resume-armed" className="ml-2 flex items-center gap-1" title={L.waitingHint}>
                {L.waiting(cli, whenText(armed.at, now))}
                <Button size="sm" variant="quiet" data-testid="limit-resume-undo" onClick={undoResume}>{L.resumeCancel}</Button>
              </span>
            ) : (
              <label className="ml-0.5 mr-2 flex items-center gap-1" title={reach.resetsAt === undefined ? L.resumeNoTime : L.resumeClosed}>
                <Check data-testid="limit-resume-tick" aria-label={L.resumeTick} checked={false} disabled={reach.resetsAt === undefined} onChange={armResume} />
                {L.resumeTick}
              </label>
            )}
            {/* The reminder is for a chat that will not continue by itself; a scheduled continue already acts at the reset. */}
            {reach.resetsAt !== undefined && !armed ? (
              waiting ? (
                <span data-testid="limit-waiting" className="ml-2 flex items-center gap-1" title={C.waitingNote}>
                  <BellRing aria-hidden className="size-icon-sm" />{C.waiting(whenText(reach.resetsAt, now))}
                  <Button size="sm" variant="quiet" onClick={cancel}>{C.cancelWait}</Button>
                </span>
              ) : (
                <Tooltip label={C.waitingNote}><Button size="sm" variant="quiet" data-testid="limit-wait" onClick={wait}>{C.wait}</Button></Tooltip>
              )
            ) : null}
            {canHandOff && canSwitch ? <ContinueWithAccount sessionId={sessionId} label={C.switchAccount} signInOnly variant="ghost" /> : null}
            {caps.usageStyle === 'plan-windows' ? (
              <Button size="sm" variant="quiet" data-testid="limit-usage" onClick={() => openLink(LIMIT_REACHED.usageUrl)}><ExternalLink />{C.openUsage}</Button>
            ) : null}
            {stoppedReason ? <span data-testid="limit-resume-stopped" className="ml-2 type-meta">{L.stoppedLine(stoppedReason)}</span> : null}
            <span data-testid="limit-resume-closed" className="sr-only">{L.resumeClosed}</span>
          </span>
        </span>
      </Notice>
    </div>
  );
}
