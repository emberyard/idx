import { RotateCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { HISTORY, NO_ANSWER } from '#config';
import { useClient, useIdx } from '../store/context';
import { useSessionActions } from '../store/sessionActions';
import { EMPTY_MESSAGES } from '../store/store';
import { Button, StatusGlyph, StopConfirm, Tooltip, useStopConfirm } from '../ui';
import { useBackgroundCount } from './backgroundCount';
import { noAnswerOf, workGoingOn } from './noAnswer';

/**
 * ticket 1642: the last message got no output from the CLI (it ended with nothing, or the agent is silent past `NO_ANSWER.silentMs`).
 * One plain line with Retry, at the end of the chat, never a silent gap. Retry stops a still-running turn first, then sends the message again.
 */
export function NoAnswerCard({ sessionId }: { sessionId: string }) {
  const messages = useIdx((s) => s.messages[sessionId] ?? EMPTY_MESSAGES);
  const status = useIdx((s) => s.sessions[sessionId]?.status ?? 'idle');
  const held = useIdx((s) => s.sessions[sessionId]?.restartInterrupt != null);
  // A copy still on its way or marked Not sent has its own line and Retry.
  const outgoing = useIdx((s) => (s.outgoing[sessionId]?.length ?? 0) > 0);
  // Ticket 1797: programs the chat started and work left running count as activity, the same count the live line and Details read.
  const behind = useBackgroundCount(sessionId).running > 0;
  // Ticket 1869: the chat says it is compacting or retrying: that is work going on, and Retry would cut it off.
  const activity = useIdx((s) => s.activity[sessionId]?.kind);
  const atWork = behind || activity === 'compacting' || activity === 'retry';
  const sa = useSessionActions();
  const client = useClient();
  const confirm = useStopConfirm();
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const found = held || outgoing ? null : noAnswerOf(messages, status, now, atWork);
  const last = messages.at(-1);
  // Re-read the clock while a message is waiting for its answer (or its silence limit), and not otherwise.
  const waiting = !held && last !== undefined && messages.some((m) => m.role === 'user');
  useEffect(() => {
    setNow(Date.now());
    if (!waiting) return;
    const t = window.setInterval(() => setNow(Date.now()), NO_ANSWER.tickMs);
    return () => window.clearInterval(t);
  }, [waiting, messages, status]);
  if (!found) return null;
  // ticket 1870: stopping is silent only while the Mac, asked now, has no step running for this chat; otherwise (or if it cannot say) ask first.
  const stepRunning = async () => client.call('session.messages', { sessionId, limit: HISTORY.pageSize }).then((r) => workGoingOn(r.messages), () => true);
  const retry = async (confirmed = false) => {
    setBusy(true);
    try {
      if (status === 'working' && !confirmed && (behind || (await stepRunning()))) { confirm.ask(); return; }
      if (status === 'working') await sa.stopTurn(sessionId);
      await sa.retryPrompt(sessionId, found.promptId);
    } finally { setBusy(false); }
  };
  return (
    <div data-testid="no-answer" data-no-answer={found.kind} className="transcript-card flex items-center gap-2 border-border bg-card p-3 text-sm text-foreground">
      <StatusGlyph kind="idle" hollow label={NO_ANSWER.copy[found.kind]} />
      <p className="min-w-0 flex-1">{NO_ANSWER.copy[found.kind]}</p>
      {confirm.asking ? (
        <StopConfirm destructive initialFocus="cancel" question={NO_ANSWER.copy.confirmStop} onCancel={confirm.close} onConfirm={() => { confirm.close(); void retry(true); }} />
      ) : (
        <Tooltip label={NO_ANSWER.copy.retryHint}>
          <Button ref={confirm.trigger} size="sm" variant="primary" disabled={busy} data-no-answer-retry onClick={() => void retry()}>
            <RotateCw aria-hidden />{busy ? NO_ANSWER.copy.working : NO_ANSWER.copy.retry}
          </Button>
        </Tooltip>
      )}
    </div>
  );
}
