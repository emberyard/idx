import { LIVE_STATUS, RENDERER, sendingCopyFor } from '#config';
import { LifeBuoy, Square } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatDuration } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useActions, useIdx } from '../store/context';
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
/**
 * ticket 839: "Keep waiting" on a stalled turn hides its choices for this stretch of quiet only: the next word from the CLI (a new signal time)
 * brings them back the next time it goes quiet. Per window, never stored.
 */
const keptWaiting = new Map<string, number | undefined>();

function Line({ sessionId, input, onlyStalled = false }: { sessionId: string; input: LiveStatusInput; onlyStalled?: boolean }) {
  const now = useNow(RENDERER.clockTickMs);
  const level = useDetailLevelInForce();
  const askStop = useAskStop();
  const actions = useActions();
  const kind = useIdx((st) => st.sessions[sessionId]?.kind);
  const [, rerender] = useState(0);
  const signalAt = lastSignal(sessionId);
  const s: LiveStatus | null = liveStatus({ ...input, now, lastSignalAt: signalAt });
  // ticket 393: jobs left running are the Background work list's to show (names, clocks, progress); the line would only repeat it.
  // ticket 755: a wait is dropped by the parent, so this line is only a step that is still going.
  if (!s || s.kind === 'background') return null;
  const quiet = quietLevel(s);
  // ticket 793 + ticket 839: with the work fold open the step row names the running tool, but a stalled turn is still said here.
  if (onlyStalled && quiet !== 'quiet') return null;
  const text = liveStatusText(s, level, now, false);
  const spoken = liveStatusText(s, level, now, false);
  if (quiet === 'quiet' && s.quietMs !== null) {
    // ticket 839: the calm stalled state. How long, what the CLI last said about it (or the plain why), and the three ways on.
    const ago = formatDuration(s.quietMs);
    const why = s.note ?? LIVE_STATUS.copy.stalledWhy(sendingCopyFor(kind).name);
    const kept = keptWaiting.has(sessionId) && keptWaiting.get(sessionId) === signalAt;
    // Only a named step is worth saying beside the silence ("Bash npm test"); a bare "Working" would contradict "No activity".
    const step = level === 'summary' ? s.stepShort ?? s.step : s.step;
    return (
      <div data-testid="live-status" data-kind={s.kind} data-quiet="quiet" data-stalled className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
        <div className="flex min-h-control-sm min-w-0 items-center gap-2">
          <StatusGlyph kind="idle" label={LIVE_STATUS.copy.stalled(ago)} title={LIVE_STATUS.copy.stalled(ago)} />
          <span aria-hidden data-live-stalled className="shrink-0 tabular-nums font-medium text-foreground">{LIVE_STATUS.copy.stalled(ago)}</span>
          {step ? <span aria-hidden data-live-text className="min-w-0 truncate tabular-nums" title={step}>{`· ${step}`}</span> : null}
          <span role="status" aria-live="polite" className="sr-only">{`${spoken}. ${LIVE_STATUS.copy.stalled(ago)}. ${why}`}</span>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 pl-6">
          <span data-live-why className="min-w-0 flex-1 basis-64" title={why}>{why}</span>
          {kept ? null : (
            <span data-live-actions className="flex shrink-0 items-center gap-1">
              <Button size="xs" variant="outline" title={LIVE_STATUS.copy.keepWaitingTitle} onClick={() => { keptWaiting.set(sessionId, signalAt); rerender((n) => n + 1); }}>{LIVE_STATUS.copy.keepWaiting}</Button>
              {s.stoppable ? <Button size="xs" variant="outline" title={LIVE_STATUS.copy.stopTitle} onClick={() => askStop(sessionId)}><Square />{LIVE_STATUS.copy.stop}</Button> : null}
              <Button size="xs" variant="outline" title={LIVE_STATUS.copy.logTitle} onClick={() => actions.openSettings('diagnostics')}><LifeBuoy />{LIVE_STATUS.copy.log}</Button>
            </span>
          )}
        </div>
      </div>
    );
  }
  return (
    <div data-testid="live-status" data-kind={s.kind} data-quiet={quiet} className="flex min-h-control-sm min-w-0 items-center gap-2 text-xs text-muted-foreground">
      <StatusGlyph kind={s.kind === 'waiting-you' ? 'approval' : s.kind === 'reconnecting' ? 'idle' : 'working'} label={s.label} title={s.label} />
      <span aria-hidden data-live-text className="min-w-0 truncate tabular-nums text-foreground/90" title={text}>{text}</span>
      {quiet === 'age' && s.quietMs !== null ? <span aria-hidden data-live-age className="shrink-0 tabular-nums">{`· ${LIVE_STATUS.copy.lastOutput(formatDuration(s.quietMs))}`}</span> : null}
      {s.note ? <span data-live-note className="min-w-0 truncate" title={s.note}>{`· ${s.note}`}</span> : null}
      <span role="status" aria-live="polite" className="sr-only">{s.note ? `${spoken}. ${s.note}` : spoken}</span>
    </div>
  );
}

export function LiveStatusLine({ sessionId, items, besideClock = false }: { sessionId: string; items: readonly TimelineItem[]; besideClock?: boolean }) {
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
  if (!s || s.kind === 'background' || s.kind === 'waiting-you') return null;
  // The header clock already says the turn is open. A bare "Working" under it is the same fact twice.
  // A named step, a stall, a retry, or a reconnect still belongs on this line.
  if (besideClock && s.kind === 'working' && !s.step && !s.note && s.extra.length === 0 && quietLevel(s) === 'none') return null;
  return <Line sessionId={sessionId} input={input} onlyStalled={foldOpen} />;
}
