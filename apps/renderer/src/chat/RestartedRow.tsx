import { RESTART_RESUME } from '#config';
import { useState } from 'react';
import { useIdx } from '../store/context';
import { useSessionActions } from '../store/sessionActions';
import { Button } from '../ui';
import type { Message } from '../host/rpc';

/** Messages that carry state, not conversation: they do not count as "something came after the restart". */
const isQuietMessage = (m: Message) => m.parts.length > 0 && m.parts.every((p) => ['context', 'task', 'worked', 'usage', 'files_changed'].includes(p.type));

/**
 * ticket 422: a turn cut off by a restart: one quiet row ("Interrupted by restart"), the same calm shape as "Stopped by you". Everything the
 * turn did stays above it. While the chat still carries the host's mark and nothing came after the row, one click sends the restart note
 * (Continue). While a request of the chat is still open the row has no Continue: that request is asked again on its own card.
 */
export function RestartedRow({ sessionId, messageId, title, detail }: { sessionId: string; messageId: string; title?: string | undefined; detail?: string | undefined }) {
  const sa = useSessionActions();
  const [busy, setBusy] = useState(false);
  const mark = useIdx((s) => s.sessions[sessionId]?.restartInterrupt);
  // Ticket 1384: the chat's agent is not installed on this Mac now (the host marks the account), so it was not carried on.
  const agentGone = useIdx((s) => { const id = s.sessions[sessionId]?.profileId; return s.profiles.find((p) => p.id === id)?.available === false; });
  const open = useIdx((s) => (s.permissions[sessionId] ?? []).some((p) => p.resolvedAs === undefined));
  const latest = useIdx((s) => {
    if (s.sessions[sessionId]?.status === 'working') return false;
    const ms = s.messages[sessionId] ?? [];
    for (let i = ms.length - 1; i >= 0; i--) {
      const m = ms[i]!;
      if (isQuietMessage(m) || m.paused !== undefined) continue; // ticket 1899: a message that waited and never went (paused under the row) is not something that came after
      return m.id === messageId;
    }
    return false;
  });
  // A request still open is answered on its own card; once it is closed (the resume ended it) there is nothing to answer and Continue carries on.
  const canContinue = latest && !open;
  const run = (go: () => Promise<unknown>) => { setBusy(true); void go().finally(() => setBusy(false)); };
  // The open card already says Resume. A second "Interrupted by restart" above it is the same fact twice.
  if (open) return null;
  // Ticket 1382: where the chat carried on, the same row reads "Continued after restart" (by itself, or because you pressed Continue).
  if (title === RESTART_RESUME.copy.continuedRow) {
    return (
      <div data-notice="restarted" data-state="continued" className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
        <span aria-hidden className="h-px w-6 shrink-0 bg-border" />
        <p className="min-w-0">{RESTART_RESUME.copy.continuedRow}{detail ? `. ${detail}` : ''}</p>
        <span aria-hidden className="h-px min-w-6 flex-1 bg-border" />
      </div>
    );
  }
  // The waiting copy already began with the row title, so the line read "Interrupted by restart · Interrupted by restart".
  // While the request is on the card under this row, the long sentence only repeats the card.
  const rest = (detail ?? RESTART_RESUME.copy.rowDetail).replace(new RegExp(`^${RESTART_RESUME.copy.row}\\s*·\\s*`), '');
  return (
    <div data-notice="restarted" className="flex flex-col items-start gap-2 text-sm text-muted-foreground">
      <p className="min-w-0">{RESTART_RESUME.copy.row}{rest ? `. ${rest}` : ''}</p>
      {mark?.held ? <p data-held={mark.held} className="min-w-0 text-foreground/80">{RESTART_RESUME.copy.held[mark.held]}</p>
        : mark?.was === 'working' && agentGone ? <p data-held="agent-gone" className="min-w-0 text-foreground/80">{RESTART_RESUME.copy.agentGone}</p>
        : mark?.was === 'working' && latest && !mark.endless ? <p data-carrying-on className="min-w-0 text-foreground/80">{RESTART_RESUME.copy.carryingOn}</p> : null}
      {latest && mark && canContinue ? (
        <span className="flex items-center gap-2">
          <Button size="sm" variant="primary" disabled={busy} data-action="continue-restart" onClick={() => run(() => sa.continueAfterRestart(sessionId))}>{RESTART_RESUME.copy.continue}</Button>
          <Button size="sm" variant="quiet" disabled={busy} data-action="dismiss-restart" onClick={() => run(() => sa.dismissRestart(sessionId))}>{RESTART_RESUME.copy.dismiss}</Button>
        </span>
      ) : null}
    </div>
  );
}
