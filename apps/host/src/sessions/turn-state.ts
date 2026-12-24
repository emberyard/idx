import type { DriverStop, SessionStatus } from '@idx/protocol/driver';
import type { AttentionKind } from '@idx/protocol/schemas';

/**
 * Ticket 1875: the one place that decides a chat's status. Pure: no clock, no database, no I/O.
 *
 * An event says what HAPPENED, never which status is wanted. `next` answers with the new state and the effects to run, or 'ignored'.
 * An event that comes from an agent process carries that process's run number; an event of an older run is ignored here and nowhere else.
 * `SessionService.apply` is the only caller that stores a status.
 */

export type TurnOrigin = 'person' | 'auto';

/** What lives as long as a turn (and `run`, which outlives it). Memory only: a restart starts from the stored status. */
export interface TurnFacts {
  /** The number of the agent process that speaks for the chat. Raised when one starts, and when one is retired. */
  run: number;
  /** The run whose turn or request is open. Unset after the turn, and for work no process reported (a terminal). */
  turnRun?: number | undefined;
  /** The run that last failed: a resume of that same process never wipes its failure. */
  failedRun?: number | undefined;
  /** When the current Working stretch started. */
  since?: number | undefined;
  /** When the latest Working stretch started; kept after it ends (did the agent take a job's result?). */
  began?: number | undefined;
  /** The person asked to stop the running turn. */
  stopAsked: boolean;
  /** The CLI reports it is compacting the conversation now. */
  compacting: boolean;
  /** The running turn's latest tool step, in words. */
  step?: { step: string; since: number } | undefined;
  /** Who started the running turn. */
  origin?: TurnOrigin | undefined;
  /** The stop a driver named, while the chat is in error. */
  stop?: DriverStop | undefined;
}

export interface TurnState extends TurnFacts {
  status: SessionStatus;
  /** Why the chat is in error. */
  error?: string | undefined;
}

export const NO_TURN: TurnFacts = { run: 0, stopAsked: false, compacting: false };

/** What a Claude terminal's hooks report. */
export type HookSignal = 'working' | 'permission' | 'question' | 'done' | 'error' | 'seen' | 'interrupted';
/** What a hook-less terminal's output shows: busy, gone quiet, quiet on what looks like an approval prompt, or the person typed. */
export type OutputSignal = 'working' | 'quiet' | 'approvalScreen' | 'seen';

type Happened =
  // ---- an agent process (run) ----
  | { type: 'turnStarted'; run: number; attention?: AttentionKind | undefined }
  | { type: 'turnBlocked'; run: number; attention?: AttentionKind | undefined }
  | { type: 'turnEnded'; run: number; outcome: 'idle' | 'done'; attention?: AttentionKind | undefined }
  | { type: 'turnFailed'; run: number; attention?: AttentionKind | undefined; error?: string | undefined; stop?: DriverStop | undefined }
  | { type: 'processFailed'; run: number; error: string }
  | { type: 'processPaused'; run: number }
  | { type: 'permissionAsked'; run: number }
  | { type: 'compactionChanged'; run?: number | undefined; on: boolean }
  // ---- the host's own view of the process and the turn ----
  | { type: 'processStarted' }
  | { type: 'processRetired' }
  | { type: 'processStopped' }
  | { type: 'originNoted'; origin: TurnOrigin | undefined }
  | { type: 'stepSeen'; step: string }
  | { type: 'workingFound' }
  | { type: 'stopAsked' }
  | { type: 'nextPromptStarted'; rowAt: number }
  | { type: 'turnLost'; newerRunning: boolean }
  | { type: 'sendNotStarted' }
  | { type: 'sendFailed'; error: string }
  | { type: 'launchFailed'; error: string }
  | { type: 'launchSkipped'; why: 'noClaude' | 'otherCli' }
  | { type: 'chatResumed'; was: SessionStatus; hadPending: boolean }
  | { type: 'chatClosed' }
  | { type: 'archived' }
  | { type: 'terminalClosed' }
  | { type: 'hostStarted' }
  | { type: 'replyWasNotAQuestion' }
  | { type: 'hostQuestionAsked' }
  | { type: 'hostQuestionAnswered'; prior: SessionStatus; agentWorking: boolean; pending: number }
  | { type: 'requestsSettled'; agentWorking: boolean; pending: number }
  // ---- a terminal that holds the chat ----
  | { type: 'terminalSignal'; signal: HookSignal; message?: string | undefined }
  | { type: 'terminalOutput'; signal: OutputSignal }
  | { type: 'bypassPromptOnScreen' };

/** `at` is the caller's clock. */
export type TurnEvent = Happened & { at: number };

/** Every event, so a table test cannot forget one (the type check fails when one is missing). */
const TYPES: Record<TurnEvent['type'], true> = {
  turnStarted: true, turnBlocked: true, turnEnded: true, turnFailed: true, processFailed: true, processPaused: true, permissionAsked: true,
  compactionChanged: true, processStarted: true, processRetired: true, processStopped: true, originNoted: true, stepSeen: true, workingFound: true,
  stopAsked: true, nextPromptStarted: true, turnLost: true, sendNotStarted: true, sendFailed: true, launchFailed: true, launchSkipped: true,
  chatResumed: true, chatClosed: true, archived: true, terminalClosed: true, hostStarted: true, replyWasNotAQuestion: true,
  hostQuestionAsked: true, hostQuestionAnswered: true, requestsSettled: true, terminalSignal: true, terminalOutput: true, bypassPromptOnScreen: true,
};
export const TURN_EVENT_TYPES = Object.keys(TYPES) as Array<TurnEvent['type']>;

/** In the order they run. */
export type TurnEffect =
  | { type: 'clearStopMarker' }
  | { type: 'store'; touch: boolean }
  | { type: 'emit'; attention?: AttentionKind | undefined }
  | { type: 'attention'; attention?: AttentionKind | undefined }
  | { type: 'replyArrived' }
  | { type: 'orchestration' }
  | { type: 'turnRunning' }
  | { type: 'workChanged' }
  | { type: 'freshCheck' }
  /** The quiet "Stopped by you" row, at `at` when the row belongs earlier than now. */
  | { type: 'stopRow'; at?: number | undefined };

export type TurnAnswer = { state: TurnState; effects: TurnEffect[] } | 'ignored';

const busy = (s: SessionStatus): boolean => s === 'working' || s === 'needs_you';

/** An event of an older process. The one rule; `next` applies it, and a driver listener asks it before doing anything else. */
export function isStale(facts: Pick<TurnFacts, 'run'>, run: number | undefined): boolean {
  return run !== undefined && run !== facts.run;
}

interface Change {
  status: SessionStatus;
  at: number;
  attention?: AttentionKind | undefined;
  error?: string | undefined;
  stop?: DriverStop | undefined;
}

/** The chat's status is (re)stated: the state's turn facts follow it, and the effects are listed in the order they run. */
function become(before: TurnState, to: Change): { state: TurnState; effects: TurnEffect[] } {
  const { status, at, attention } = to;
  const entersWorking = status === 'working' && before.status !== 'working';
  const state: TurnState = { ...before, status };
  state.error = status === 'error' ? to.error ?? before.error : undefined;
  if (status === 'error' && to.stop !== undefined) state.stop = to.stop;
  else if (status !== 'error' || to.error !== undefined) state.stop = undefined;
  // Ticket 1843: the turn is over (idle, done, error): nothing is compacting any more, whichever path ended it.
  if (!busy(status)) { state.compacting = false; state.turnRun = undefined; }
  if (entersWorking) { state.since = at; state.began = at; }
  if (status !== 'working') { state.since = undefined; state.step = undefined; }
  // IDX-1587: a turn that ends leaves no "started by the person" mark behind for the next one.
  if (busy(before.status) && !busy(status)) state.origin = undefined;
  // Ticket 1762: recency moves only on real work. Seeing a finished or failed chat is bookkeeping.
  const bookkeeping = status === 'idle' && (before.status === 'done' || before.status === 'error' || before.status === 'idle');
  const effects: TurnEffect[] = [{ type: 'store', touch: !bookkeeping }, { type: 'emit', attention }, { type: 'attention', attention }];
  if (status === 'done' && before.status !== 'done') effects.push({ type: 'replyArrived' });
  if (before.status !== status) effects.push({ type: 'orchestration' });
  if (entersWorking) effects.push({ type: 'turnRunning' });
  if (before.status !== status) effects.push({ type: 'workChanged' });
  if (before.status === 'working' && (status === 'done' || status === 'idle')) effects.push({ type: 'freshCheck' });
  return { state, effects };
}

/** Only the facts change; nothing is stored or told. */
const note = (state: TurnState, patch: Partial<TurnFacts>): TurnAnswer => ({ state: { ...state, ...patch }, effects: [] });

export function next(state: TurnState, event: TurnEvent): TurnAnswer {
  if ('run' in event && isStale(state, event.run)) return 'ignored';
  const s = state.status;
  const { at } = event;
  const to = (status: SessionStatus, more: Omit<Change, 'status' | 'at'> = {}, from: TurnState = state): { state: TurnState; effects: TurnEffect[] } =>
    become(from, { status, at, ...more });
  /** `status` only when the chat is in one of `when`. */
  const only = (status: SessionStatus, ...when: SessionStatus[]): TurnAnswer => (when.includes(s) ? to(status) : 'ignored');
  const owned = (run: number, answer: { state: TurnState; effects: TurnEffect[] }): TurnAnswer => ({ ...answer, state: { ...answer.state, turnRun: run } });
  /** The process reported how the turn went on: a Stop asked for during it is used up. */
  const reported = (answer: { state: TurnState; effects: TurnEffect[] }): { state: TurnState; effects: TurnEffect[] } => {
    if (s !== 'working' || !state.stopAsked) return answer;
    const effects: TurnEffect[] = answer.state.status === 'idle' ? [...answer.effects, { type: 'stopRow' }] : answer.effects;
    return { state: { ...answer.state, stopAsked: false }, effects };
  };

  switch (event.type) {
    case 'turnStarted': {
      const answer = to('working', { attention: event.attention });
      if (s === 'working') return owned(event.run, answer);
      return owned(event.run, { state: { ...answer.state, stopAsked: false }, effects: [{ type: 'clearStopMarker' }, ...answer.effects] });
    }
    case 'turnBlocked': return owned(event.run, reported(to('needs_you', { attention: event.attention })));
    // ticket 1906: a process that goes away after a failed turn reports idle; that says nothing new. The failure stays until the chat works again or the person acts.
    case 'turnEnded': return event.outcome === 'idle' && s === 'error' ? note(state, { compacting: false }) : reported(to(event.outcome, { attention: event.attention }));
    case 'turnFailed': {
      const answer = reported(to('error', { attention: event.attention, error: event.error, stop: event.stop }));
      return { ...answer, state: { ...answer.state, failedRun: event.run } };
    }
    case 'processFailed': {
      const answer = to('error', { attention: 'error', error: event.error });
      return { ...answer, state: { ...answer.state, failedRun: event.run } };
    }
    case 'processPaused': return s === 'error' ? note(state, { compacting: false }) : to('idle', {}, { ...state, compacting: false });
    case 'permissionAsked': return owned(event.run, to('needs_you', { attention: 'permission' }));
    case 'compactionChanged': return note(state, { compacting: event.on });

    case 'processStarted': case 'processRetired': return note(state, { run: state.run + 1, ...(event.type === 'processRetired' ? { compacting: false } : {}) });
    case 'processStopped': return note(state, { compacting: false });
    case 'originNoted': return note(state, { origin: event.origin });
    case 'stepSeen': return s !== 'working' || state.since === undefined || state.step?.step === event.step ? 'ignored' : note(state, { step: { step: event.step, since: at } });
    case 'workingFound': return s !== 'working' || state.since !== undefined ? 'ignored' : note(state, { since: at });
    case 'stopAsked': return s === 'working' ? note(state, { stopAsked: true }) : 'ignored';
    case 'nextPromptStarted':
      // IDX-665: the stopped turn ended and the CLI went straight on: that turn gets its row, and the Stop applies to nothing more.
      return s === 'working' && state.stopAsked ? { state: { ...state, stopAsked: false }, effects: [{ type: 'stopRow', at: event.rowAt }] } : 'ignored';
    case 'turnLost': {
      const stopRow: TurnEffect[] = state.stopAsked ? [{ type: 'stopRow' }] : [];
      const cleared: TurnState = { ...state, stopAsked: false };
      if (event.newerRunning || !busy(s)) return state.stopAsked ? { state: cleared, effects: stopRow } : 'ignored';
      const answer = to('idle', {}, cleared);
      return { state: answer.state, effects: [...stopRow, ...answer.effects] };
    }

    case 'sendNotStarted': case 'terminalClosed': case 'hostStarted': return only('idle', 'working');
    // ticket 1959: the caller sends this for a waiting chat only when no card is left to answer.
    case 'chatClosed': return only('idle', 'working', 'needs_you');
    case 'sendFailed': case 'launchFailed': return to('error', { error: event.error });
    case 'launchSkipped': return event.why === 'noClaude' ? only('idle', 'working') : only('idle', 'working', 'error');
    case 'chatResumed': {
      // The process that just started has said something of its own: what it says stands.
      if (state.turnRun === state.run && busy(s)) return 'ignored';
      if (state.failedRun === state.run && s === 'error') return 'ignored';
      const stale = event.was === 'working' || event.was === 'error' || (event.was === 'needs_you' && event.hadPending);
      return stale ? to('idle') : 'ignored';
    }
    case 'archived': return to('idle');
    case 'replyWasNotAQuestion': return only('done', 'needs_you');

    case 'hostQuestionAsked': return to('needs_you', { attention: 'question' });
    case 'hostQuestionAnswered':
      if (s !== 'needs_you' || event.pending > 0 || event.agentWorking) return 'ignored';
      // No agent runs: a chat is not put back to Working (or left asking) on the strength of what it was when the card appeared.
      return to(busy(event.prior) ? 'idle' : event.prior);
    case 'requestsSettled': return s === 'needs_you' && event.pending === 0 && event.agentWorking ? to('working') : 'ignored';

    case 'terminalSignal':
      switch (event.signal) {
        case 'working': return s === 'working' ? 'ignored' : to('working');
        case 'permission': return to('needs_you', { attention: 'permission' });
        case 'question': return to('needs_you', { attention: 'question' });
        case 'done': return s === 'done' ? 'ignored' : to('done');
        case 'error': return to('error', { attention: 'error', error: event.message ?? 'Claude Code stopped with an error' });
        // Typing in the tab: the prompt or finished turn there has been seen.
        case 'seen': return only('idle', 'done', 'error', 'needs_you');
        // IDX-416: Esc / Ctrl-C ended the turn and Claude Code sends no Stop for that.
        case 'interrupted': return only('idle', 'working', 'needs_you');
      }
      break;
    case 'terminalOutput':
      switch (event.signal) {
        case 'working': return s === 'working' ? 'ignored' : to('working');
        case 'quiet': return s === 'done' ? 'ignored' : to('done');
        case 'approvalScreen': return to('needs_you', { attention: 'permission' });
        case 'seen': return only('idle', 'done', 'needs_you');
      }
      break;
    case 'bypassPromptOnScreen': return to('needs_you', { attention: 'permission' });
  }
  return 'ignored';
}
