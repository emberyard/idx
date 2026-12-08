import { CircleAlert, Copy, FileText, RotateCw } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { CLAUDE_CLI, CURSOR_CLI, cursorBuildIsOld, cursorVersionFromHint, describeStopError, stopIsRetryable, GEMINI_CLI, GEMINI_ERRORS, GROK_CLI, GROK_ERRORS, STOP_ERROR } from '#config';
import { ContinueWithAccount } from '../accounts/ContinueWithAccount';
import { isLimitText } from '../accounts/limitText';
import { copyText } from '../lib/clipboard';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { startFreshWithNotes } from './RecapCard';
import { EMPTY_MESSAGES } from '../store/store';
import { useSessionActions } from '../store/sessionActions';
import { Button, StatusGlyph, Tooltip } from '../ui';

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
  if (reason === null || !hasMessages || (reason !== '' && hasSetupNotice(reason))) return null;
  // ticket 1328: a usage limit is said once in the transcript (the Stopped line) and acted on in the banner above the message box. No red card, no Retry.
  if (isLimitText(reason)) return null;
  // ticket 68: a usage limit offers another account, by hand only.
  return <StopErrorCard sessionId={sessionId} message={reason} extra={reason === GEMINI_ERRORS.quota ? <ContinueWithAccount sessionId={sessionId} /> : undefined} />;
}

export function StopErrorCard({ sessionId, message, extra }: { sessionId: string; message: string; extra?: ReactNode }) {
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  const sa = useSessionActions();
  const lastPromptId = useIdx((s) => (s.messages[sessionId] ?? EMPTY_MESSAGES).findLast((m) => m.role === 'user')?.id ?? null);
  // ticket 1688: an account that sends its requests through a gateway names it when the connection fails.
  const gatewayHost = useIdx((st) => {
    const g = st.profiles.find((p) => p.id === st.sessions[sessionId]?.profileId)?.config?.gatewayUrl;
    if (!g) return undefined;
    try { return new URL(g).host; } catch { return undefined; }
  });
  const { reason, detail, command } = describeStopError(message, { gatewayHost });
  const retryable = stopIsRetryable(message);
  const [open, setOpen] = useState(false);
  // ticket 1183 (UX-55): when the CLI no longer has the conversation Retry fails the same way, so the card's one primary action is a fresh start with notes.
  const gone = STOP_ERROR.conversationGonePattern.test(message);
  const retry = () => { if (lastPromptId) void sa.retryPrompt(sessionId, lastPromptId); else void actions.retrySession(); };
  const retryHint = lastPromptId ? STOP_ERROR.retryHint : STOP_ERROR.restartHint;
  return (
    <div role="alert" data-testid="session-stopped" data-stop-card={sessionId} data-stop-kind={retryable ? 'stopped' : 'failed'} className="transcript-card border-border bg-card p-4 text-sm text-foreground">
      <div className="flex items-start gap-2">
        {retryable
          ? <StatusGlyph kind="idle" hollow label={STOP_ERROR.title} />
          : <CircleAlert aria-hidden className="mt-0.5 size-icon shrink-0 text-danger-text" />}
        <div className="min-w-0 flex-1">
          {/* R2-14: a title and the reason under it; the red is the icon alone (no rail). */}
          {/* ticket 1183: said once. A reason that starts with the title ("The agent stopped before it answered.") is the title line itself. */}
          <p data-testid="stop-reason" className="card-title">{reason}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {gone ? (
              <Tooltip label={STOP_ERROR.startFreshHint}><Button size="sm" variant="primary" onClick={() => void startFreshWithNotes(client, actions, store, sessionId)}>{STOP_ERROR.startFresh}</Button></Tooltip>
            ) : command ? (
              <Button size="sm" variant="primary" onClick={() => void copyText(command, STOP_ERROR.copyCommand)}><Copy aria-hidden />{STOP_ERROR.copyCommand}</Button>
            ) : (
              <Tooltip label={retryHint}><Button size="sm" variant="primary" aria-description={retryHint} onClick={retry}>
                <RotateCw aria-hidden />{lastPromptId ? STOP_ERROR.retry : STOP_ERROR.restart}
              </Button></Tooltip>
            )}
            <Button size="sm" variant="quiet" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? STOP_ERROR.hideDetail : STOP_ERROR.details}</Button>
            {extra}
          </div>
          {open ? (
            <div className="mt-3 flex flex-col gap-2">
              {detail !== null ? (
                <pre data-testid="stop-detail" className="max-h-tray-list-max overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-well px-3 py-2 type-code text-well-foreground">{detail}</pre>
              ) : null}
              <div className="flex flex-wrap items-center gap-2">
                {message.trim() !== '' ? <Button size="sm" variant="ghost" onClick={() => void copyText(message, STOP_ERROR.copyWhat)}><Copy aria-hidden />{STOP_ERROR.copy}</Button> : null}
                <Tooltip label={STOP_ERROR.logHint}><Button size="sm" variant="ghost" onClick={() => actions.openSettings('diagnostics')}><FileText aria-hidden />{STOP_ERROR.log}</Button></Tooltip>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
