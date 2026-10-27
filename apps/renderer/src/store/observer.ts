import { AGENT_CHOICE_LABEL, CHAT_IDENTITY, OBSERVER, UNITS, observerRuleOn, resolveObserverLimit, type AgentChoice, type ObserverRuleId } from '#config';
import type { Message, Session } from '../host/rpc';
import { formatAge } from '../lib/format';
import type { Expectation } from './observerPrefs';
import type { TurnInfo } from './turn';

/*
 * ticket 514: the Observer's rules, pure. Every rule reads only what the app already holds for a chat and a clock passed in, never a
 * transcript's words, a model or the network. A figure it cannot measure is absent, never a guess. Words are the `OBSERVER` table.
 */

export interface Finding {
  rule: ObserverRuleId;
  sessionId: string;
  /** When it became a problem (the threshold was crossed): newest first in the Watch list. */
  since: number;
  /** When the condition began (the age shown is `now - from`). */
  from: number;
  /** The sentence behind the mark (its tooltip). */
  text: string;
}

export interface ObserverFacts {
  session: Pick<Session, 'id' | 'projectId' | 'status' | 'lastEventAt' | 'archived' | 'kind'>;
  /** Null for a plain shell: nothing to watch. */
  turn: TurnInfo | null;
  agent: AgentChoice | null;
  /** When the host last said anything about the chat (undefined = nothing since this window started). */
  lastSignalAt: number | undefined;
  /** The last moment the app noticed it had been asleep or paused (0 = never): silence before it does not count. */
  awakeSince: number;
  /** When the chat's current request (attention) began, if one is held. */
  attentionSince: number | null;
  /** The failed tool steps at the end of the current turn, with the time the threshold-th one failed (see `trailingFailures`). */
  failures: Failures;
  /** The CLI's running cost estimate for the chat; null = the CLI reports none (never zero). */
  totalCostUsd: number | null;
  expect?: Expectation | undefined;
  off: readonly string[];
  /** ticket 617: the rules that are off by default and the person turned on. */
  on?: readonly string[];
  limits: Readonly<Record<string, number>>;
  snoozedUntil?: number | undefined;
  now: number;
}

export interface Failures { run: number; /** Times of the failed steps of the run, oldest first. */ times: readonly number[] }
export const NO_FAILURES: Failures = { run: 0, times: [] };

const MIN = UNITS.minuteMs;
const limitOf = (f: Pick<ObserverFacts, 'limits'>, id: ObserverRuleId): number => resolveObserverLimit(id, f.limits[id]);
const nameOf = (agent: AgentChoice | null): string => AGENT_CHOICE_LABEL[agent ?? 'claude'];

/**
 * The run of failed tool steps at the end of the current turn: scanned back from the newest message to the person's last message
 * (a message with text from the user), a successful step ends the run. Only the newest `OBSERVER.scanMessages` messages are read.
 */
export function trailingFailures(messages: readonly Message[] | undefined): Failures {
  if (!messages || messages.length === 0) return NO_FAILURES;
  const times: number[] = [];
  const from = Math.max(0, messages.length - OBSERVER.scanMessages);
  scan: for (let i = messages.length - 1; i >= from; i--) {
    const m = messages[i]!;
    if (m.role === 'user' && !m.queued && m.parts.some((p) => p.type === 'text')) break;
    for (let j = m.parts.length - 1; j >= 0; j--) {
      const p = m.parts[j]!;
      if (p.type !== 'tool_result') continue;
      if (!p.isError) break scan;
      times.push(m.ts);
    }
  }
  return { run: times.length, times: times.reverse() };
}

/** The chat's running cost estimate, from the newest usage footer that reports one; null when no footer does. */
export function measuredCost(messages: readonly Message[] | undefined): number | null {
  for (let i = (messages?.length ?? 0) - 1; i >= 0; i--) {
    for (const p of messages![i]!.parts) if (p.type === 'usage' && (p.totalCostUsd !== 0 || p.costUsd !== 0)) return p.totalCostUsd;
  }
  return null;
}

const on = (f: ObserverFacts, id: ObserverRuleId): boolean => observerRuleOn(id, f.off, f.on ?? []);

/** Every problem one chat has right now, in rule order. Archived chats, plain shells and snoozed chats have none. */
export function observeChat(f: ObserverFacts): Finding[] {
  const { session: s, turn, now } = f;
  if (!turn || s.archived || s.kind === 'shell') return [];
  if (f.snoozedUntil !== undefined && f.snoozedUntil > now) return [];
  const out: Finding[] = [];
  const who = nameOf(f.agent);
  const push = (rule: ObserverRuleId, since: number, from: number, text: string): void => { out.push({ rule, sessionId: s.id, since, from, text }); };

  // STUCK: working, judged by the CLI's own reports (a terminal judged from output has no such clock), silent for the limit.
  if (on(f, 'stuck') && turn.turn === 'ai' && turn.cause === 'working' && turn.basis === 'exact') {
    const last = Math.max(f.lastSignalAt ?? 0, s.lastEventAt, f.awakeSince);
    const limit = limitOf(f, 'stuck') * MIN;
    const age = now - last;
    if (last > 0 && age >= limit) push('stuck', last + limit, last, OBSERVER.copy.stuck(who, formatAge(age)));
  }

  // FAILING: the last N tool steps of this turn all failed, while the chat is still working or has stopped on that error.
  const n = limitOf(f, 'loop');
  if (on(f, 'loop') && f.failures.run >= n && (turn.turn === 'ai' || turn.cause === 'error')) {
    const at = f.failures.times[n - 1] ?? f.failures.times.at(-1) ?? now;
    if (at <= now) push('loop', at, at, OBSERVER.copy.loop(who, f.failures.run));
  }

  // OVER: the person's own figure, only while the chat is still going. No figure, no finding. Cost needs a measured baseline and total.
  if (on(f, 'over') && f.expect && turn.turn === 'ai') {
    const e = f.expect;
    if (e.minutes !== undefined && e.at <= now && now - e.at >= e.minutes * MIN) {
      push('over', e.at + e.minutes * MIN, e.at, OBSERVER.copy.overTime(formatAge(now - e.at), OBSERVER.copy.expectTime(e.minutes)));
    } else if (e.usd !== undefined && e.baseUsd !== null && f.totalCostUsd !== null && f.totalCostUsd - e.baseUsd >= e.usd) {
      push('over', Math.max(e.at, s.lastEventAt), e.at, OBSERVER.copy.overCost(`$${(f.totalCostUsd - e.baseUsd).toFixed(2)}`, OBSERVER.copy.expectCost(e.usd)));
    }
  }

  // WAITING: the next move has been yours for the limit.
  if (on(f, 'waiting') && turn.turn === 'you' && OBSERVER.waitingCauses.includes(turn.cause)) {
    const since = f.attentionSince ?? s.lastEventAt;
    const limit = limitOf(f, 'waiting') * MIN;
    const age = now - since;
    if (since > 0 && age >= limit) push('waiting', since + limit, since, OBSERVER.copy.waiting(CHAT_IDENTITY.cause[turn.cause] ?? turn.text, formatAge(age)));
  }
  return out;
}

/** The finding a chat shows: the first by `OBSERVER.ids` order (Stuck before Failing before Over before Waiting). */
export function topFinding(findings: readonly Finding[]): Finding | null {
  for (const id of OBSERVER.ids) { const f = findings.find((x) => x.rule === id); if (f) return f; }
  return null;
}

/** The Watch list: one line per chat (its top finding), newest problem first, ties by rule order. */
export function watchList(perChat: ReadonlyArray<readonly Finding[]>): Finding[] {
  const tops = perChat.map(topFinding).filter((x): x is Finding => x !== null);
  return tops.sort((a, b) => b.since - a.since || OBSERVER.ids.indexOf(a.rule) - OBSERVER.ids.indexOf(b.rule) || a.sessionId.localeCompare(b.sessionId));
}

/**
 * Wake detection: the app ticks on a timer; a gap far longer than the tick means the Mac slept or the app was paused. Returns the new
 * "awake since" (the tick time after a gap, else the old value). A clock that moved backwards also resets it.
 */
export function wakeMark(prevTick: number | null, now: number, awakeSince: number): number {
  if (prevTick === null) return awakeSince;
  if (now < prevTick || now - prevTick > OBSERVER.wakeGapMs) return now;
  return awakeSince;
}
