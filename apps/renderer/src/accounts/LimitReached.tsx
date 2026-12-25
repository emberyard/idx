import { CLI_MARK, LIMIT_CARD, LIMIT_CONTINUE_COPY, LIMIT_REACHED, MODEL_SWITCHER, USAGE_STRIP } from '#config';
import { ArrowRightLeft, ExternalLink, TriangleAlert, X } from 'lucide-react';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { SlotItem } from '../chat/slot/Slot';
import { preload } from '../host/preload';
import { useActions, useClient, useIdxStore } from '../store/context';
import { useNow } from '../lib/useNow';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';
import { openLink } from '../links/openLink';
import { forkTargets } from '../chat/ForkToCli';
import { switcherScope, useSwitcher } from '../composer/switcher/ModelSwitcher';
import { accountReaches, chatsForReach, roomyAccount, suggestedLabel, switchAccount } from '../composer/switcher/switcherModel';
import { useAccountMeta } from './meta';
import { kindInfo } from '../store/profiles';
import { useIdx } from '../store/context';
import { useLab } from '../store/labs';
import { Button, IconButton, Segmented, toast, Tooltip } from '../ui';
import { CardFrame } from '../approval/CardFrame';
import { useRequestDock } from '../chat/questionDock';
import { errorMessage } from '../lib/useAsync';
import { ContinueWithAccount } from './ContinueWithAccount';
import { useAccountCapabilities } from './capabilities';
import { limitMessages, reminderKey, switchTargets, useChatLimit, useLimitReminders, whenText } from './limit';
import { cappedScopes, continueTargets, type ContinueTarget } from './modelLimit';
import { useChatModels } from '../composer/models';
import { useSessionActions } from '../store/sessionActions';

const L = LIMIT_CARD.copy;
const C = { ...LIMIT_REACHED.copy, fallbackAccount: LIMIT_REACHED.fallbackAccount };

/**
 * ticket 314: a plan limit that is reached, above the composer, calm: "Weekly limit reached on Personal · resets Sun 3:30 PM".
 * Sending stays allowed (the CLI answers with its own limit message). Next steps, all the user's own press: switch account for
 * this chat (another sign-in of the same agent, only if there is one), a local reminder at the reset (off until asked), and
 * Claude's usage page. It clears itself when the window resets. Never switches or rotates accounts by itself.
 */
export function LimitReached({ sessionId }: { sessionId: string }) {
  // ticket 1349: the card reads every chat's messages (which account has room). Read only while a limit is reached: subscribed always, this
  // rendered on every streamed frame of every chat (60 a second per streaming chat, measured) to return nothing.
  const { reach } = useChatLimit(sessionId);
  const known = useIdx((s) => s.sessions[sessionId] !== undefined);
  // Dismissed stays here, so it holds while the card comes and goes as before.
  const [dismissed, setDismissed] = useState<string | null>(null);
  return reach && known ? <LimitReachedCard sessionId={sessionId} dismissed={dismissed} setDismissed={setDismissed} /> : null;
}

function LimitReachedCard({ sessionId, dismissed, setDismissed }: { sessionId: string; dismissed: string | null; setDismissed: (key: string | null) => void }) {
  const { reach, account, now } = useChatLimit(sessionId);
  const session = useIdx((s) => s.sessions[sessionId]);
  const { caps } = useAccountCapabilities(account?.id);
  const card = useLab(LIMIT_CARD.labId).allows();
  const profiles = useIdx((s) => s.profiles);
  // ticket 1266: Switch agent opens the one model picker on its agents; another agent continues this chat in place, the conversation carried.
  // ticket 1340: when another account of the same agent has room, the picker opens on it, first and selected.
  const openFork = (id: string, suggest: string | null) => useSwitcher.getState().open(switcherScope(id, null), 'rail', suggest);
  const usageAll = useAccountMeta((s) => s.usage);
  const statusAll = useAccountMeta((s) => s.status);
  const sessionsAll = useIdx((s) => s.sessions);
  const messagesAll = useIdx((s) => limitMessages(s.messages));
  const width = useReadingWidth();
  const rkey = reminderKey(session?.profileId ?? sessionId);
  const reminded = useLimitReminders((s) => s.at[rkey]);
  const marks = useLimitReminders.getState();
  const client = useClient();
  const store = useIdxStore();
  const resume = useIdx((s) => s.resumeAt[sessionId]);
  const sa = useSessionActions();
  const { models } = useChatModels();
  const [busy, setBusy] = useState(false);
  const dock = useRequestDock(sessionId);
  if (!reach || !session) return null;
  const accountName = account?.label ?? C.fallbackAccount;
  const key = `${reach.name}:${reach.resetsAt ?? ''}`;
  if (dismissed === key) return null;
  const resets = reach.resetsAt !== undefined ? whenText(reach.resetsAt, now) : null;
  // ticket 728: the card says the CLI by name, and offers the hand-off only when another CLI has an account to receive it.
  const cli = CLI_MARK.names[session.kind as keyof typeof CLI_MARK.names] ?? C.fallbackAccount;
  const canHandOff = card && forkTargets(profiles).some((p) => p.provider !== session.kind);
  const canSwitch = switchTargets(profiles, account ?? undefined, true).length > 0;
  const sameAgent = account ? profiles.filter((p) => kindInfo(p).agent === kindInfo(account).agent) : [];
  const reaches = accountReaches(sameAgent, usageAll, chatsForReach(sessionsAll, messagesAll), now, sessionId);
  const sameAccounts = sameAgent.map((p) => switchAccount(p, usageAll[p.id], now, (at) => whenText(at, now), reaches[p.id], statusAll[p.id]));
  const roomy = roomyAccount(sameAccounts, account ? sameAccounts.find((a) => a.id === account.id) : null);
  const waiting = reach.resetsAt !== undefined && reminded === reach.resetsAt;
  const wait = (): void => {
    const at = reach.resetsAt;
    if (at === undefined) return;
    const reminder = { key: rkey, at, title: C.notifyTitle(accountName), body: C.notifyBody(reach.name), projectId: session.projectId, sessionId };
    void preload().setReminder(reminder)
      .then((ok) => { if (ok) marks.mark(rkey, at, reminder); else toast({ title: "Couldn't set the reminder", tone: 'error' }); });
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
  // ticket 1328: what happens at the reset is one choice. Continue = the host sends Continue once (armed by the person or by the host itself);
  // tell = a local reminder only. They exclude each other; pressing the picked one again clears it.
  const noTime = reach.resetsAt === undefined;
  const choice: 'continue' | 'tell' | null = armed ? 'continue' : waiting ? 'tell' : null;
  const pick = (v: 'continue' | 'tell'): void => {
    if (v === choice) { if (v === 'continue') undoResume(); else cancel(); return; }
    if (v === 'continue') { if (waiting) cancel(); armResume(); } else { if (armed) undoResume(); wait(); }
  };
  // ticket 1661: a cap on ONE model. The same account's other models still answer: offer them, never switch by ourselves. One press sets the
  // chat's model and sends the last message again (Continue for Claude, whose CLI keeps the refused prompt; the prompt itself for the rest).
  const targets: ContinueTarget[] = reach.model && account ? continueTargets(models, cappedScopes(usageAll[account.id], now, reach.model)) : [];
  const continueOn = async (t: ContinueTarget): Promise<void> => {
    setBusy(true);
    try {
      await client.call('session.setModel', { sessionId, model: t.value });
      const last = [...(store.getState().messages[sessionId] ?? [])].reverse().find((m) => m.role === 'user' && m.parentToolUseId === undefined);
      const sent = session.kind === 'claude' || !last ? await sa.continueTurn(sessionId) : await sa.retryPrompt(sessionId, last.id);
      if (sent) toast({ title: C.continuing(t.label) });
    } catch (e) {
      toast({ title: C.continueFailed, description: errorMessage(e), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  const modelContinue = targets.length > 0 ? (
    <span data-testid="limit-continue-model" className="flex flex-wrap items-center gap-2">
      {targets.slice(0, 3).map((t, i) => (
        <Button key={t.value} size="sm" variant={i === 0 ? 'primary' : 'ghost'} disabled={busy} data-testid="limit-continue-on" data-model={t.value} onClick={() => void continueOn(t)}>{C.continueOn(t.label)}</Button>
      ))}
    </span>
  ) : null;
  // ticket 1328: the single place to act on a limit, two rows at most. Row 1: who hit the limit and when it resets, with the one filled action
  // (Switch agent; Switch account when no other agent can take the chat). Row 2: the quiet ways to wait. The amber glyph is the only colour.
  const primary = modelContinue ? modelContinue : canHandOff || roomy ? (
    <Tooltip label={roomy ? `${L.continueTip} ${L.suggestFirst(suggestedLabel(roomy))}` : L.continueTip}><Button size="sm" variant="primary" data-testid="limit-handoff" data-suggest={roomy?.id} onClick={() => openFork(sessionId, roomy?.id ?? null)}><ArrowRightLeft />{L.continueElsewhere}</Button></Tooltip>
  ) : canSwitch ? <ContinueWithAccount sessionId={sessionId} label={C.switchAccount} signInOnly variant="primary" /> : null;
  // ticket 2032: the same card as a request, on the message box: what happened, then the quiet ways to wait on the left and the one way on at the right.
  const banner = (
    <CardFrame tier="note" data-testid="limit-banner" data-limit="rejected" data-level="important" aria-label={CALM_SCREEN.slot.limit}>
      <div data-testid="limit-row-main" className="flex min-h-control-sm min-w-0 items-center gap-2">
        <TriangleAlert aria-hidden className="size-icon-status shrink-0 text-attn-text" />
        <span data-testid="limit-title" className="type-verb min-w-0 flex-1 text-foreground">{reach.model ? C.modelTitle(reach.model, resets) : LIMIT_CONTINUE_COPY.cardTitle(cli, accountName, resets ?? undefined, noTime)}</span>
        <IconButton size="sm" variant="quiet" label={C.dismiss} className="-mr-2" onClick={() => setDismissed(key)}><X aria-hidden /></IconButton>
      </div>
      {modelContinue ? <p data-testid="limit-model-note" className="type-meta text-muted-foreground">{`${C.modelOnly(reach.model!)} ${C.samePool}`}</p> : null}
      {/* What happens next, for a screen reader (the title and the tick's own words say it on screen). */}
      <span data-testid="limit-next" className="sr-only">{card && session.kind !== 'claude' ? L.next(cli, resets) : C.next(resets)}</span>
      <div data-answer-row className="flex min-h-control min-w-0 flex-wrap items-center gap-2">
        {/* ticket 1328: ONE choice for the reset, nothing picked until the person picks: the host continues the chat once by itself, or
            only a reminder is shown. Pressing the picked option again clears it. Then another sign-in and the agent's usage page. */}
        <span data-testid="limit-fallback" className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
          <span className="type-meta">{L.whenLabel}</span>
          <span data-testid="limit-when" data-value={choice ?? ''} className="inline-flex">
            <Segmented size="xs" tipSide="bottom" label={L.whenLabel} value={choice} onValueChange={pick} options={[
              { value: 'continue', label: L.whenContinue, disabled: noTime && !armed, hint: noTime && !armed ? L.resumeNoTime : armed ? `${L.waiting(cli, whenText(armed.at, now))}. ${L.waitingHint}` : `${L.waitingHint} ${L.resumeClosed}` },
              { value: 'tell', label: L.whenTell, disabled: noTime, hint: noTime ? L.resumeNoTime : waiting && reach.resetsAt !== undefined ? `${C.waiting(whenText(reach.resetsAt, now))}. ${C.waitingNote}` : C.waitingNote },
            ]} />
          </span>
          {stoppedReason ? <span data-testid="limit-resume-stopped" className="type-meta">{L.stoppedLine(stoppedReason)}</span> : null}
          <span data-testid="limit-resume-closed" className="sr-only">{L.resumeClosed}</span>
        </span>
        <span className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-2">
          {caps.usageStyle === 'plan-windows' ? (
            <Button size="sm" variant="quiet" data-testid="limit-usage" onClick={() => openLink(LIMIT_REACHED.usageUrl)}><ExternalLink />{C.openUsage}</Button>
          ) : null}
          {(canHandOff || roomy) && canSwitch ? <ContinueWithAccount sessionId={sessionId} label={C.switchAccount} signInOnly variant="ghost" /> : null}
          {primary ? <span data-testid="limit-continue-now" className="flex items-center gap-2">{primary}</span> : null}
        </span>
      </div>
    </CardFrame>
  );
  const item = <SlotItem rank="blocker" order={4} line={CALM_SCREEN.slot.limit}>{dock ? banner : <div className={cn('mx-auto w-full px-gutter pb-2', width)}>{banner}</div>}</SlotItem>;
  return dock ? createPortal(item, dock) : item;
}

/**
 * ticket 1953: New chat on a used-up account says so before anything is sent: one line in the slot, with the other account of the same agent
 * that has room. The person presses it; the draft never moves by itself.
 */
export function DraftLimit() {
  const actions = useActions();
  const profiles = useIdx((s) => s.profiles);
  const draftProfileId = useIdx((s) => s.draft.profileId);
  const usage = useAccountMeta((s) => s.usage);
  const status = useAccountMeta((s) => s.status);
  const sessions = useIdx((s) => s.sessions);
  const messages = useIdx((s) => limitMessages(s.messages));
  const width = useReadingWidth();
  const now = useNow(USAGE_STRIP.tickMs);
  const current = profiles.find((p) => p.id === draftProfileId);
  if (!current) return null;
  const same = profiles.filter((p) => kindInfo(p).agent === kindInfo(current).agent && p.off !== true);
  const reaches = accountReaches(same, usage, chatsForReach(sessions, messages), now, null);
  const accounts = same.map((p) => switchAccount(p, usage[p.id], now, (at) => whenText(at, now), reaches[p.id], status[p.id]));
  const mine = accounts.find((a) => a.id === current.id);
  if (!mine || mine.limit.tone !== 'limited') return null;
  const roomy = roomyAccount(accounts, mine);
  const resetsAt = reaches[current.id]?.resetsAt;
  const line = `${current.label}: ${MODEL_SWITCHER.copy.limit.limited(resetsAt !== undefined ? whenText(resetsAt, now) : null)}`;
  return (
    <SlotItem rank="blocker" order={4} line={CALM_SCREEN.slot.limit}>
      <div data-testid="draft-limit" role="status" className={cn('mx-auto flex w-full min-w-0 items-center gap-2 px-gutter pb-2 type-meta text-muted-foreground', width)}>
        <span className="min-w-0 flex-1 truncate">{line}</span>
        {roomy ? <Button size="sm" variant="secondary" data-testid="draft-limit-use" onClick={() => actions.setDraftProfile(roomy.id)}>{CALM_SCREEN.slot.useAccount(roomy.short ?? roomy.label)}</Button> : null}
      </div>
    </SlotItem>
  );
}
