import { LIVE_STATUS, RENDERER, sendingCopyFor } from '#config';
import { LifeBuoy, Square } from 'lucide-react';
import { memo, useMemo, useRef, useState } from 'react';
import { formatDuration } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { lastSignal } from '../store/liveSignal';
import { waitCauseOf } from '../store/needsYou';
import { useStopNow } from '../composer/useRequestStop';
import { EMPTY_MESSAGES, EMPTY_PERMISSIONS } from '../store/store';
import { Button, StatusGlyph, Tooltip, Truncate } from '../ui';
import { useFoldScope } from '../ui/Fold';
import { useFoldMemory } from '../store/foldMemory';
import { useDetailLevelInForce, useFoldDefault } from './detailLevel';
import { followWorkDefault, useFollow } from './follow';
import { isToolApproval, liveStatus, liveStatusText, quietLevel, type LiveStatus, type LiveStatusInput } from './liveStatus';
import type { TimelineItem } from './timeline';

/**
 * ticket 347: the one live status line at the bottom of the thread. Present exactly while the chat's own state says something is going
 * on (see `liveStatus`), gone the moment it is not. ticket 1161: while a reply runs it is always there, directly under the turn, at body size:
 * the current step, how long that step has run, and how long the agent has been quiet ("quiet 40s", shown only after 30 s), ticking once a second. The words a screen reader hears change only when the step does. Detail level Summary drops the step's arguments; the dot
 * pulses only while the agent has said something lately (steady when it has been quiet, and always steady with reduced motion).
 */
/**
 * ticket 839: "Keep waiting" on a stalled turn hides its choices for this stretch of quiet only: the next word from the CLI (a new signal time)
 * brings them back the next time it goes quiet. Per window, never stored.
 */
const keptWaiting = new Map<string, number | undefined>();
const sigHit = new WeakMap<object, { len: number; prev: object | undefined; last: object; sig: string }>();

/** Stable while a streamed tail is not a new prompt and not a new task. */
function messageSig(messages: readonly { id: string; role: string; queued?: boolean | undefined; parts: readonly { type: string }[] }[]): string {
  const head = messages[0];
  const last = messages[messages.length - 1];
  const len = messages.length;
  const prev = len > 1 ? messages[len - 2] : undefined;
  const hit = head ? sigHit.get(head) : undefined;
  const moves = (m: typeof last): boolean => !!m && (m.role === 'user' || m.parts.some((p) => p.type === 'task' || p.type === 'tool_result'));
  if (head && hit && last && hit.len === len && hit.prev === prev && (hit.last === last || (!moves(hit.last as typeof last) && !moves(last)))) {
    if (hit.last !== last) sigHit.set(head, { len, prev, last, sig: hit.sig });
    return hit.sig;
  }
  let prompts = 0;
  let tasks = 0;
  for (const m of messages) {
    if (m.role === 'user' && !m.queued) prompts += 1;
    for (const p of m.parts) if (p.type === 'task') tasks += 1;
  }
  const sig = `${prompts}:${tasks}:${len}`;
  if (head && last) sigHit.set(head, { len, prev, last, sig });
  return sig;
}

const Line = memo(function Line({ sessionId, input, stepsOpen }: { sessionId: string; input: LiveStatusInput; /** The running steps are on screen: a described step already says the task there, so this line only says Working and the clock. */ stepsOpen: boolean }) {
  const now = useNow(RENDERER.clockTickMs);
  const level = useDetailLevelInForce();
  const askStop = useStopNow();
  const actions = useActions();
  const kind = useIdx((st) => st.sessions[sessionId]?.kind);
  const [, rerender] = useState(0);
  const signalAt = lastSignal(sessionId);
  const base: LiveStatus | null = liveStatus({ ...input, now, lastSignalAt: signalAt });
  const s: LiveStatus | null = base !== null && stepsOpen && base.kind === 'tool' && base.sentence === true ? { ...base, step: undefined, stepShort: undefined, sentence: false } : base;
  // ticket 393: jobs left running are the Background work list's to show (names, clocks, progress); the line would only repeat it.
  // ticket 755: a wait is dropped by the parent, so this line is only a step that is still going.
  if (!s || s.kind === 'background') return null;
  const quiet = quietLevel(s);
  // ticket 1161: the step's own clock is on the line (the header clock is the whole chat's).
  const text = liveStatusText(s, level, now, true);
  const age = quiet === 'age' && s.quietMs !== null ? LIVE_STATUS.copy.lastOutput(formatDuration(s.quietMs)) : null;
  const fullText = age ? `${text} · ${age}` : text;
  const spoken = liveStatusText(s, level, now, false);
  if (quiet === 'quiet' && s.quietMs !== null) {
    // ticket 839: the calm stalled state. How long, what the CLI last said about it (or the plain why), and the three ways on.
    const ago = formatDuration(s.quietMs);
    const why = s.note ?? LIVE_STATUS.copy.stalledWhy(sendingCopyFor(kind).name);
    const kept = keptWaiting.has(sessionId) && keptWaiting.get(sessionId) === signalAt;
    // Only a named step is worth saying beside the silence ("Bash npm test"); a bare "Working" would contradict "No activity".
    const step = level === 'summary' ? s.stepShort ?? s.step : s.step;
    return (
      <div data-testid="live-status" data-kind={s.kind} data-quiet="quiet" data-stalled className="-mt-4 flex min-w-0 flex-col gap-1 type-ui text-muted-foreground">
        <div className="flex min-h-control-sm min-w-0 items-center gap-2">
          <StatusGlyph kind="idle" label={LIVE_STATUS.copy.stalled(ago)} title={LIVE_STATUS.copy.stalled(ago)} />
          <span aria-hidden data-live-stalled className="shrink-0 tabular-nums text-foreground">{LIVE_STATUS.copy.stalled(ago)}</span>
          {step ? (
            <span aria-hidden className="min-w-0 overflow-hidden">
              <Truncate data-live-text className="block tabular-nums" text={`· ${step}`} full={step} />
            </span>
          ) : null}
          <span role="status" aria-live="polite" className="sr-only">{`${spoken}. ${LIVE_STATUS.copy.stalled(ago)}. ${why}`}</span>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 pl-6">
          <Tooltip label={why} className="min-w-0 flex-1 basis-64">
            <span data-live-why aria-description={why} className="min-w-0">{why}</span>
          </Tooltip>
          {kept ? null : (
            <span data-live-actions className="flex shrink-0 items-center gap-1">
              <Button size="sm" variant="secondary" onClick={() => { keptWaiting.set(sessionId, signalAt); rerender((n) => n + 1); }}>{LIVE_STATUS.copy.keepWaiting}</Button>
              {s.stoppable ? <Button size="sm" variant="secondary" onClick={() => askStop(sessionId)}><Square />{LIVE_STATUS.copy.stop}</Button> : null}
              <Button size="sm" variant="secondary" onClick={() => actions.openSettings('diagnostics')}><LifeBuoy />{LIVE_STATUS.copy.log}</Button>
            </span>
          )}
        </div>
      </div>
    );
  }
  return (
    <div data-testid="live-status" data-kind={s.kind} data-quiet={quiet} className="-mt-4 flex min-h-control-sm min-w-0 items-center gap-2 type-ui text-muted-foreground">
      <StatusGlyph kind={s.kind === 'waiting-you' ? 'approval' : s.kind === 'reconnecting' || s.kind === 'stopped' ? 'idle' : 'working'} label={s.label} title={s.label} />
      {/* ticket 1177 T9/T10: one string, parts joined with " · " in liveStatus.ts; the quiet part appears only after 30 s without output. */}
      <span aria-hidden className="min-w-0 overflow-hidden">
        <Truncate data-live-text className="block tabular-nums" text={fullText}>{text}{age ? <span data-live-age>{` · ${age}`}</span> : null}</Truncate>
      </span>
      {s.note ? <Truncate data-live-note text={`· ${s.note}`} full={s.note} /> : null}
      <span role="status" aria-live="polite" className="sr-only">{s.note ? `${spoken}. ${s.note}` : spoken}</span>
    </div>
  );
});

/** The open step, not the sentence being typed. A new text object with the same id does not redraw the line. */
export function itemsSig(items: readonly TimelineItem[]): string {
  const last = items[items.length - 1];
  let live = '';
  let agents = 0;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (!it) continue;
    if (it.kind === 'agent' && it.live) agents += 1;
    if (!live && it.kind === 'work' && it.live) live = `${it.id}:${it.entries.length}`;
  }
  // A finished sub-agent does not add a row. The countdown still has to move from 3 to 2 to 1.
  return `${items.length}:${last ? `${last.kind}:${last.id}` : ''}:${live}:a${agents}`;
}

export function LiveStatusLine({ sessionId, items, slot = 'turn' }: { sessionId: string; items: readonly TimelineItem[]; /** `after` is the line under the error card. `turn` is the line under a live turn. */ slot?: 'turn' | 'after' }) {
  const sig = itemsSig(items);
  const held = useRef({ sig, items });
  if (held.current.sig !== sig) held.current = { sig, items };
  const stableItems = held.current.items;
  const status = useIdx((s) => s.sessions[sessionId]?.status ?? 'idle');
  const connection = useIdx((s) => s.connection);
  const activity = useIdx((s) => s.activity[sessionId]);
  const usage = useIdx((s) => s.liveUsage[sessionId]);
  const pending = useIdx((s) => (s.permissions[sessionId] ?? EMPTY_PERMISSIONS).length);
  const waiting = useIdx((s) => { const x = s.sessions[sessionId]; return x !== undefined && waitCauseOf(s, x) !== null; });
  const approval = useIdx((s) => (s.permissions[sessionId] ?? EMPTY_PERMISSIONS).some(isToolApproval));
  const sending = useIdx((s) => s.sending[sessionId] ?? 0);
  // Text tokens do not change queued prompts or running tasks. Subscribing to the list redrew this line on every one.
  const store = useIdxStore();
  const msgSig = useIdx((s) => messageSig(s.messages[sessionId] ?? EMPTY_MESSAGES));
  const messages = useMemo(() => {
    void msgSig;
    return store.getState().messages[sessionId] ?? EMPTY_MESSAGES;
  }, [msgSig, sessionId, store]);
  const input = useMemo<LiveStatusInput>(() => ({ status, connection, items: stableItems, messages, activity, usage, pending, waiting, approval, sending, lastSignalAt: lastSignal(sessionId), now: 0 }), [status, connection, stableItems, messages, activity, usage, pending, waiting, approval, sending, sessionId]);
  // Present or not is decided here, from the chat's state; the ticking child only keeps the clock.
  const s = liveStatus(input);
  // The task sentence shows once: on the open step row, or here when the steps are folded.
  const scope = useFoldScope();
  const liveWork = stableItems.find((it) => it.kind === 'work' && it.live);
  const workId = liveWork?.id ?? '';
  const remembered = useFoldMemory(liveWork ? scope : null, workId);
  const followed = followWorkDefault(useFollow(), workId, useFoldDefault('work'));
  const stepsOpen = liveWork !== undefined && liveWork.kind === 'work' && liveWork.entries.length > 0 && (remembered ?? followed);
  if (!s || s.kind === 'background' || s.kind === 'waiting-you') return null;
  if (slot === 'after' ? s.kind !== 'stopped' : s.kind === 'stopped') return null;
  return <Line sessionId={sessionId} input={input} stepsOpen={stepsOpen} />;
}
