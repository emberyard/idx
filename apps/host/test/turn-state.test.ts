import { describe, expect, it } from 'vitest';
import type { SessionStatus } from '@idx/protocol/driver';
import { NO_TURN, TURN_EVENT_TYPES, next, type TurnEvent, type TurnState } from '../src/sessions/turn-state.js';

/**
 * Ticket 1875: every state with every event, answered. The rows were recorded from the forty places that set a status before there was
 * one (`SessionService` on dev 63bcfb5a8). A row marked CHANGED differs from that on purpose; `was` is the old answer.
 *
 * Cells, for a chat that is idle / working / needs_you / done / error:  i w n d e = the status after, `-` = ignored, `=` = only turn facts.
 */
type Happened = TurnEvent extends infer E ? (E extends TurnEvent ? Omit<E, 'at'> : never) : never;
type Row = [site: string, event: Happened, cells: string, facts?: Partial<TurnState>];
const STATUSES: SessionStatus[] = ['idle', 'working', 'needs_you', 'done', 'error'];
const SHORT: Record<SessionStatus, string> = { idle: 'i', working: 'w', needs_you: 'n', done: 'd', error: 'e' };
const RUN = 1;

const TABLE: { [K in TurnEvent['type']]: Row[] } = {
  turnStarted: [['driver status working', { type: 'turnStarted', run: RUN }, 'w w w w w'], ['driver status, old run', { type: 'turnStarted', run: 0 }, '- - - - -']],
  turnBlocked: [['driver status needs_you', { type: 'turnBlocked', run: RUN }, 'n n n n n'], ['old run', { type: 'turnBlocked', run: 0 }, '- - - - -']],
  turnEnded: [
    ['driver status idle (a failure stays, ticket 1906)', { type: 'turnEnded', run: RUN, outcome: 'idle' }, 'i i i i ='],
    ['driver status done', { type: 'turnEnded', run: RUN, outcome: 'done' }, 'd d d d d'],
    ['old run', { type: 'turnEnded', run: 0, outcome: 'done' }, '- - - - -'],
  ],
  turnFailed: [['driver status error', { type: 'turnFailed', run: RUN, error: 'x' }, 'e e e e e'], ['old run', { type: 'turnFailed', run: 0 }, '- - - - -']],
  processFailed: [['driver failure', { type: 'processFailed', run: RUN, error: 'x' }, 'e e e e e'], ['old run', { type: 'processFailed', run: 0, error: 'x' }, '- - - - -']],
  processPaused: [['driver paused (a failure stays, ticket 1906)', { type: 'processPaused', run: RUN }, 'i i i i ='], ['CHANGED old run (was i i i i i)', { type: 'processPaused', run: 0 }, '- - - - -']],
  permissionAsked: [['onPermission', { type: 'permissionAsked', run: RUN }, 'n n n n n'], ['CHANGED old run (was n n n n n)', { type: 'permissionAsked', run: 0 }, '- - - - -']],
  compactionChanged: [
    ['driver activity', { type: 'compactionChanged', run: RUN, on: true }, '= = = = ='],
    ['CHANGED old run (was = = = = =)', { type: 'compactionChanged', run: 0, on: true }, '- - - - -'],
    ['interrupt', { type: 'compactionChanged', on: false }, '= = = = ='],
  ],
  processStarted: [['attach / relaunch', { type: 'processStarted' }, '= = = = =']],
  processRetired: [['quietStop', { type: 'processRetired' }, '= = = = =']],
  processStopped: [['stop', { type: 'processStopped' }, '= = = = =']],
  originNoted: [['send', { type: 'originNoted', origin: 'person' }, '= = = = =']],
  stepSeen: [['noteStep', { type: 'stepSeen', step: 'Reading' }, '- = - - -', { since: 1 }]],
  workingFound: [['sweepWorking first sight', { type: 'workingFound' }, '- = - - -']],
  stopAsked: [['interrupt', { type: 'stopAsked' }, '- = - - -']],
  nextPromptStarted: [['notePromptStarted', { type: 'nextPromptStarted', rowAt: 1 }, '- = - - -', { stopAsked: true }], ['no Stop asked', { type: 'nextPromptStarted', rowAt: 1 }, '- - - - -']],
  turnLost: [
    ['CHANGED endStuckWorking (was i i i i i; only reached from working)', { type: 'turnLost', newerRunning: false }, '- i i - -'],
    ['a newer process runs', { type: 'turnLost', newerRunning: true }, '- - - - -'],
  ],
  sendNotStarted: [['send, resume left nothing running', { type: 'sendNotStarted' }, '- i - - -']],
  sendFailed: [['send threw', { type: 'sendFailed', error: 'x' }, 'e e e e e']],
  launchFailed: [['create / copy / resume / fork failed', { type: 'launchFailed', error: 'x' }, 'e e e e e']],
  launchSkipped: [
    ['eager resume, no Claude Code', { type: 'launchSkipped', why: 'noClaude' }, '- i - - -'],
    ['CHANGED eager resume, no Gemini / Grok (was i i n d i: idle, needs_you and done were stored again)', { type: 'launchSkipped', why: 'otherCli' }, '- i - - i'],
  ],
  chatResumed: [
    ['resume of a chat that was idle', { type: 'chatResumed', was: 'idle', hadPending: false }, '- - - - -'],
    ['of one that was working', { type: 'chatResumed', was: 'working', hadPending: false }, 'i i i i i'],
    ['of one with a request', { type: 'chatResumed', was: 'needs_you', hadPending: true }, 'i i i i i'],
    ['needs_you with no request', { type: 'chatResumed', was: 'needs_you', hadPending: false }, '- - - - -'],
    ['CHANGED the new process has a turn open (was i i i i i)', { type: 'chatResumed', was: 'error', hadPending: false }, 'i - - i i', { turnRun: RUN }],
    ['CHANGED the new process failed (was i i i i i)', { type: 'chatResumed', was: 'error', hadPending: false }, 'i i i i -', { failedRun: RUN }],
  ],
  chatClosed: [['release', { type: 'chatClosed' }, '- i - - -']],
  archived: [['archive', { type: 'archived' }, 'i i i i i']],
  terminalClosed: [['returnFromTerminal', { type: 'terminalClosed' }, '- i - - -']],
  hostStarted: [['settleOrphans', { type: 'hostStarted' }, '- i - - -']],
  replyWasNotAQuestion: [['settleOrphans, old question', { type: 'replyWasNotAQuestion' }, '- - d - -']],
  hostQuestionAsked: [['askPerson', { type: 'hostQuestionAsked' }, 'n n n n n']],
  hostQuestionAnswered: [
    ['card answered, chat was idle', { type: 'hostQuestionAnswered', prior: 'idle', agentWorking: false, pending: 0 }, '- - i - -'],
    ['was done', { type: 'hostQuestionAnswered', prior: 'done', agentWorking: false, pending: 0 }, '- - d - -'],
    ['CHANGED was working but no agent runs now (was - - w - -)', { type: 'hostQuestionAnswered', prior: 'working', agentWorking: false, pending: 0 }, '- - i - -'],
    ['was asking', { type: 'hostQuestionAnswered', prior: 'needs_you', agentWorking: false, pending: 0 }, '- - i - -'],
    ['agent is working', { type: 'hostQuestionAnswered', prior: 'idle', agentWorking: true, pending: 0 }, '- - - - -'],
    ['another card waits', { type: 'hostQuestionAnswered', prior: 'idle', agentWorking: false, pending: 1 }, '- - - - -'],
  ],
  requestsSettled: [
    ['reconcileNeedsYou', { type: 'requestsSettled', agentWorking: true, pending: 0 }, '- - w - -'],
    ['no turn runs', { type: 'requestsSettled', agentWorking: false, pending: 0 }, '- - - - -'],
    ['a card waits', { type: 'requestsSettled', agentWorking: true, pending: 1 }, '- - - - -'],
  ],
  terminalSignal: [
    ['hook working', { type: 'terminalSignal', signal: 'working' }, 'w - w w w'],
    ['hook permission', { type: 'terminalSignal', signal: 'permission' }, 'n n n n n'],
    ['hook question', { type: 'terminalSignal', signal: 'question' }, 'n n n n n'],
    ['hook done', { type: 'terminalSignal', signal: 'done' }, 'd d d - d'],
    ['hook error', { type: 'terminalSignal', signal: 'error' }, 'e e e e e'],
    ['typed in the tab', { type: 'terminalSignal', signal: 'seen' }, '- - i i i'],
    ['Esc / Ctrl-C', { type: 'terminalSignal', signal: 'interrupted' }, '- i i - -'],
  ],
  terminalOutput: [
    ['output', { type: 'terminalOutput', signal: 'working' }, 'w - w w w'],
    ['quiet', { type: 'terminalOutput', signal: 'quiet' }, 'd d d - d'],
    ['approval on screen', { type: 'terminalOutput', signal: 'approvalScreen' }, 'n n n n n'],
    ['typed in the tab', { type: 'terminalOutput', signal: 'seen' }, '- - i i -'],
  ],
  bypassPromptOnScreen: [['adoptTerminalMode', { type: 'bypassPromptOnScreen' }, 'n n n n n']],
};

const stateOf = (status: SessionStatus, facts: Partial<TurnState> = {}): TurnState => ({ ...NO_TURN, run: RUN, status, ...facts });

const cell = (status: SessionStatus, event: Happened, facts?: Partial<TurnState>): string => {
  const answer = next(stateOf(status, facts), { ...event, at: 5 } as TurnEvent);
  if (answer === 'ignored') return '-';
  return answer.effects.some((e) => e.type === 'store') ? SHORT[answer.state.status] : '=';
};

describe('ticket 1875: what follows from what happened', () => {
  it('has a row for every event', () => {
    expect(Object.keys(TABLE).sort()).toEqual([...TURN_EVENT_TYPES].sort());
    for (const rows of Object.values(TABLE)) expect(rows.length).toBeGreaterThan(0);
  });

  for (const [type, rows] of Object.entries(TABLE)) {
    it.each(rows)(`${type}: %s`, (_site, event, cells, facts) => {
      expect(STATUSES.map((s) => cell(s, event, facts)).join(' ')).toBe(cells);
    });
  }

  const run = (state: TurnState, ...events: Happened[]): { state: TurnState; effects: string[] } => {
    let s = state;
    let effects: string[] = [];
    for (const e of events) {
      const a = next(s, { ...e, at: 7 } as TurnEvent);
      if (a === 'ignored') { effects = []; continue; }
      s = a.state;
      effects = a.effects.map((x) => x.type);
    }
    return { state: s, effects };
  };

  it('a turn gathers its facts and its end drops them', () => {
    const working = run(stateOf('idle', { stopAsked: true }), { type: 'originNoted', origin: 'person' }, { type: 'turnStarted', run: RUN });
    expect(working.state).toMatchObject({ status: 'working', since: 7, began: 7, turnRun: RUN, origin: 'person', stopAsked: false });
    expect(working.effects).toEqual(['clearStopMarker', 'store', 'emit', 'attention', 'orchestration', 'turnRunning', 'workChanged']);
    const done = run({ ...working.state, compacting: true, step: { step: 'x', since: 1 } }, { type: 'turnEnded', run: RUN, outcome: 'done' });
    expect(done.state).toMatchObject({ status: 'done', began: 7, compacting: false });
    for (const gone of ['since', 'step', 'origin', 'turnRun'] as const) expect(done.state[gone]).toBeUndefined();
    expect(done.effects).toEqual(['store', 'emit', 'attention', 'replyArrived', 'orchestration', 'workChanged', 'freshCheck']);
  });

  it('a stopped turn gets its row once, however it ends', () => {
    const stopped = stateOf('working', { stopAsked: true });
    expect(run(stopped, { type: 'turnEnded', run: RUN, outcome: 'idle' }).effects.at(-1)).toBe('stopRow');
    expect(run(stopped, { type: 'turnEnded', run: RUN, outcome: 'done' }).effects).not.toContain('stopRow');
    expect(run(stopped, { type: 'turnLost', newerRunning: false }).effects[0]).toBe('stopRow');
    expect(run(stopped, { type: 'turnLost', newerRunning: true }).effects).toEqual(['stopRow']);
    expect(run(stopped, { type: 'nextPromptStarted', rowAt: 3 }, { type: 'turnEnded', run: RUN, outcome: 'idle' }).effects).not.toContain('stopRow');
  });

  it('recency moves only on real work, and a named stop stays while the chat is in error', () => {
    const store = (from: SessionStatus) => (next(stateOf(from), { type: 'archived', at: 1 }) as { effects: Array<{ type: string; touch?: boolean }> }).effects[0];
    expect(store('done')).toEqual({ type: 'store', touch: false });
    expect(store('working')).toEqual({ type: 'store', touch: true });
    const failed = run(stateOf('working'), { type: 'turnFailed', run: RUN, error: 'why', stop: 'x' as never }, { type: 'processFailed', run: RUN, error: 'again' });
    expect(failed.state.error).toBe('again');
    expect(failed.state.stop).toBeUndefined();
  });
});
