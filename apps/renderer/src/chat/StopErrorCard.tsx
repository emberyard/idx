import { CircleAlert, Copy, FileText, RotateCw, X } from 'lucide-react';
import { PLAIN_FAILURE, withPlainFailure } from '@idx/protocol/config-plain-failure';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { CLAUDE_CLI, CURSOR_CLI, cursorBuildIsOld, cursorVersionFromHint, describeStopError, stopIsRetryable, GEMINI_CLI, GEMINI_ERRORS, GROK_CLI, GROK_ERRORS, INTERRUPT, openCodeFailureOf, REFUSAL, SIGN_IN_STOP, STOP_ERROR } from '#config';
import { redactCliOutput } from '@idx/protocol/observability';
import { PASSING_RETRY } from '@idx/protocol/config-passing-retry';
import { turnDidWork, turnPrompt } from '@idx/protocol/passing-retry';
import { SIGN_IN_SWITCH } from '@idx/protocol/config-start-failure';
import { ContinueWithAccount } from '../accounts/ContinueWithAccount';
import { useSignIn } from '../accounts/signin';
import { isLimitText } from '../accounts/limitText';
import { copyText } from '../lib/clipboard';
import { errorLineOf, plainSendFailure } from '../lib/plainError';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { startFreshWithNotes } from './RecapCard';
import { EMPTY_MESSAGES } from '../store/store';
import { useDismissedErrors } from '../store/dismissedErrors';
import { waitCauseOf } from '../store/needsYou';
import { useSessionActions } from '../store/sessionActions';
import { Button, IconButton, StatusGlyph, Tooltip } from '../ui';
import { useOtherModel } from './otherModel';
import { useCatchUp } from '../store/resync';
import { useNow } from '../lib/useNow';
import { formatDuration } from '../lib/format';
import { toast } from '../ui/Toast';

/**
 * ticket 926: the end of a chat that stopped with an error. Desktop critique: the reason was a grey 12 px line ("This chat stopped:
 * API Error: 529 {json}. Send a message to start it again.") with no action. Now: one plain line of what went wrong, the CLI's own words
 * (folded when long), and Retry (the last message again), Copy error and Diagnostics. `extra` keeps a caller's own action (another account).
 */
/**
 * A stop reason the composer answers with its own setup notice (a CLI missing, signed out or too old): it has the fix, so the
 * transcript does not repeat it. Keep in step with the chain in `Composer`.
 */
export function hasSetupNotice(reason: string): boolean {
  return reason === CLAUDE_CLI.notFoundMessage || reason === GROK_CLI.notFoundMessage || reason.includes(GROK_ERRORS.not_signed_in)
    || reason === CURSOR_CLI.notFoundMessage || reason.includes(CURSOR_CLI.signedOutLead)
    || (reason.includes(CURSOR_CLI.updateMarker) && cursorBuildIsOld(cursorVersionFromHint(reason))) || reason === GEMINI_CLI.notFoundMessage;
}

/** The end of the transcript of a chat that stopped with an error (one with messages; an empty one gets the start-failure screen). */
export function TranscriptStopError({ sessionId }: { sessionId: string }) {
  // ticket 1158: a chat in the error state always gets the card; when the host kept no text (lastError empty) it says the plain fallback.
  const reason = useIdx((s) => (s.sessions[sessionId]?.status === 'error' ? s.sessions[sessionId]?.lastError ?? '' : null));
  const hasMessages = useIdx((s) => (s.messages[sessionId]?.length ?? 0) > 0);
  // ticket 1753: the red Needs you mark is what Dismiss clears. `waiting` is that mark; once it is gone (here or from another place) the card folds.
  const actions = useActions();
  const waiting = useIdx((s) => { const x = s.sessions[sessionId]; return x !== undefined && x.status === 'error' && waitCauseOf(s, x) === 'error'; });
  const dismissedFor = useDismissedErrors((s) => s.bySession[sessionId]);
  const failed = reason !== null;
  const seenWaiting = useRef(false);
  useEffect(() => {
    const dd = useDismissedErrors.getState();
    if (!failed) { seenWaiting.current = false; dd.clear(sessionId); return; }
    if (waiting) seenWaiting.current = true;
    else if (seenWaiting.current) { seenWaiting.current = false; dd.mark(sessionId, reason ?? ''); }
  }, [failed, waiting, sessionId, reason]);
  // ticket 2003: a message that did not go already says why on its own bubble (Retry, Edit). The same words are not said twice; a reason
  // with its own fix (sign in, a refusal, a lost conversation, a command to copy) keeps its card.
  const saidByBubble = useIdx((s) => reason !== null && reason !== '' && (s.outgoing[sessionId] ?? []).some((o) => o.state === 'failed' && o.error === redactCliOutput(plainSendFailure(reason))
    && !(s.messages[sessionId] ?? EMPTY_MESSAGES).some((m) => (m.role === 'user' || m.role === 'assistant') && m.ts > o.at)));
  const refusal = useIdx((s) => s.sessions[sessionId]?.lastStop?.kind === 'refusal');
  const [reopened, setReopened] = useState(false);
  if (reason === null || !hasMessages || (reason !== '' && hasSetupNotice(reason))) return null;
  // ticket 1328: a usage limit is said once in the transcript (the Stopped line) and acted on in the banner above the message box. No red card, no Retry.
  if (isLimitText(reason)) return null;
  if (saidByBubble && !refusal && !SIGN_IN_STOP.pattern.test(reason) && !SIGN_IN_SWITCH.refused.test(reason) && !STOP_ERROR.conversationGonePattern.test(reason) && !describeStopError(reason).command) return null;
  if (dismissedFor === reason && !reopened) return <DismissedNote sessionId={sessionId} onShow={() => setReopened(true)} />;
  // ticket 68: a usage limit offers another account, by hand only.
  return <StopErrorCard sessionId={sessionId} message={reason} extra={reason === GEMINI_ERRORS.quota ? <ContinueWithAccount sessionId={sessionId} /> : undefined} onDismiss={waiting ? () => void actions.dismissAttention(sessionId) : undefined} />;
}

/**
 * ticket 1899: after a turn that already ran a tool or wrote text, Continue carries on from there and "Send again" (the whole message, from the
 * start) is the second button. Otherwise Retry, as before. `lastPromptId` is the message that started the turn, not a later "Continue".
 */
export function useTurn(sessionId: string): { lastPromptId: string | null; worked: boolean } {
  const lastPromptId = useIdx((s) => { const m = s.messages[sessionId] ?? EMPTY_MESSAGES; return (turnPrompt(m) ?? m.findLast((x) => x.role === 'user'))?.id ?? null; });
  const worked = useIdx((s) => turnDidWork(s.messages[sessionId] ?? EMPTY_MESSAGES));
  return { lastPromptId, worked };
}

export function ContinueButton({ sessionId, variant }: { sessionId: string; variant: 'primary' | 'ghost' }) {
  const sa = useSessionActions();
  const [busy, setBusy] = useState(false);
  return (
    <Tooltip label={INTERRUPT.copy.continueHint}><Button size="sm" variant={variant} data-testid="stop-continue" disabled={busy} aria-busy={busy} onClick={() => { setBusy(true); void sa.continueTurn(sessionId).finally(() => setBusy(false)); }}>{INTERRUPT.copy.continue}</Button></Tooltip>
  );
}

/** ticket 1899: the host will carry on by itself after a passing error: how long is left, and Cancel. */
function CarryOnCountdown({ sessionId }: { sessionId: string }) {
  const at = useIdx((s) => s.retryAt[sessionId]);
  if (at === undefined) return null;
  return <Countdown sessionId={sessionId} at={at} />;
}

function Countdown({ sessionId, at }: { sessionId: string; at: number }) {
  const client = useClient();
  const now = useNow(1_000);
  return (
    <p data-testid="stop-carry-on" className="mt-2 flex flex-wrap items-center gap-2 type-meta text-muted-foreground tabular-nums">
      {PASSING_RETRY.copy.waiting(formatDuration(Math.max(0, at - now)))}
      <Button size="sm" variant="ghost" onClick={() => void client.call('passingRetry.cancel', { sessionId }).catch(() => toast({ title: PASSING_RETRY.copy.cancelFailed, tone: 'error' }))}>{PASSING_RETRY.copy.cancel}</Button>
    </p>
  );
}

/** ticket 1753: the card after Dismiss: one quiet line. Retry stays one click away; Show brings the card back. Nothing was deleted. */
function DismissedNote({ sessionId, onShow }: { sessionId: string; onShow(): void }) {
  const { lastPromptId, worked } = useTurn(sessionId);
  const { retry, busy } = useRetry(sessionId, lastPromptId);
  return (
    <div data-testid="session-stopped-dismissed" data-stop-card={sessionId} className="transcript-card flex flex-wrap items-center gap-2 px-4 py-2 text-sm text-muted-foreground">
      <span>{STOP_ERROR.dismissedNote}</span>
      {worked ? <ContinueButton sessionId={sessionId} variant="ghost" /> : null}
      <Button size="sm" variant="ghost" data-testid="stop-retry" disabled={busy} aria-busy={busy} onClick={retry}><RotateCw aria-hidden />{worked ? STOP_ERROR.sendAgain : lastPromptId ? STOP_ERROR.retry : STOP_ERROR.restart}</Button>
      <Button size="sm" variant="ghost" onClick={onShow}>{STOP_ERROR.showAgain}</Button>
    </div>
  );
}


export type SignInCheck = 'checking' | 'signed-in' | 'signed-out' | 'unknown';

/**
 * ticket 1743: the CLI's "not logged in" is often passing (the account is still signed in a moment later). Before the card repeats it, it
 * asks the chat's own account once (`account.status`, the CLI's own read-only status call). Only a clear "not signed in" says signed out;
 * a slow or failed check says it could not check, never signed out.
 */
export function useSignInCheck(profileId: string | undefined, active: boolean, message: string): SignInCheck | null {
  const client = useClient();
  const signedAgain = useIdx((st) => st.claudeCheckNonce);
  // ticket 1995: this account's sign-in (or sign-out) finished, so the card looks again by itself.
  const signInEnded = useSignIn((s) => (profileId ? s.byAccount[profileId]?.endedAt : undefined));
  const [state, setState] = useState<SignInCheck | null>(active ? 'checking' : null);
  useEffect(() => {
    if (!active || !profileId) { setState(active ? 'unknown' : null); return; }
    let live = true;
    setState('checking');
    client.call('account.status', { id: profileId, patient: true }).then(
      (st) => { if (live) setState(st.state === 'signed-in' ? 'signed-in' : st.state === 'not-signed-in' || st.state === 'expired' ? 'signed-out' : 'unknown'); },
      () => { if (live) setState('unknown'); },
    );
    return () => { live = false; };
  }, [client, profileId, active, message, signedAgain, signInEnded]);
  useCatchUp('sign-in-check', async () => {
    if (!active || !profileId) return;
    const st = await client.call('account.status', { id: profileId, patient: true });
    setState(st.state === 'signed-in' ? 'signed-in' : st.state === 'not-signed-in' || st.state === 'expired' ? 'signed-out' : 'unknown');
  });
  return state;
}

/**
 * Ticket 1774: Retry sends once per click. The button stays busy (disabled) until that send is settled, so a burst of clicks is one
 * resend, never several copies queued behind each other.
 */
export function useRetry(sessionId: string, lastPromptId: string | null): { retry(): void; busy: boolean } {
  const actions = useActions();
  const sa = useSessionActions();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const retry = () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    const sent: Promise<unknown> = lastPromptId ? sa.retryPrompt(sessionId, lastPromptId) : actions.retrySession();
    void sent.catch(() => undefined).finally(() => { busyRef.current = false; setBusy(false); });
  };
  return { retry, busy };
}

export function StopErrorCard({ sessionId, message, extra, onDismiss }: { sessionId: string; message: string; extra?: ReactNode; /** ticket 1753: given only while the chat waits on you for this error: Dismiss clears that mark. */ onDismiss?: (() => void) | undefined }) {
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  const turn = useTurn(sessionId);
  const { lastPromptId } = turn;
  // ticket 1688: an account that sends its requests through a gateway names it when the connection fails.
  const gatewayHost = useIdx((st) => {
    const g = st.profiles.find((p) => p.id === st.sessions[sessionId]?.profileId)?.config?.gatewayUrl;
    if (!g) return undefined;
    try { return new URL(g).host; } catch { return undefined; }
  });
  const profileId = useIdx((st) => st.sessions[sessionId]?.profileId);
  const accountName = useIdx((st) => st.profiles.find((p) => p.id === st.sessions[sessionId]?.profileId)?.label) ?? SIGN_IN_STOP.copy.thisAccount;
  // Ticket 1750: ONE kind per card. A refusal is named by the driver (`lastStop`), never read from the words; the other kinds read the text
  // only when no stop was named, and only the first that matches counts. A model name or any sentence inside the text cannot change the kind.
  const stop = useIdx((st) => st.sessions[sessionId]?.lastStop);
  const refused = stop?.kind === 'refusal';
  const worked = turn.worked && !refused; // a refusal keeps Retry and its own buttons
  const goneText = STOP_ERROR.conversationGonePattern.test(message);
  const signInText = SIGN_IN_STOP.pattern.test(message);
  const otherSignIn = SIGN_IN_SWITCH.refused.test(message);
  const kind: 'refusal' | 'othersignin' | 'gone' | 'signin' | 'plain' = refused ? 'refusal' : otherSignIn ? 'othersignin' : goneText ? 'gone' : signInText ? 'signin' : 'plain';
  const signIn = useSignInCheck(profileId, kind === 'signin', message);
  const [asked, setAsked] = useState(false);
  // ticket 1958: the card signs in itself; Settings only when the chat's account is gone.
  const signInHere = () => {
    if (!profileId) { actions.openSettings('profiles'); return; }
    setAsked(true);
    void actions.signInAccount(profileId);
  };
  const described = withPlainFailure(message, describeStopError(message, { gatewayHost }), STOP_ERROR.fallback);
  const command = kind === 'plain' ? described.command : null;
  // The agent's own words stay behind Details when the card says the checked answer instead.
  const detail = signIn !== null || kind === 'othersignin' ? message : described.detail;
  const reason = kind === 'othersignin' ? `${SIGN_IN_SWITCH.title}. ${SIGN_IN_SWITCH.reason}`
    : signIn === null ? described.reason
    : signIn === 'checking' ? SIGN_IN_STOP.copy.checking(accountName)
    : signIn === 'signed-in' ? (asked ? SIGN_IN_STOP.copy.signedInNow(accountName) : SIGN_IN_STOP.copy.stillSignedIn(accountName))
    : signIn === 'signed-out' ? SIGN_IN_STOP.copy.signedOut(accountName)
    : SIGN_IN_STOP.copy.couldNotCheck(accountName);
  // ticket 2047: where the reason only says that it stopped, the agent's own first error line stands under it. The rest stays behind Details.
  const said = kind === 'plain' && (reason === STOP_ERROR.fallback || reason === PLAIN_FAILURE.crashed) ? errorLineOf(message) : '';
  const retryable = !refused && stopIsRetryable(message);
  const [continuing, setContinuing] = useState(false);
  const continueHere = () => { setContinuing(true); void actions.continueOnSignIn(sessionId).finally(() => setContinuing(false)); };
  // The same model usually refuses again: the card's first action is this chat's own model list, and the model picked there gets the message once.
  const other = useOtherModel(sessionId, turn);
  const tooLong = openCodeFailureOf(message)?.kind === 'too-long';
  const alone = other.why !== null && other.unsent; // Continue and Retry would act on an older message
  const [open, setOpen] = useState(false);
  // ticket 1183 (UX-55): when the CLI no longer has the conversation Retry fails the same way, so the card's one primary action is a fresh start with notes.
  const gone = kind === 'gone';
  const { retry, busy } = useRetry(sessionId, lastPromptId);
  const retryHint = lastPromptId ? STOP_ERROR.retryHint : STOP_ERROR.restartHint;
  const retryWord = worked ? STOP_ERROR.sendAgain : lastPromptId ? STOP_ERROR.retry : STOP_ERROR.restart;
  return (
    <div role="alert" data-testid="session-stopped" data-stop-card={sessionId} data-stop-kind={retryable ? 'stopped' : 'failed'} className="transcript-card border-border bg-card p-4 text-sm text-foreground">
      <div className="flex items-start gap-2">
        {retryable
          ? <StatusGlyph kind="idle" hollow label={STOP_ERROR.title} />
          : <CircleAlert aria-hidden className="mt-0.5 size-icon shrink-0 text-danger-text" />}
        <div className="min-w-0 flex-1">
          {/* R2-14: a title and the reason under it; the red is the icon alone (no rail). */}
          {/* ticket 1183: said once. A reason that starts with the title ("The agent stopped before it answered.") is the title line itself. */}
          <p data-testid="stop-reason" className="type-read text-foreground-strong">{refused ? message : reason}</p>
          {said && said !== reason ? <p data-testid="stop-first-line" className="mt-1 type-ui wrap-anywhere text-muted-foreground">{said}</p> : null}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {kind === 'othersignin' ? (
              <Tooltip label={SIGN_IN_SWITCH.hint}><Button size="sm" variant="primary" data-testid="stop-continue-sign-in" disabled={continuing} aria-busy={continuing} onClick={continueHere}>{SIGN_IN_SWITCH.button}</Button></Tooltip>
            ) : gone ? (
              <Tooltip label={STOP_ERROR.startFreshHint}><Button size="sm" variant="primary" onClick={() => void startFreshWithNotes(client, actions, store, sessionId)}>{STOP_ERROR.startFresh}</Button></Tooltip>
            ) : signIn === 'signed-out' ? (
              <>
                <Button size="sm" variant="primary" data-testid="stop-sign-in" onClick={signInHere}>{SIGN_IN_STOP.copy.signIn}</Button>
                {worked ? <ContinueButton sessionId={sessionId} variant="ghost" /> : null}
                <Tooltip label={retryHint}><Button size="sm" variant="secondary" data-testid="stop-retry" disabled={busy} aria-busy={busy} aria-description={retryHint} onClick={retry}>
                  <RotateCw aria-hidden />{retryWord}
                </Button></Tooltip>
              </>
            ) : command ? (
              <Button size="sm" variant="primary" onClick={() => void copyText(command, STOP_ERROR.copyCommand)}><Copy aria-hidden />{STOP_ERROR.copyCommand}</Button>
            ) : (
              <>
                {other.why ? <Tooltip label={other.carriesOn ? REFUSAL.chooseModelHintWorked : REFUSAL.chooseModelHint}><Button size="sm" variant="primary" data-testid="refusal-choose-model" onClick={other.open}>{REFUSAL.chooseModel}</Button></Tooltip> : null}
                {worked && !alone ? <ContinueButton sessionId={sessionId} variant={other.why ? 'ghost' : 'primary'} /> : null}
                {alone ? null : <Tooltip label={retryHint}><Button size="sm" variant={other.why ? 'quiet' : worked ? 'secondary' : 'primary'} data-testid="stop-retry" disabled={busy} aria-busy={busy} aria-description={retryHint} onClick={retry}>
                  <RotateCw aria-hidden />{retryWord}
                </Button></Tooltip>}
              </>
            )}
            {signIn === 'unknown' ? <Button size="sm" variant="quiet" onClick={() => actions.openSettings('profiles')}>{SIGN_IN_STOP.copy.openAccounts}</Button> : null}
            {tooLong ? <Tooltip label={STOP_ERROR.startFreshHint}><Button size="sm" variant="secondary" data-testid="too-long-continue-new" onClick={() => void startFreshWithNotes(client, actions, store, sessionId)}>{REFUSAL.continueNew}</Button></Tooltip> : null}
            {refused ? <Tooltip label={REFUSAL.continueNewHint}><Button size="sm" variant="secondary" data-testid="refusal-continue-new" aria-description={REFUSAL.continueNewHint} onClick={() => void startFreshWithNotes(client, actions, store, sessionId)}>{REFUSAL.continueNew}</Button></Tooltip> : null}
            {extra}
            <Button size="sm" variant="quiet" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? STOP_ERROR.hideDetail : STOP_ERROR.details}</Button>
          </div>
          <CarryOnCountdown sessionId={sessionId} />
          {open ? (
            <div className="mt-3 flex flex-col gap-2">
              {refused ? (
                <pre data-testid="stop-detail" className="max-h-tray-list-max overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-well px-3 py-2 type-code text-well-foreground">{[REFUSAL.stopReason, stop?.model ? REFUSAL.modelLine(stop.model) : null, message].filter(Boolean).join('\n')}</pre>
              ) : (detail ?? message.trim()) !== '' ? (
                <pre data-testid="stop-detail" className="max-h-tray-list-max overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-well px-3 py-2 type-code text-well-foreground">{detail ?? message}</pre>
              ) : null}
              <div className="flex flex-wrap items-center gap-2">
                {message.trim() !== '' ? <Button size="sm" variant="ghost" onClick={() => void copyText(message, STOP_ERROR.copyWhat)}><Copy aria-hidden />{STOP_ERROR.copy}</Button> : null}
                <Tooltip label={STOP_ERROR.logHint}><Button size="sm" look="text" variant="quiet" data-testid="stop-log-link" onClick={() => actions.openSettings('diagnostics')}><FileText aria-hidden />{STOP_ERROR.log}</Button></Tooltip>
              </div>
            </div>
          ) : null}
        </div>
        {/* ticket 1899: Dismiss is the card's corner ×, not a fifth button in the row. */}
        {onDismiss ? <Tooltip label={STOP_ERROR.dismissHint}><IconButton label={STOP_ERROR.dismiss} size="xs" variant="quiet" className="-mr-1 -mt-0.5 shrink-0" data-testid="stop-dismiss" onClick={onDismiss}><X /></IconButton></Tooltip> : null}
      </div>
    </div>
  );
}
