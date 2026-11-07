import { INTERRUPT } from '#config';
import { CircleStop } from 'lucide-react';
import { useRef, useState } from 'react';
import { useIdx } from '../store/context';
import { useSessionActions } from '../store/sessionActions';
import { Button } from '../ui';
import type { Message } from '../host/rpc';

/** Messages that carry state, not conversation: they do not count as "something came after the stop". */
const isQuietMessage = (m: Message) => m.parts.length > 0 && m.parts.every((p) => (INTERRUPT.quietParts as readonly string[]).includes(p.type));

/**
 * ticket 221: a turn the user stopped: one quiet row ("Stopped by you"), never the CLI's raw "[Request interrupted by user]".
 * Everything the turn did stays above it. While nothing came after the stop, one click carries on (Continue, in the same
 * session) or sends the last prompt again (Retry).
 */
export function StoppedRow({ sessionId, messageId }: { sessionId: string; messageId: string }) {
  const sa = useSessionActions();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const state = useIdx((s) => {
    if (s.sessions[sessionId]?.status === 'working') return null;
    const ms = s.messages[sessionId] ?? [];
    for (let i = ms.length - 1; i >= 0; i--) {
      const m = ms[i]!;
      if (isQuietMessage(m)) continue;
      if (m.id !== messageId) return null;
      for (let j = i - 1; j >= 0; j--) if (ms[j]!.role === 'user' && !ms[j]!.queued && !ms[j]!.parts.some((p) => p.type === 'tool_result')) return ms[j]!.id;
      return '';
    }
    return null;
  });
  const run = (go: () => Promise<boolean>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    void go().finally(() => { busyRef.current = false; setBusy(false); });
  };
  return (
    <div role={state !== null ? 'status' : undefined} data-notice="stopped" className="group flex min-w-0 items-start gap-2 text-xs text-muted-foreground">
      <CircleStop aria-hidden className="mt-1 size-icon-sm shrink-0" />
      <div className="flex min-w-0 flex-col gap-0.5">
        <div className="flex min-h-control-xs flex-wrap items-center gap-x-2">
          <span>{INTERRUPT.copy.stoppedRow}</span>
          {state !== null ? (
            <span className="relative flex items-center gap-1">
              <Button size="xs" variant="ghost" disabled={busy} data-action="continue" className="font-semibold text-foreground" onClick={() => run(() => sa.continueTurn(sessionId))}>{INTERRUPT.copy.continue}</Button>
              {state !== '' ? <Button size="xs" variant="ghost-muted" disabled={busy} data-action="retry" className="absolute h-px w-px overflow-hidden p-0 group-hover:static group-hover:h-auto group-hover:w-auto group-hover:p-2 group-focus-within:static group-focus-within:h-auto group-focus-within:w-auto group-focus-within:p-2" onClick={() => run(() => sa.retryPrompt(sessionId, state))}>{INTERRUPT.copy.retry}</Button> : null}
            </span>
          ) : null}
        </div>
        <span className="text-subtle-foreground">{INTERRUPT.copy.stoppedDetail}</span>
      </div>
    </div>
  );
}
