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
export function RestartedRow({ sessionId, messageId, detail }: { sessionId: string; messageId: string; detail?: string | undefined }) {
  const sa = useSessionActions();
  const [busy, setBusy] = useState(false);
  const mark = useIdx((s) => s.sessions[sessionId]?.restartInterrupt);
  const open = useIdx((s) => (s.permissions[sessionId] ?? []).some((p) => p.resolvedAs === undefined));
  const latest = useIdx((s) => {
    if (s.sessions[sessionId]?.status === 'working') return false;
    const ms = s.messages[sessionId] ?? [];
    for (let i = ms.length - 1; i >= 0; i--) {
      const m = ms[i]!;
      if (isQuietMessage(m)) continue;
      return m.id === messageId;
    }
    return false;
  });
  // A request still open is answered on its own card; once it is closed (the resume ended it) there is nothing to answer and Continue carries on.
  const canContinue = latest && !open;
  const run = (go: () => Promise<unknown>) => { setBusy(true); void go().finally(() => setBusy(false)); };
  // The open card already says Resume. A second "Interrupted by restart" above it is the same fact twice.
  if (open) return null;
  // The waiting copy already began with the row title, so the line read "Interrupted by restart · Interrupted by restart".
  // While the request is on the card under this row, the long sentence only repeats the card.
  const rest = (detail ?? RESTART_RESUME.copy.rowDetail).replace(new RegExp(`^${RESTART_RESUME.copy.row}\\s*·\\s*`), '');
  return (
    <div data-notice="restarted" className="flex min-h-control-xs flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
      {/* ticket 926: Continue is a real button (it read as a faint link next to Dismiss). Title and detail are one run of text, so a wrap never starts a line with the "·". */}
      <span className="min-w-0 flex-1">{RESTART_RESUME.copy.row}{rest ? <span className="hidden sm:inline"> · {rest}</span> : null}</span>
      {latest && mark && canContinue ? (
        <span className="flex items-center gap-1">
          {canContinue ? <Button size="xs" variant="outline" disabled={busy} data-action="continue-restart" onClick={() => run(() => sa.continueAfterRestart(sessionId))}>{RESTART_RESUME.copy.continue}</Button> : null}
          <Button size="xs" variant="ghost-muted" disabled={busy} data-action="dismiss-restart" onClick={() => run(() => sa.dismissRestart(sessionId))}>{RESTART_RESUME.copy.dismiss}</Button>
        </span>
      ) : null}
    </div>
  );
}
