import { type ObserverRuleId } from '#config';
import type { Message, Profile } from '../host/rpc';
import { agentOfSession } from '../ui/CliMark';
import { chatCostSince } from '@idx/protocol/measured';
import { observeChat, trailingFailures, type Failures, type Finding } from './observer';
import type { Expectation } from './observerPrefs';
import type { IdxState } from './store';
import { turnFor } from './turn';
import type { TurnMark } from './turnMarks';

/** The settings the rules read (a slice of the renderer prefs). */
export interface ObserverPrefs {
  turnMarks: Readonly<Record<string, TurnMark>>;
  observerOff: readonly string[];
  observerOn: readonly string[];
  observerLimits: Readonly<Record<string, number>>;
  observerSnooze: Readonly<Record<string, number>>;
  observerExpect: Readonly<Record<string, Expectation>>;
}

type State = Pick<IdxState, 'sessions' | 'attention' | 'messages' | 'profiles' | 'pendingArchive'>;

/** A chat's failures change only when its message list does (the list is replaced on every change), so the scan is remembered by list. */
const failureCache = new WeakMap<readonly Message[], Failures>();
const failuresOf = (m: readonly Message[] | undefined): Failures => {
  if (!m) return trailingFailures(m);
  const hit = failureCache.get(m);
  if (hit) return hit;
  const f = trailingFailures(m);
  failureCache.set(m, f);
  return f;
};

/** Every chat's findings for one moment: the sessions this window holds, minus archived and archiving ones. Chats with none are absent. */
export function observeAll(st: State, prefs: ObserverPrefs, now: number, awakeSince: number, lastSignal: (sessionId: string) => number | undefined): Map<string, Finding[]> {
  const out = new Map<string, Finding[]>();
  for (const session of Object.values(st.sessions)) {
    if (session.archived || st.pendingArchive[session.id]) continue;
    const turn = turnFor(st, session, prefs.turnMarks, now);
    if (!turn) continue;
    const messages = st.messages[session.id];
    const watching = turn.turn === 'ai' || turn.cause === 'error';
    const attention = st.attention.find((a) => a.sessionId === session.id);
    const since = attention ? Number(attention.since) : NaN;
    const findings = observeChat({
      session, turn, agent: agentOfSession(session, st.profiles as readonly Profile[]), now, awakeSince,
      lastSignalAt: lastSignal(session.id),
      attentionSince: Number.isFinite(since) ? since : null,
      failures: watching ? failuresOf(messages) : { run: 0, times: [] },
      costSinceUsd: prefs.observerExpect[session.id]?.usd !== undefined ? chatCostSince(messages ?? [], session.kind, prefs.observerExpect[session.id]!.at) : null,
      expect: prefs.observerExpect[session.id],
      off: prefs.observerOff, on: prefs.observerOn, limits: prefs.observerLimits, snoozedUntil: prefs.observerSnooze[session.id],
    });
    if (findings.length > 0) out.set(session.id, findings);
  }
  return out;
}

export const findingKey = (f: Pick<Finding, 'sessionId' | 'rule' | 'from'>): string => `${f.sessionId}|${f.rule}|${f.from}`;
export type { ObserverRuleId };
