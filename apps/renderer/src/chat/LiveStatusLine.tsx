import { CHAT_STOP, INTERRUPT, LIVE_STATUS, RENDERER, STEP_ROWS, UNITS, sendingCopyFor } from '#config';
import { useEngine } from '../app/engine';
import { useStopChat } from './stopChat';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { GOAL } from '@idx/protocol/config-goal';
import { LifeBuoy, Square } from 'lucide-react';
import { memo, type ReactElement, useMemo, useRef, useState } from 'react';
import { openWork } from '../agentruns/agentsMemory';
import { isActive } from '../agentruns/roster';
import { useChatRoster } from '../agentruns/useRoster';
import { usePaneCommands } from '../panel/RightPanel';
import { useBackgroundCount } from './backgroundCount';
import { activeGoal } from './GoalLine';
import { useMessageFacts } from './useMessageFacts';
import { formatDuration } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { lastSignal } from '../store/liveSignal';
import { waitCauseOf } from '../store/needsYou';
import { useStopNow } from '../composer/useRequestStop';
import { EMPTY_MESSAGES, EMPTY_PERMISSIONS } from '../store/store';
import { Button, StatusGlyph, Tooltip, Truncate } from '../ui';
import { useDetailLevelInForce } from './detailLevel';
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
const sigHit = new WeakMap<object, { len: number; prev: object | undefined; last: object; sig: string; stamp: string }>();

type SigPart = { type: string; taskId?: string | undefined; status?: string | undefined };
type SigMessage = { id: string; role: string; queued?: boolean | undefined; parts: readonly SigPart[] };

/** A task's status is part of the signature: completing one must refresh the line even when the counts stay the same. */
function taskStamp(messages: readonly SigMessage[]): string {
  const bits: string[] = [];
  for (const m of messages) for (const p of m.parts) if (p.type === 'task') bits.push(`${p.taskId ?? ''}:${p.status ?? ''}`);
  return bits.join(',');
}

/** Stable while a streamed tail is not a new prompt and not a new task. */
function messageSig(messages: readonly SigMessage[]): string {
  const head = messages[0];
  const last = messages[messages.length - 1];
  const len = messages.length;
  const prev = len > 1 ? messages[len - 2] : undefined;
  const stamp = taskStamp(messages);
  const hit = head ? sigHit.get(head) : undefined;
  const moves = (m: SigMessage | undefined): boolean => !!m && (m.role === 'user' || m.parts.some((p) => p.type === 'task' || p.type === 'tool_result'));
  if (head && hit && last && hit.len === len && hit.prev === prev && hit.stamp === stamp && (hit.last === last || (!moves(hit.last as SigMessage) && !moves(last)))) {
    if (hit.last !== last) sigHit.set(head, { len, prev, last, sig: hit.sig, stamp });
    return hit.sig;
  }
  let prompts = 0;
  let tasks = 0;
  for (const m of messages) {
    if (m.role === 'user' && !m.queued) prompts += 1;
    for (const p of m.parts) if (p.type === 'task') tasks += 1;
  }
  const sig = `${prompts}:${tasks}:${len}:${stamp}`;
  if (head && last) sigHit.set(head, { len, prev, last, sig, stamp });
  return sig;
}

/** What the chat has alive behind its turn: helpers and background tasks, from the one roster count, and since when. */
function useAlive(sessionId: string) {
  const { counts, entries } = useChatRoster(sessionId);
  const bg = useBackgroundCount(sessionId);
  const starts = [bg.oldestStart, ...entries.filter((e) => isActive(e.state)).map((e) => e.startedAt)].filter((x): x is number => typeof x === 'number');
  return { helpers: counts.helpers, jobs: counts.jobs, needs: counts.needs, since: starts.length > 0 ? Math.min(...starts) : null };
}

/** The chat's goal is the live line's hover. */
function GoalHover({ sessionId, children }: { sessionId: string; children: ReactElement<Record<string, unknown>> }) {
  const messages = useMessageFacts(sessionId);
  const goal = useMemo(() => activeGoal(messages), [messages]);
  return goal === null ? children : <Tooltip label={GOAL.copy.card(goal)} className="min-w-0">{children}</Tooltip>;
}

/** Stop lives behind this: the Work list, where each helper and task has its own. */
function OpenWorkButton({ sessionId }: { sessionId: string }) {
  const panes = usePaneCommands();
  return <Button look="text" variant="quiet" size="sm" data-live-open aria-label={STEP_ROWS.status.openLabel} onClick={() => openWork({ openPanel: (t) => panes.open(t) }, sessionId)} className="shrink-0">{STEP_ROWS.status.open}</Button>;
}

/** No step is running, yet something is still alive behind the chat: one line says what, for how long, and opens it. A helper that waits on you has its own line over the message box. */
function BehindLine({ sessionId }: { sessionId: string }) {
  const alive = useAlive(sessionId);
  // ticket 1971: a helper that waits has its own line over the box; a background task still running keeps this one.
  const helpers = alive.needs > 0 ? 0 : alive.helpers;
  const ticking = alive.since !== null && alive.needs === 0 && helpers + alive.jobs > 0;
  const now = useNow(ticking ? RENDERER.clockTickMs : 0);
  if (helpers + alive.jobs === 0) return null;
  const words = CALM_SCREEN.copy.alive(helpers, alive.jobs);
  return (
    <div data-testid="live-status" data-kind="background" className="-mt-4 flex min-h-control-sm min-w-0 items-center gap-2 type-ui text-muted-foreground">
      <StatusGlyph kind="working" label={words} title={words} />
      <GoalHover sessionId={sessionId}>
        <span className="min-w-0 overflow-hidden"><Truncate data-live-text className="block" text={words} /></span>
      </GoalHover>
      {ticking ? <span data-live-clock aria-hidden className="shrink-0 tabular-nums">{formatDuration(Math.max(0, now - alive.since!))}</span> : null}
      <OpenWorkButton sessionId={sessionId} />
      <span role="status" aria-live="polite" aria-atomic="true" className="sr-only">{words}</span>
    </div>
  );
}

const Line = memo(function Line({ sessionId, input }: { sessionId: string; input: LiveStatusInput }) {
  const now = useNow(RENDERER.clockTickMs);
  const level = useDetailLevelInForce();
  const askStop = useStopNow();
  const actions = useActions();
  const kind = useIdx((st) => st.sessions[sessionId]?.kind);
  const [, rerender] = useState(0);
  const alive = useAlive(sessionId);
  const signalAt = lastSignal(sessionId);
  const s: LiveStatus | null = liveStatus({ ...input, now, lastSignalAt: signalAt });
  // ticket 755: the parent drops a wait and a finished turn, so this line is only a step that is still going.
  if (!s || s.kind === 'background') return null;
  const quiet = quietLevel(s);
  // ticket 1161: the step's own clock is on the line (the header clock is the whole chat's).
  const age = quiet === 'age' && s.quietMs !== null ? LIVE_STATUS.copy.lastOutput(formatDuration(s.quietMs)) : null;
  const spoken = liveStatusText(s, level, now, false);
  if (quiet === 'quiet' && s.quietMs !== null) {
    // ticket 839: the calm stalled state. How long, what the CLI last said about it (or the plain why), and the three ways on.
    const ago = formatDuration(s.quietMs);
    // The visible clock ticks every second. What is spoken changes once a minute, so the live region does not chatter.
    const spokenAgo = s.quietMs < UNITS.minuteMs ? LIVE_STATUS.copy.stalledUnderMinute : LIVE_STATUS.copy.stalledMinutes(Math.floor(s.quietMs / UNITS.minuteMs));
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
          <span role="status" aria-live="polite" aria-atomic="true" className="sr-only">{`${spoken}. ${LIVE_STATUS.copy.stalled(spokenAgo)}. ${why}`}</span>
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
  // v5: the ONE running line of a thread: the mark, the present-tense step, and the time it has run, in one muted voice (ticket 1899). The work row above names no running step.
  const step = level === 'summary' ? s.stepShort ?? s.step : s.step;
  const words = step ? (s.sentence ? step : `${s.label} · ${step}`) : s.label;
  const clock = s.since !== null ? formatDuration(Math.max(0, now - s.since)) : null;
  // Behind the step: background tasks, and helpers when the line is not already about them.
  const alsoHelpers = s.kind === 'agents' || alive.needs > 0 ? 0 : alive.helpers;
  const alsoWords = alive.jobs + alsoHelpers > 0 ? CALM_SCREEN.copy.alive(alsoHelpers, alive.jobs) : '';
  return (
    <div data-testid="live-status" data-kind={s.kind} data-quiet={quiet} className="-mt-4 flex min-h-control-sm min-w-0 items-center gap-2 type-ui text-muted-foreground">
      <StatusGlyph kind={s.kind === 'waiting-you' ? 'approval' : s.kind === 'reconnecting' || s.kind === 'stopped' ? 'idle' : 'working'} label={s.label} title={s.label} />
      <GoalHover sessionId={sessionId}>
        <span aria-hidden className="min-w-0 overflow-hidden">
          <Truncate data-live-text className="block" text={clock ? `${words} ${clock}` : words}>{words}</Truncate>
        </span>
      </GoalHover>
      {clock ? <span data-live-clock aria-hidden className="shrink-0 tabular-nums">{clock}</span> : null}
      {age ? <span data-live-age aria-hidden className="type-meta min-w-0 shrink truncate text-subtle-foreground">{age}</span> : null}
      {s.note ? <Truncate data-live-note className="type-meta text-subtle-foreground" text={s.note} full={s.note} /> : null}
      {alsoWords ? <><span data-live-behind className="shrink-0">{`· ${alsoWords}`}</span><OpenWorkButton sessionId={sessionId} /></> : null}
      <span role="status" aria-live="polite" aria-atomic="true" className="sr-only">{s.note ? `${spoken}. ${s.note}` : spoken}</span>
    </div>
  );
});

/** The open step, not the sentence being typed. A new text object with the same id does not redraw the line. */
export function itemsSig(items: readonly TimelineItem[]): string {
  const last = items[items.length - 1];
  let live = '';
  const agents: string[] = [];
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (!it) continue;
    if (it.kind === 'agent' && it.live) {
      const lastStep = it.steps.at(-1);
      const mark = lastStep?.kind === 'tool' ? `${lastStep.call.id}:${lastStep.call.output === null ? 0 : 1}` : lastStep?.kind ?? '';
      agents.push(`${it.id}:${it.steps.length}:${it.task?.summary ?? ''}:${mark}`);
    }
    if (!live && it.kind === 'work' && it.live) {
      const open = it.entries.flatMap((e) => (e.kind === 'tool' && e.call.output === null ? [`${e.call.id}:${callWords(e.call.input)}`] : []));
      live = `${it.id}:${it.entries.length}:${open.join(',')}`;
    }
  }
  // A finished sub-agent does not add a row. The countdown still has to move from 3 to 2 to 1.
  return `${items.length}:${last ? `${last.kind}:${last.id}` : ''}:${live}:a${agents.join('|')}`;
}

/** ticket 1906: a command or a description that arrives after its step (OpenCode) must rename the line, though no step was added. */
function callWords(input: unknown): string {
  const i = (input ?? {}) as { description?: unknown; command?: unknown };
  return typeof i.description === 'string' ? i.description : typeof i.command === 'string' ? i.command.slice(0, 120) : '';
}

/** ticket 2014: from the press until the turn really ends. A program that takes long can be stopped itself (Stop chat asks first). */
function StoppingLine({ sessionId, slow }: { sessionId: string; slow: boolean }) {
  const stopChat = useStopChat();
  const label = slow ? INTERRUPT.stillStoppingLabel : INTERRUPT.stoppingLabel;
  return (
    <div data-testid="live-status" data-kind="stopping" className="-mt-4 flex min-h-control-sm min-w-0 items-center gap-2 type-ui text-muted-foreground">
      <StatusGlyph kind="working" label={label} title={label} />
      <span role="status" data-live-text>{label}</span>
      {slow ? <Button variant="quiet" size="sm" data-stop-chat onClick={() => void stopChat(sessionId)}>{CHAT_STOP.copy.menu}</Button> : null}
    </div>
  );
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
  const stopping = useIdx((s) => s.stopping[sessionId]);
  // ticket 2019: while the line above the message box says the connection is down, the thread does not say it a second time.
  const said = useEngine((e) => e.down !== null);
  // ticket 1803: a failed chat says so in the header pill and in the one failure card; the line under the card ("Failed · waiting for you") is gone.
  if (slot === 'after') return null;
  // ticket 2014: from the press until the turn ends, the thread says the one thing that is now true, whoever asked (button, key, palette).
  if (stopping && status === 'working') return <StoppingLine sessionId={sessionId} slow={stopping === 'slow'} />;
  if (s?.kind === 'reconnecting' && said) return null;
  if (!s || s.kind === 'background' || s.kind === 'waiting-you' || s.kind === 'stopped') return <BehindLine sessionId={sessionId} />;
  return <Line sessionId={sessionId} input={input} />;
}
