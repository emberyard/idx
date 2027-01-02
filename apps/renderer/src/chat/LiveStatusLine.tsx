import { AGENT_RUNS, BACKGROUND_WORK, CHAT_STOP, INTERRUPT, LIVE_STATUS, RENDERER, STEP_ROWS, UNITS, WORDS, sendingCopyFor } from '#config';
import { useEngine } from '../app/engine';
import { useStopChat } from './stopChat';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { GOAL } from '@idx/protocol/config-goal';
import { ArrowDown, ChevronRight, LifeBuoy, Square } from 'lucide-react';
import { createContext, Fragment, memo, type ReactElement, type ReactNode, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { AgentsBlock } from '../agentruns/AgentsBlock';
import { openWork, showAgentRun } from '../agentruns/agentsMemory';
import { RunMark } from '../agentruns/AgentsRoster';
import { isActive, type RosterEntry } from '../agentruns/roster';
import { useChatRoster } from '../agentruns/useRoster';
import type { AgentItem } from '../details/agentFacts';
import { usePaneCommands } from '../panel/RightPanel';
import { lastUserAt, plainJobName, useBackgroundCount } from './backgroundCount';
import { useBackgroundFailed } from './BackgroundWork';
import { jobTitle } from './jobs';
import { SlotItem, useSlotShown } from './slot/Slot';
import { activeGoal } from './GoalLine';
import { useMessageFacts } from './useMessageFacts';
import { formatDuration } from '../lib/format';
import { useNow } from '../lib/useNow';
import { cn } from '../lib/cn';
import { scrollGlide } from '../lib/flip';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { lastSignal } from '../store/liveSignal';
import { waitCauseOf } from '../store/needsYou';
import { useStopNow } from '../composer/useRequestStop';
import { EMPTY_MESSAGES, EMPTY_PERMISSIONS } from '../store/store';
import { Button, StatusGlyph, Tooltip, Truncate } from '../ui';
import { ATTENTION_VISUAL, railProps } from '../ui/attentionVisual';
import { useDetailLevelInForce } from './detailLevel';
import { isToolApproval, liveStatus, liveStatusText, quietLevel, type LiveStatus, type LiveStatusInput } from './liveStatus';
import type { TaskPart, TimelineItem } from './timeline';
import { scrollParent } from './useHistoryPaging';

/**
 * ticket 347: what the chat is doing now. ticket 2031: it is ONE working block in the reply that is working: a head (the state word, the steps and
 * time, the step it is on), the helpers with their step, and each background task with its own command and Stop. Present exactly while the chat's
 * own state says something is going on (see `liveStatus`), gone the moment it is not. Nothing above the message box repeats it: only when the
 * block is scrolled away does one line stand there (`LiveAboveBox`).
 * The words a screen reader hears change only when the step does.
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

/** The head word's hover: the step it is on, and the chat's goal. */
function HeadHover({ sessionId, step = '', children }: { sessionId: string; step?: string; children: ReactElement<Record<string, unknown>> }) {
  const messages = useMessageFacts(sessionId);
  const goal = useMemo(() => activeGoal(messages), [messages]);
  const label = [step, goal === null ? '' : GOAL.copy.card(goal)].filter(Boolean).join('\n');
  return label ? <Tooltip label={label} className="min-w-0">{children}</Tooltip> : children;
}

/** The running turn's own "5 steps" toggle, drawn inside the block's head (CalmTurn gives it). */
export const TurnStepsContext = createContext<ReactNode>(null);

/** What the block says in one line, for the line above the message box while the block is out of view. */
type Mark = 'working' | 'idle';
interface Away { words: string; mark: Mark; since: number | null; el: HTMLElement }
const useAway = create<{ byChat: Readonly<Record<string, Away | undefined>>; /** The chats whose line is on screen now (it can lose its place to a request). */ drawn: Readonly<Record<string, true | undefined>> }>(() => ({ byChat: {}, drawn: {} }));
/** ticket 2044: the line above the message box is on screen; its Show is then the one way down, so Latest is not drawn beside it. */
export const useLiveLineShown = (sessionId: string): boolean => useAway((s) => s.drawn[sessionId] === true);
const setAway = (chat: string, away: Away | undefined): void => useAway.setState((s) => ({ byChat: { ...s.byChat, [chat]: away } }));

/**
 * The helpers the block lists: the ones working (or waiting, or queued) and the ones this turn already finished. Once the turn has ended, only
 * while one still works; a helper that waits on you then has its own line over the message box (ticket 1971).
 */
function useWorkingHelpers(sessionId: string): { rows: RosterEntry[]; extra: number } {
  // With the engine down no working block is drawn (ticket 2019), so it lists no helper and each reply keeps its own helper box.
  const down = useEngine((e) => e.down !== null);
  const cut = useIdx((s) => s.connection === 'closed' && s.sessions[sessionId]?.status === 'working') && down;
  const { entries, counts, extraHelper } = useChatRoster(sessionId);
  const working = useIdx((s) => s.sessions[sessionId]?.status === 'working');
  const messages = useMessageFacts(sessionId);
  return useMemo(() => {
    const extra = Math.max(0, counts.helpers - entries.filter((e) => isActive(e.state)).length);
    if (cut || (!working && (counts.needs > 0 || counts.helpers === 0))) return { rows: [], extra: 0 };
    const since = lastUserAt(messages);
    return { rows: entries.filter((e) => isActive(e.state) || (e.startedAt ?? 0) >= since), extra: extraHelper === null ? 0 : extra };
  }, [entries, counts, extraHelper, working, messages, cut]);
}

/** A reply's helper block, without the ones the working block already lists: a helper is never listed twice. */
export function ReplyAgents({ items, sessionId }: { items: readonly AgentItem[]; sessionId: string }) {
  const { rows } = useWorkingHelpers(sessionId);
  const rest = items.filter((i) => !rows.some((r) => r.run?.id === i.call.id));
  return rest.length > 0 ? <AgentsBlock items={rest} sessionId={sessionId} /> : null;
}

const openHelpers = (panes: ReturnType<typeof usePaneCommands>, sessionId: string): void => openWork({ openPanel: (t) => panes.open(t) }, sessionId);

/**
 * ticket 2067: everything behind the chat is ONE line at the foot, however much runs: the count words (and a failed job that needs the person),
 * then the time. No rows: the press opens the Work list in Details, where every helper and task is, with its step, time, command and Stop.
 */
function WorkButton({ sessionId, words, failed, children }: { sessionId: string; words: string; failed: number; /** Drawn before the words and after them (the glyph, the time). */ children?: { before?: ReactNode; after?: ReactNode } }) {
  const panes = usePaneCommands();
  const said = failed > 0 ? `${words} \u00b7 ${BACKGROUND_WORK.failedCount(failed)}` : words;
  return (
    <Button look="flush" variant="quiet" size="sm" data-live-open="" aria-label={CALM_SCREEN.copy.openList(said)} onClick={() => openHelpers(panes, sessionId)} className="min-w-0 max-w-full gap-2 font-normal">
      {children?.before}
      <span data-live-count className="min-w-0 truncate">{words}</span>
      {failed > 0 ? <span aria-hidden className="shrink-0">{'\u00b7'}</span> : null}
      {failed > 0 ? <span data-bg-failed-count className={cn('shrink-0', ATTENTION_VISUAL.reason.error.text)}>{BACKGROUND_WORK.failedCount(failed)}</span> : null}
      {children?.after}
    </Button>
  );
}

/** "3 helpers" for the running turn's head ("3 helpers, 2 working" once some are done), then "2 background tasks"; null with neither. */
function useBehindWords(sessionId: string): string | null {
  const { rows, extra } = useWorkingHelpers(sessionId);
  const { counts } = useChatRoster(sessionId);
  const all = rows.length + extra;
  const active = rows.filter((e) => isActive(e.state)).length + extra;
  const words = [all === 0 ? '' : WORDS.work.helpers(all, active === all ? 0 : active), CALM_SCREEN.copy.alive(0, counts.jobs)].filter(Boolean).join(' \u00b7 ');
  return words === '' ? null : words;
}

/** The block: its one line, between two hairlines. Out of view, it says itself to the line above the message box. */
function WorkingBlock({ sessionId, head, words, mark = 'working', since }: { sessionId: string; head: ReactNode; words: string; mark?: Mark; since: number | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const [out, setOut] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver((entries) => { const e = entries[entries.length - 1]; if (e) setOut(!e.isIntersecting); });
    io.observe(el);
    return () => { io.disconnect(); setAway(sessionId, undefined); };
  }, [sessionId]);
  // New words change the line in place: taking it away and back would move the thread and drop the focus on Show.
  useEffect(() => { setAway(sessionId, out && ref.current ? { words, mark, since, el: ref.current } : undefined); }, [sessionId, out, words, mark, since]);
  return (
    <div ref={ref} data-working-block className="@container flex w-full min-w-0 flex-col border-y border-separator py-1.5">
      {head}
    </div>
  );
}

/**
 * Scrolls the thread, and only the thread, until the block is in view. Never `scrollIntoView`: it also scrolls hidden parents, which moved the
 * whole chat column and the message box with it.
 */
function showBlock(el: HTMLElement): void {
  const scroller = scrollParent(el);
  if (!scroller) return;
  const box = el.getBoundingClientRect();
  const view = scroller.getBoundingClientRect();
  const top = box.top < view.top || box.height > view.height ? box.top - view.top : Math.max(0, box.bottom - view.bottom);
  scroller.scrollBy?.({ top, behavior: scrollGlide() });
}

/** Tells the thread that the line is drawn. */
function DrawnMark({ sessionId }: { sessionId: string }) {
  const shown = useSlotShown();
  useLayoutEffect(() => {
    if (!shown) return undefined;
    useAway.setState((s) => ({ drawn: { ...s.drawn, [sessionId]: true } }));
    return () => useAway.setState((s) => ({ drawn: { ...s.drawn, [sessionId]: undefined } }));
  }, [shown, sessionId]);
  return null;
}

/** Only while the working block is scrolled away: one line joined to the top of the message box, with the way back to it. */
export function LiveAboveBox({ sessionId }: { sessionId: string }) {
  const away = useAway((s) => s.byChat[sessionId]);
  const now = useNow(away ? RENDERER.clockTickMs : 0);
  if (!away) return null;
  return (
    <SlotItem rank="quiet" line={away.words}>
      <DrawnMark sessionId={sessionId} />
      <div data-live-above {...railProps(away.mark === 'working' ? 'working' : undefined)} className="-mb-2 flex min-w-0 items-center gap-2 rounded-t-xl border border-b-0 border-border bg-card px-4 py-2">
        <StatusGlyph kind={away.mark} label={away.words} title={away.words} />
        <span className="min-w-0 truncate type-verb text-foreground">{away.words}</span>
        {away.since !== null ? <span className="shrink-0 type-meta tabular-nums text-subtle-foreground">{formatDuration(Math.max(0, now - away.since))}</span> : null}
        <Tooltip label={WORDS.work.showHelp} className="ml-auto shrink-0"><Button size="sm" variant="quiet" look="action" data-live-show className="[&_svg]:size-icon-sm!" onClick={() => showBlock(away.el)}><ArrowDown />{WORDS.work.show}</Button></Tooltip>
      </div>
    </SlotItem>
  );
}

/** ticket 2047: it began with the turn, so the turn's clock is its clock too. */
const sameStart = (startedAt: number | null | undefined, since: number | null): boolean => typeof startedAt === 'number' && since !== null && Math.abs(startedAt - since) < CALM_SCREEN.sameStartMs;

const HEAD = 'flex min-h-control-sm min-w-0 items-center gap-2 type-ui text-subtle-foreground';
const HEAD_WORD = 'shrink-0 type-verb text-foreground';

/** The count of what is behind the chat (the way to it), the steps toggle and the turn's time: "3 helpers · 5 steps · 4m 12s". */
function HeadMeta({ sessionId, since, now }: { sessionId: string; since: number | null; now: number }) {
  const steps = useContext(TurnStepsContext);
  const behind = useBehindWords(sessionId);
  const failed = useBackgroundFailed(sessionId);
  const parts = [
    behind !== null ? <WorkButton key="behind" sessionId={sessionId} words={behind} failed={failed} /> : null,
    steps ? <Fragment key="steps">{steps}</Fragment> : null,
    since !== null ? <span key="time" data-live-clock aria-hidden>{formatDuration(Math.max(0, now - since))}</span> : null,
  ].filter((p) => p !== null);
  if (parts.length === 0) return null;
  return <span className="flex min-w-0 shrink items-center gap-1 type-meta tabular-nums">{parts.flatMap((p, i) => (i === 0 ? [p] : [<span key={`dot-${i}`} aria-hidden>{'\u00b7'}</span>, p]))}</span>;
}

/** The line once the turn has ended and something still runs behind the chat: the count and the time are one button; nothing else. */
function BehindHead({ sessionId, since }: { sessionId: string; since: number | null }) {
  const alive = useAlive(sessionId);
  const failed = useBackgroundFailed(sessionId);
  const steps = useContext(TurnStepsContext);
  const now = useNow(since !== null ? RENDERER.clockTickMs : 0);
  const words = CALM_SCREEN.copy.alive(alive.needs > 0 ? 0 : alive.helpers, alive.jobs);
  return (
    <div data-testid="live-status" data-kind="background" className={HEAD}>
      <HeadHover sessionId={sessionId}>
        <WorkButton sessionId={sessionId} words={words} failed={failed}>
          {{
            before: <StatusGlyph kind="working" label={words} title={words} />,
            after: since !== null ? <span data-live-clock aria-hidden className="shrink-0 type-meta tabular-nums text-subtle-foreground">{formatDuration(Math.max(0, now - since))}</span> : null,
          }}
        </WorkButton>
      </HeadHover>
      {steps}
      <span role="status" aria-live="polite" aria-atomic="true" className="sr-only">{words}</span>
    </div>
  );
}

/** No step is running: the block stands only while something is still alive behind the chat. A helper that waits on you has its own line over the message box. */
function Behind({ sessionId }: { sessionId: string }) {
  const alive = useAlive(sessionId);
  const steps = useContext(TurnStepsContext);
  const helpers = alive.needs > 0 ? 0 : alive.helpers;
  if (helpers + alive.jobs === 0) return <>{steps}</>;
  const since = alive.needs === 0 ? alive.since : null;
  return <WorkingBlock sessionId={sessionId} words={CALM_SCREEN.copy.alive(helpers, alive.jobs)} since={since} head={<BehindHead sessionId={sessionId} since={since} />} />;
}

const Line = memo(function Line({ sessionId, input }: { sessionId: string; input: LiveStatusInput }) {
  const now = useNow(RENDERER.clockTickMs);
  const level = useDetailLevelInForce();
  const askStop = useStopNow();
  const actions = useActions();
  const kind = useIdx((st) => st.sessions[sessionId]?.kind);
  const [, rerender] = useState(0);
  const messages = useMessageFacts(sessionId);
  const steps = useContext(TurnStepsContext);
  const task = useBackgroundCount(sessionId).jobs.find((t) => t.taskType !== 'local_agent');
  const signalAt = lastSignal(sessionId);
  const s: LiveStatus | null = liveStatus({ ...input, now, lastSignalAt: signalAt });
  // ticket 755: the parent drops a wait and a finished turn, so this line is only a step that is still going.
  if (!s || s.kind === 'background') return <>{steps}</>;
  // ticket 2047, ticket 2067: a command that takes a while is not a row of its own: the head says "Working" and names it on the same line.
  const command = s.command && s.since !== null && now - s.since >= CALM_SCREEN.commandRowAfterMs ? s.command : null;
  // The head's time is the reply's whenever its word is about the reply ("Working", or a step named beside it that keeps its own clock); else it is
  // the clock of the word itself. A reply the agent began on its own has no message of yours: its row says when it began.
  const aboutReply = command !== null || s.kind === 'agents' || Boolean(level === 'summary' ? s.stepShort ?? s.step : s.step);
  const replyAt = aboutReply ? input.items.findLast((i) => i.kind === 'work' && i.live) : undefined;
  const turnSince = aboutReply ? (replyAt?.kind === 'work' ? replyAt.startedAt : lastUserAt(messages)) || s.since : s.since;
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
    return <WorkingBlock sessionId={sessionId} words={LIVE_STATUS.copy.stalled(ago)} mark="idle" since={null} head={(
      <div data-testid="live-status" data-kind={s.kind} data-quiet="quiet" data-stalled className="flex min-w-0 flex-col gap-1 type-ui text-muted-foreground">
        <div className="flex min-h-control-sm min-w-0 items-center gap-2">
          <StatusGlyph kind="idle" label={LIVE_STATUS.copy.stalled(ago)} title={LIVE_STATUS.copy.stalled(ago)} />
          <span aria-hidden data-live-stalled className="shrink-0 tabular-nums text-foreground">{LIVE_STATUS.copy.stalled(ago)}</span>
          {step ? (
            <span aria-hidden className="min-w-0 overflow-hidden">
              <Truncate data-live-text className="block tabular-nums" text={`· ${step}`} full={step} />
            </span>
          ) : null}
          <span role="status" aria-live="polite" aria-atomic="true" className="sr-only">{`${spoken}. ${LIVE_STATUS.copy.stalled(spokenAgo)}. ${why}`}</span>
          <span className="ml-auto shrink-0"><HeadMeta sessionId={sessionId} since={null} now={now} /></span>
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
    )} />;
  }
  // The head: the state word, the steps and time. The step it is on (with its own clock when that is not the turn's) is on the word's hover, as drawn;
  // the line above the message box still names it. A retry or a lost connection keeps its reason on the line.
  const step = level === 'summary' ? s.stepShort ?? s.step : s.step;
  const turnClock = turnSince !== null ? formatDuration(Math.max(0, now - turnSince)) : null;
  const stepClock = s.since !== null ? formatDuration(Math.max(0, now - s.since)) : null;
  const detail = step ? (stepClock !== null && stepClock !== turnClock ? `${step} ${stepClock}` : step) : '';
  const onHover = s.kind === 'tool' || s.kind === 'agents';
  // The command's own clock, only when it is not the turn's.
  const commandLine = command ? `\u00b7 ${command.name}${stepClock !== null && !sameStart(s.since, turnSince) ? ` ${stepClock}` : ''}` : '';
  const head = (
    <div data-testid="live-status" data-kind={s.kind} data-quiet={quiet} className={HEAD}>
      <StatusGlyph kind={s.kind === 'waiting-you' ? 'approval' : s.kind === 'reconnecting' || s.kind === 'stopped' ? 'idle' : 'working'} label={s.label} title={s.label} />
      {/* One run of words for what it is doing; the steps and time stand between the two parts (`order`). */}
      <span aria-hidden data-live-text className="contents">
        <HeadHover sessionId={sessionId} step={onHover && !command ? detail : ''}><span className={HEAD_WORD}>{command ? LIVE_STATUS.copy.working : s.label}</span></HeadHover>
        {command ? <Truncate data-live-command className="min-w-0 shrink type-meta text-foreground" text={commandLine} full={command.name === command.text.trim() ? command.text : `${command.name}\n${command.text}`} /> : null}
        {detail && !onHover ? <Truncate className="order-2 min-w-0 type-meta" text={` ${detail}`} full={detail} /> : null}
      </span>
      <span className="order-1 contents [&>*]:order-1"><HeadMeta sessionId={sessionId} since={turnSince} now={now} /></span>
      {age ? <span data-live-age aria-hidden className="order-3 type-meta min-w-0 shrink truncate text-subtle-foreground">{age}</span> : null}
      {s.note ? <Truncate data-live-note className="order-3 type-meta text-subtle-foreground" text={s.note} full={s.note} /> : null}
      <span role="status" aria-live="polite" aria-atomic="true" className="sr-only">{s.note ? `${spoken}. ${s.note}` : spoken}</span>
    </div>
  );
  // The line above the box names what runs: the step, else the background task, else the state word.
  return <WorkingBlock sessionId={sessionId} head={head} words={command?.name ?? step ?? (task ? WORDS.work.running(plainJobName(jobTitle(task, messages))) : s.label)} mark={s.kind === 'reconnecting' ? 'idle' : 'working'} since={turnSince} />;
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
  return <WorkingBlock sessionId={sessionId} words={label} since={null} head={(
    <div data-testid="live-status" data-kind="stopping" className={HEAD}>
      <StatusGlyph kind="working" label={label} title={label} />
      <span role="status" data-live-text className={HEAD_WORD}>{label}</span>
      <HeadMeta sessionId={sessionId} since={null} now={0} />
      {slow ? <Button variant="quiet" size="sm" data-stop-chat onClick={() => void stopChat(sessionId)}>{CHAT_STOP.copy.menu}</Button> : null}
    </div>
  )} />;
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
  const steps = useContext(TurnStepsContext);
  // ticket 1803: a failed chat says so in the header pill and in the one failure card; the line under the card ("Failed · waiting for you") is gone.
  if (slot === 'after') return null;
  // ticket 2014: from the press until the turn ends, the thread says the one thing that is now true, whoever asked (button, key, palette).
  if (stopping && status === 'working') return <StoppingLine sessionId={sessionId} slow={stopping === 'slow'} />;
  if (s?.kind === 'reconnecting' && said) return <>{steps}</>;
  if (!s || s.kind === 'background' || s.kind === 'waiting-you' || s.kind === 'stopped') return <Behind sessionId={sessionId} />;
  return <Line sessionId={sessionId} input={input} />;
}
