import { OBSERVER } from '#config';
import { describe, expect, it } from 'vitest';
import { makeMessage } from '../test/fixtures';
import type { Message } from '../host/rpc';
import { NO_FAILURES, measuredCost, observeChat, topFinding, trailingFailures, wakeMark, watchList, type ObserverFacts } from './observer';
import { parseExpectations, parseObserverLimits, parseObserverOff, pruneSnoozes } from './observerPrefs';
import { turnOf, type TurnInfo } from './turn';

const MIN = 60_000;
const NOW = 1_760_000_000_000;
const turnFor = (status: 'working' | 'done' | 'error' | 'needs_you' | 'idle', o: { attention?: Array<'permission' | 'question' | 'error'>; handoff?: boolean; restart?: boolean } = {}): TurnInfo | null =>
  turnOf({
    session: { id: 's1', kind: 'claude', status, providerSessionId: 'p', lastEventAt: NOW, archived: false, ...(o.handoff ? { handoff: { since: NOW } } : {}), ...(o.restart ? { restartInterrupt: { at: NOW, was: 'working' as const } } : {}) },
    agent: 'claude', waiting: o.attention?.[0] ?? null, lastUserAt: null, now: NOW,
  });
const facts = (over: Partial<ObserverFacts> = {}): ObserverFacts => ({
  session: { id: 's1', projectId: 'p1', status: 'working', lastEventAt: NOW - 30 * MIN, archived: false, kind: 'claude' },
  turn: turnFor('working'), agent: 'claude', lastSignalAt: undefined, awakeSince: 0, attentionSince: null, failures: NO_FAILURES,
  totalCostUsd: null, off: [], limits: {}, now: NOW, ...over,
});
const fail = (n: number, ts = NOW - MIN): Message => makeMessage({ role: 'tool', ts, parts: Array.from({ length: n }, (_, i) => ({ type: 'tool_result' as const, id: `t${i}`, output: 'boom', isError: true })) });
const ok = (ts = NOW - MIN): Message => makeMessage({ role: 'tool', ts, parts: [{ type: 'tool_result', id: 'ok', output: 'fine', isError: false }] });
const said = (text: string, ts = NOW - 10 * MIN): Message => makeMessage({ role: 'user', ts, parts: [{ type: 'text', text }] });

describe('Observer rule: Stuck (IDX-514)', () => {
  it('fires when a working chat has been silent for the limit, measured from the host\'s last word, not the row time', () => {
    expect(observeChat(facts({ lastSignalAt: NOW - 9 * MIN }))).toEqual([]);
    const [f] = observeChat(facts({ lastSignalAt: NOW - 10 * MIN }));
    expect(f).toMatchObject({ rule: 'stuck', from: NOW - 10 * MIN, since: NOW });
    expect(f!.text).toContain('10m');
    expect(f!.text).toContain('not why');
  });
  it('uses the chat\'s last event time when this window has heard nothing since it started (a resumed chat)', () => {
    expect(observeChat(facts({ lastSignalAt: undefined, session: { ...facts().session, lastEventAt: NOW - 11 * MIN } }))).toHaveLength(1);
    expect(observeChat(facts({ lastSignalAt: undefined, session: { ...facts().session, lastEventAt: NOW - 2 * MIN } }))).toEqual([]);
  });
  it('a chat with no events yet (time 0 everywhere) is not stuck', () => {
    expect(observeChat(facts({ session: { ...facts().session, lastEventAt: 0 }, lastSignalAt: undefined }))).toEqual([]);
  });
  it('the limit is a setting; a bad stored value falls back to the default', () => {
    expect(observeChat(facts({ lastSignalAt: NOW - 5 * MIN, limits: { stuck: 5 } }))).toHaveLength(1);
    expect(observeChat(facts({ lastSignalAt: NOW - 5 * MIN, limits: { stuck: 0 } }))).toEqual([]);
    expect(observeChat(facts({ lastSignalAt: NOW - 11 * MIN, limits: { stuck: 99999 } }))).toHaveLength(1);
  });
  it('a silent Mac is not a stuck chat: silence before the last wake does not count; a clock that went back never fires', () => {
    expect(observeChat(facts({ lastSignalAt: NOW - 3 * 60 * MIN, awakeSince: NOW - MIN }))).toEqual([]);
    expect(observeChat(facts({ lastSignalAt: NOW + 5 * MIN, session: { ...facts().session, lastEventAt: NOW - 3 * MIN } }))).toEqual([]);
    expect(observeChat(facts({ lastSignalAt: NOW - 3 * 60 * MIN, awakeSince: NOW - 11 * MIN }))).toHaveLength(1);
  });
  it('only judges a chat the CLI reports on: a terminal judged from output, a chat waiting on you or finished is never "stuck"', () => {
    expect(observeChat(facts({ turn: turnOf({ session: { id: 's1', kind: 'grok', status: 'working', providerSessionId: 'p', lastEventAt: NOW, archived: false, handoff: { since: NOW } }, agent: 'grok', waiting: null, lastUserAt: null, now: NOW }), lastSignalAt: NOW - 90 * MIN }))).toEqual([]);
    expect(observeChat(facts({ turn: turnFor('done'), lastSignalAt: NOW - 90 * MIN }))).toEqual([]);
    expect(observeChat(facts({ turn: turnFor('needs_you', { attention: ['permission'] }), lastSignalAt: NOW - 90 * MIN })).map((x) => x.rule)).not.toContain('stuck');
  });
});

describe('Observer rule: Failing (IDX-514)', () => {
  it('counts the failed steps at the end of the turn; a success ends the run; the user\'s message starts a new turn', () => {
    expect(trailingFailures(undefined)).toEqual(NO_FAILURES);
    expect(trailingFailures([said('go'), fail(1, 1), fail(1, 2), fail(1, 3)])).toEqual({ run: 3, times: [1, 2, 3] });
    expect(trailingFailures([said('go'), fail(2, 1), ok(2), fail(1, 3)]).run).toBe(1);
    expect(trailingFailures([fail(2, 1), said('again'), fail(1, 5)]).run).toBe(1);
    expect(trailingFailures([said('go'), fail(3, 7)])).toMatchObject({ run: 3 });
    // A queued message the CLI has not taken yet is not the start of a turn.
    expect(trailingFailures([fail(1, 1), makeMessage({ role: 'user', queued: true, parts: [{ type: 'text', text: 'later' }] }), fail(1, 3)]).run).toBe(2);
    // Only the newest messages are read.
    const many = [fail(1, 1), ...Array.from({ length: OBSERVER.scanMessages }, (_, i) => fail(1, 10 + i))];
    expect(trailingFailures(many).run).toBe(OBSERVER.scanMessages);
  });
  it('fires at the limit while the chat works or stands on that error, with its start at the limit-th failure', () => {
    const failures = { run: 3, times: [NOW - 5 * MIN, NOW - 4 * MIN, NOW - 3 * MIN] };
    expect(observeChat(facts({ failures: { run: 2, times: failures.times.slice(0, 2) }, lastSignalAt: NOW }))).toEqual([]);
    const [f] = observeChat(facts({ failures, lastSignalAt: NOW }));
    expect(f).toMatchObject({ rule: 'loop', from: NOW - 3 * MIN });
    expect(observeChat(facts({ failures, turn: turnFor('error') })).map((x) => x.rule)).toContain('loop');
    // A finished chat whose last steps failed long ago is history, not a loop.
    expect(observeChat(facts({ failures, turn: turnFor('done') }))).toEqual([]);
    expect(observeChat(facts({ failures, limits: { loop: 5 }, lastSignalAt: NOW }))).toEqual([]);
  });
});

describe('Observer rule: Over what you expected (IDX-514)', () => {
  const e = (o: object) => ({ at: NOW - 40 * MIN, baseUsd: 1, ...o });
  it('no figure from the person, no finding', () => {
    expect(observeChat(facts({ lastSignalAt: NOW }))).toEqual([]);
  });
  it('time: over once the chat has run longer than the person said, while it is still going', () => {
    expect(observeChat(facts({ lastSignalAt: NOW, expect: e({ minutes: 60 }) }))).toEqual([]);
    const [f] = observeChat(facts({ lastSignalAt: NOW, expect: e({ minutes: 30 }) }));
    expect(f).toMatchObject({ rule: 'over', from: NOW - 40 * MIN, since: NOW - 10 * MIN });
    expect(f!.text).toContain('30 min');
    // Finished inside or after: nothing to be over.
    expect(observeChat(facts({ turn: turnFor('done'), expect: e({ minutes: 30 }) }))).toEqual([]);
  });
  it('cost: needs a measured baseline and total; a CLI that reports none is "not measured", never zero', () => {
    expect(observeChat(facts({ lastSignalAt: NOW, expect: e({ usd: 5 }), totalCostUsd: 5 }))).toEqual([]);
    const [f] = observeChat(facts({ lastSignalAt: NOW, expect: e({ usd: 5 }), totalCostUsd: 6.5 }));
    expect(f!.rule).toBe('over');
    expect(f!.text).toContain('$5.50');
    expect(f!.text).toContain('not a bill');
    expect(observeChat(facts({ lastSignalAt: NOW, expect: e({ usd: 5 }), totalCostUsd: null }))).toEqual([]);
    expect(observeChat(facts({ lastSignalAt: NOW, expect: e({ usd: 5, baseUsd: null }), totalCostUsd: 99 }))).toEqual([]);
  });
  it('a clock that went back (expectation set "in the future") never fires', () => {
    expect(observeChat(facts({ lastSignalAt: NOW, expect: { at: NOW + 5 * MIN, minutes: 1, baseUsd: null } }))).toEqual([]);
  });
  it('measuredCost reads the newest footer that reports a cost, and is null when none does', () => {
    const usage = (cost: number): Message => makeMessage({ role: 'assistant', parts: [{ type: 'usage', inputTokens: 1, outputTokens: 1, durationMs: 1, costUsd: cost, totalCostUsd: cost, totalTokens: 2 }] });
    expect(measuredCost([usage(0), usage(0)])).toBeNull();
    expect(measuredCost([usage(1.5), usage(0)])).toBe(1.5);
    expect(measuredCost(undefined)).toBeNull();
  });
});

describe('Observer rule: Waiting on you (IDX-514)', () => {
  it('fires after the limit, from when the request began (attention), else from the chat\'s last event', () => {
    const t = turnFor('needs_you', { attention: ['question'] });
    // ticket 617: off by default; on only once the person turns it on.
    expect(observeChat(facts({ turn: t, attentionSince: NOW - 61 * MIN }))).toEqual([]);
    const on = ['waiting'];
    expect(observeChat(facts({ on, turn: t, attentionSince: NOW - 59 * MIN }))).toEqual([]);
    const [f] = observeChat(facts({ on, turn: t, attentionSince: NOW - 61 * MIN }));
    expect(f).toMatchObject({ rule: 'waiting', from: NOW - 61 * MIN });
    // ticket 617: a finished reply is never a wait, however old.
    expect(observeChat(facts({ on, turn: turnFor('done'), session: { ...facts().session, status: 'done', lastEventAt: NOW - 2 * 60 * MIN } }))).toEqual([]);
  });
  it('ticket 617: a chat cut off by a restart does not wait; nothing pending does not; a clock that went back does not', () => {
    const on = ['waiting'];
    expect(observeChat(facts({ on, turn: turnFor('idle', { restart: true }), session: { ...facts().session, status: 'idle', lastEventAt: NOW - 3 * 60 * MIN } }))).toEqual([]);
    expect(observeChat(facts({ on, turn: turnFor('idle'), session: { ...facts().session, status: 'idle', lastEventAt: NOW - 3 * 60 * MIN } }))).toEqual([]);
    expect(observeChat(facts({ on, turn: turnFor('error'), session: { ...facts().session, status: 'error', lastEventAt: NOW + 3 * 60 * MIN } }))).toEqual([]);
  });
});

describe('Observer: switches, snooze, scope (IDX-514)', () => {
  const stuck = { lastSignalAt: NOW - 30 * MIN };
  it('each rule can be turned off on its own', () => {
    expect(observeChat(facts({ ...stuck, off: ['stuck'] }))).toEqual([]);
    expect(observeChat(facts({ ...stuck, off: ['waiting', 'loop', 'over'] }))).toHaveLength(1);
  });
  it('a snoozed chat has no findings until the snooze ends', () => {
    expect(observeChat(facts({ ...stuck, snoozedUntil: NOW + MIN }))).toEqual([]);
    expect(observeChat(facts({ ...stuck, snoozedUntil: NOW - 1 }))).toHaveLength(1);
  });
  it('archived chats and plain shells have none; a chat with no turn has none', () => {
    expect(observeChat(facts({ ...stuck, session: { ...facts().session, archived: true } }))).toEqual([]);
    expect(observeChat(facts({ ...stuck, session: { ...facts().session, kind: 'shell' } }))).toEqual([]);
    expect(observeChat(facts({ ...stuck, turn: null }))).toEqual([]);
  });
  it('the Watch list is one line per chat (its top finding: Stuck before Failing before Waiting), newest problem first', () => {
    const a = { sessionId: 'a', rule: 'waiting' as const, since: 100, from: 90, text: '' };
    const a2 = { sessionId: 'a', rule: 'stuck' as const, since: 50, from: 40, text: '' };
    const b = { sessionId: 'b', rule: 'loop' as const, since: 200, from: 190, text: '' };
    const c = { sessionId: 'c', rule: 'stuck' as const, since: 200, from: 150, text: '' };
    expect(topFinding([a, a2])).toBe(a2);
    expect(topFinding([])).toBeNull();
    expect(watchList([[a, a2], [b], [c], []]).map((x) => `${x.sessionId}:${x.rule}`)).toEqual(['c:stuck', 'b:loop', 'a:stuck']);
  });
});

describe('Observer: wake detection (IDX-514)', () => {
  it('a gap far longer than the tick, or a clock that went back, moves "awake since" to now; a normal tick keeps it', () => {
    expect(wakeMark(null, NOW, 5)).toBe(5);
    expect(wakeMark(NOW - 15_000, NOW, 5)).toBe(5);
    expect(wakeMark(NOW - OBSERVER.wakeGapMs - 1, NOW, 5)).toBe(NOW);
    expect(wakeMark(NOW + 10_000, NOW, 5)).toBe(NOW);
  });
});

describe('Observer: stored settings are untrusted (IDX-514)', () => {
  it('keeps known rule ids, in-range whole numbers that differ from the default, live snoozes and complete expectations', () => {
    expect(parseObserverOff(['stuck', 'nonsense', 3, 'stuck'])).toEqual(['stuck']);
    expect(parseObserverOff('x')).toEqual([]);
    expect(parseObserverLimits({ stuck: 20, loop: 3, waiting: 1, over: 5, bogus: 4, waiting2: 'x' })).toEqual({ stuck: 20 });
    expect(parseObserverLimits(null)).toEqual({});
    expect(pruneSnoozes({ a: NOW + 5, b: NOW - 5, c: 'x' }, NOW)).toEqual({ a: NOW + 5 });
    expect(parseExpectations({ a: { at: 5, minutes: 30, baseUsd: 2 }, b: { at: 5 }, c: { minutes: 5 }, d: 'x', e: { at: 9, usd: 5, baseUsd: -1 } }))
      .toEqual({ e: { at: 9, usd: 5, baseUsd: null }, a: { at: 5, minutes: 30, baseUsd: 2 } });
  });
});
