import { LIVE_STATUS, RENDERER } from '#config';
import { Square } from 'lucide-react';
import { useMemo } from 'react';
import { formatDuration } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useIdx } from '../store/context';
import { lastSignal } from '../store/liveSignal';
import { waitCauseOf } from '../store/needsYou';
import { useAskStop } from '../composer/useRequestStop';
import { EMPTY_MESSAGES, EMPTY_PERMISSIONS } from '../store/store';
import { Button, StatusGlyph } from '../ui';
import { useDetailLevelInForce, useFoldDefault } from './detailLevel';
import { followWorkDefault, useFollow } from './follow';
import { useFoldMemory } from '../store/foldMemory';
import { useFoldScope } from '../ui/Fold';
import { isToolApproval, liveStatus, liveStatusText, quietLevel, type LiveStatus, type LiveStatusInput } from './liveStatus';
import type { TimelineItem } from './timeline';

/**
 * ticket 347: the one live status line at the bottom of the thread. Present exactly while the chat's own state says something is going
 * on (see `liveStatus`), gone the moment it is not. ticket 755: the chat's duration is the header clock, so this line does not repeat it.
 * "Last output" age still ticks once a second. The words a screen reader hears change only when the step does. Detail level Summary drops the step's arguments; the dot
 * pulses only while the agent has said something lately (steady when it has been quiet, and always steady with reduced motion).
 */
function Line({ sessionId, input }: { sessionId: string; input: LiveStatusInput }) {
  const now = useNow(RENDERER.clockTickMs);
  const level = useDetailLevelInForce();
  const askStop = useAskStop();
  const s: LiveStatus | null = liveStatus({ ...input, now, lastSignalAt: lastSignal(sessionId) });
  // ticket 393: jobs left running are the Background work list's to show (names, clocks, progress); the line would only repeat it.
  // ticket 755: a wait is dropped by the parent, so this line is only a step that is still going.
  if (!s || s.kind === 'background') return null;
  const quiet = quietLevel(s);
  const text = liveStatusText(s, level, now, false);
  const spoken = liveStatusText(s, level, now, false);
  return (
    <div data-testid="live-status" data-kind={s.kind} data-quiet={quiet} className="flex min-h-control-sm min-w-0 items-center gap-2 text-xs text-muted-foreground">
      <StatusGlyph kind={s.kind === 'waiting-you' ? 'approval' : s.kind === 'reconnecting' ? 'idle' : 'working'} label={s.label} title={s.label} />
      <span aria-hidden data-live-text className="min-w-0 truncate tabular-nums text-foreground/90" title={text}>{text}</span>
      {quiet === 'age' && s.quietMs !== null ? <span aria-hidden data-live-age className="shrink-0 tabular-nums">{`· ${LIVE_STATUS.copy.lastOutput(formatDuration(s.quietMs))}`}</span> : null}
      {quiet === 'quiet' && s.quietMs !== null ? <span aria-hidden data-live-quiet className="shrink-0 tabular-nums text-foreground">{`· ${LIVE_STATUS.copy.quiet(formatDuration(s.quietMs))}`}</span> : null}
      <span role="status" aria-live="polite" className="sr-only">{quiet === 'quiet' && s.quietMs !== null ? `${spoken}. ${LIVE_STATUS.copy.quiet(formatDuration(s.quietMs))}` : spoken}</span>
      {s.stoppable && quiet !== 'none' ? (
        <Button size="xs" variant="ghost-muted" className="ml-auto shrink-0" title={LIVE_STATUS.copy.stopTitle} onClick={() => askStop(sessionId)}><Square />{LIVE_STATUS.copy.stop}</Button>
      ) : null}
    </div>
  );
}

export function LiveStatusLine({ sessionId, items }: { sessionId: string; items: readonly TimelineItem[] }) {
  const status = useIdx((s) => s.sessions[sessionId]?.status ?? 'idle');
  const connection = useIdx((s) => s.connection);
  const activity = useIdx((s) => s.activity[sessionId]);
  const usage = useIdx((s) => s.liveUsage[sessionId]);
  const pending = useIdx((s) => (s.permissions[sessionId] ?? EMPTY_PERMISSIONS).length);
  const waiting = useIdx((s) => { const x = s.sessions[sessionId]; return x !== undefined && waitCauseOf(s, x) !== null; });
  const approval = useIdx((s) => (s.permissions[sessionId] ?? EMPTY_PERMISSIONS).some(isToolApproval));
  const sending = useIdx((s) => s.sending[sessionId] ?? 0);
  const messages = useIdx((s) => s.messages[sessionId] ?? EMPTY_MESSAGES);
  const now = Date.now();
  const input = useMemo<LiveStatusInput>(() => ({ status, connection, items, messages, activity, usage, pending, waiting, approval, sending, lastSignalAt: lastSignal(sessionId), now }), [status, connection, items, messages, activity, usage, pending, waiting, approval, sending, sessionId, now]);
  // Present or not is decided here, from the chat's state; the ticking child only keeps the clock.
  const s = liveStatus(input);
  // ticket 793: while the work fold is open the step row already names the running tool. The header keeps the clock.
  const liveWork = items.find((i): i is Extract<TimelineItem, { kind: 'work' }> => i.kind === 'work' && i.live && i.entries.length > 0);
  const scope = useFoldScope();
  const follow = useFollow();
  const workDefault = useFoldDefault('work');
  const stored = useFoldMemory(liveWork ? scope : null, liveWork?.id ?? '');
  const foldOpen = liveWork !== undefined && (stored ?? followWorkDefault(follow, liveWork.id, workDefault));
  if (!s || s.kind === 'background' || s.kind === 'waiting-you' || foldOpen) return null;
  return <Line sessionId={sessionId} input={input} />;
}
