import { Copy, LifeBuoy, RotateCw } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { CLAUDE_CLI, CURSOR_CLI, cursorBuildIsOld, cursorVersionFromHint, describeStopError, GEMINI_CLI, GEMINI_ERRORS, GROK_CLI, GROK_ERRORS, STOP_ERROR } from '#config';
import { ContinueWithAccount } from '../accounts/ContinueWithAccount';
import { copyText } from '../lib/clipboard';
import { useActions, useIdx } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import { useSessionActions } from '../store/sessionActions';
import { Button } from '../ui';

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
  const reason = useIdx((s) => (s.sessions[sessionId]?.status === 'error' ? s.sessions[sessionId]?.lastError ?? null : null));
  const hasMessages = useIdx((s) => (s.messages[sessionId]?.length ?? 0) > 0);
  if (!reason || !hasMessages || hasSetupNotice(reason)) return null;
  // ticket 68: a usage limit offers another account, by hand only.
  return <StopErrorCard sessionId={sessionId} message={reason} extra={reason === GEMINI_ERRORS.quota ? <ContinueWithAccount sessionId={sessionId} /> : undefined} />;
}

export function StopErrorCard({ sessionId, message, extra }: { sessionId: string; message: string; extra?: ReactNode }) {
  const actions = useActions();
  const sa = useSessionActions();
  const lastPromptId = useIdx((s) => (s.messages[sessionId] ?? EMPTY_MESSAGES).findLast((m) => m.role === 'user')?.id ?? null);
  const { reason, detail } = describeStopError(message);
  const long = detail !== null;
  const [open, setOpen] = useState(false);
  const retry = () => { if (lastPromptId) void sa.retryPrompt(sessionId, lastPromptId); else void actions.retrySession(); };
  return (
    <div role="alert" data-testid="session-stopped" className="group/stop transcript-card relative border-border bg-card py-2.5 pr-3 pl-4 text-sm text-foreground">
      <span aria-hidden data-accent-rail className="pointer-events-none absolute inset-y-0 left-0 w-1 bg-attn-error" />
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="sr-only">{STOP_ERROR.title}</p>
          <p data-testid="stop-reason" className="font-medium">{reason}</p>
          {detail !== null && (!long || open) ? (
            <pre data-testid="stop-detail" className="mt-1.5 whitespace-pre-wrap break-words rounded-md bg-well px-2 py-1.5 font-mono text-xs text-well-foreground">{detail}</pre>
          ) : null}
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <Button size="sm" variant="primary" title={lastPromptId ? STOP_ERROR.retryHint : STOP_ERROR.restartHint} onClick={retry}>
              <RotateCw aria-hidden />{lastPromptId ? STOP_ERROR.retry : STOP_ERROR.restart}
            </Button>
            <span className="inline-flex flex-wrap items-center gap-1.5 opacity-0 transition-quick group-hover/stop:opacity-100 group-focus-within/stop:opacity-100">
              <Button size="sm" variant="ghost" onClick={() => void copyText(message, STOP_ERROR.copyWhat)}><Copy aria-hidden />{STOP_ERROR.copy}</Button>
              <Button size="sm" variant="ghost" title={STOP_ERROR.logHint} onClick={() => actions.openSettings('diagnostics')}><LifeBuoy aria-hidden />{STOP_ERROR.log}</Button>
              {long ? (
                <Button size="sm" variant="ghost-muted" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? STOP_ERROR.hideDetail : STOP_ERROR.showDetail}</Button>
              ) : null}
            </span>
            {extra}
          </div>
        </div>
      </div>
    </div>
  );
}
