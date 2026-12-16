import { UNACTED_TURN } from '#config';
import { useRef, useState } from 'react';
import { useIdx } from '../store/context';
import { useSessionActions } from '../store/sessionActions';
import { Button, Tooltip } from '../ui';

/**
 * ticket 1755: a turn the person typed that the agent did not act on (no work, an empty or stock reply). One calm line and Resend,
 * which sends the same message again as its own turn. No button while a turn runs.
 */
export function UnactedRow({ sessionId, promptId }: { sessionId: string; promptId: string }) {
  const sa = useSessionActions();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const idle = useIdx((s) => s.sessions[sessionId]?.status !== 'working');
  const resend = () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    void sa.retryPrompt(sessionId, promptId).finally(() => { busyRef.current = false; setBusy(false); });
  };
  return (
    <div data-testid="unacted-turn" aria-busy={busy || undefined} className="flex min-h-control-xs min-w-0 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
      <span>{UNACTED_TURN.copy.line}</span>
      {idle ? <Tooltip label={UNACTED_TURN.copy.resendHint}><Button size="sm" variant="ghost" disabled={busy} data-action="resend" className="font-medium text-foreground" onClick={resend}>{UNACTED_TURN.copy.resend}</Button></Tooltip> : null}
    </div>
  );
}
