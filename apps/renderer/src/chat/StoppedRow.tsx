import { INTERRUPT } from '#config';
import { useEffect, useRef, useState } from 'react';
import type { Message } from '../host/rpc';
import { useIdx } from '../store/context';
import { useSessionActions } from '../store/sessionActions';
import { Button, Tooltip } from '../ui';

/** Messages that carry state, not conversation: they do not count as "something came after the stop". */
const isQuietMessage = (m: Message) => m.parts.length > 0 && m.parts.every((p) => (INTERRUPT.quietParts as readonly string[]).includes(p.type));

/**
 * ticket 221: a turn the user stopped: one quiet row ("Stopped by you"), never the CLI's raw "[Request interrupted by user]".
 * Everything the turn did stays above it. While nothing came after the stop, one click carries on (Continue, in the same
 * session) or sends the last prompt again (Retry).
 */
export function StoppedRow({ sessionId, messageId, title }: { sessionId: string; messageId: string; title?: string | undefined }) {
  const sa = useSessionActions();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const state = useIdx((s) => {
    if (s.sessions[sessionId]?.status === 'working') return null;
    const ms = s.messages[sessionId] ?? [];
    for (let i = ms.length - 1; i >= 0; i--) {
      const m = ms[i]!;
      if (isQuietMessage(m) || m.paused !== undefined) continue; // ticket 1899: Stop pauses what was queued under this row; it never went, so it did not come after
      if (m.id !== messageId) return null;
      for (let j = i - 1; j >= 0; j--) if (ms[j]!.role === 'user' && !ms[j]!.queued && ms[j]!.paused === undefined && !ms[j]!.parts.some((p) => p.type === 'tool_result')) return ms[j]!.id;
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
  const live = state !== null;
  useEffect(() => {
    if (!live) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || !e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || e.isComposing || e.repeat) return;
      if (document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      run(() => sa.continueTurn(sessionId));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [live, sa, sessionId]);
  return (
    <div role={live ? 'status' : undefined} aria-busy={busy || undefined} data-notice="stopped" data-live={live ? '' : undefined} className="-mt-3 flex min-w-0 flex-col text-xs text-muted-foreground">
      <div className="flex min-h-control-xs flex-wrap items-center gap-x-2">
        <span>{title || INTERRUPT.copy.stoppedRow}</span>
        {live ? <Tooltip label={INTERRUPT.copy.continueHint}><Button size="sm" variant="ghost" disabled={busy} data-action="continue" aria-keyshortcuts="Alt+Enter" className="font-medium text-foreground" onClick={() => run(() => sa.continueTurn(sessionId))}>{INTERRUPT.copy.continue}</Button></Tooltip> : null}
        {state !== null && state !== '' ? <Tooltip label={INTERRUPT.copy.retry}><Button size="sm" variant="quiet" disabled={busy} data-action="retry" aria-label={INTERRUPT.copy.retry} className="text-subtle-foreground" onClick={() => run(() => sa.retryPrompt(sessionId, state))}>{INTERRUPT.copy.retryShort}</Button></Tooltip> : null}
      </div>
    </div>
  );
}
