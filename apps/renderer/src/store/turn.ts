import { type AgentChoice, TURN, type TurnCause, type TurnId, type TurnSignal } from '#config';
import type { Message, Profile, Session } from '../host/rpc';
import { agentOfSession } from '../ui/CliMark';
import { type OneChatFacts, type WaitCause, waitCauseOf } from './needsYou';
import type { IdxState } from './store';
import type { TurnMark } from './turnMarks';

export { pruneMarks, type TurnMark } from './turnMarks';

/*
 * ticket 502: whose turn is it, one pure answer per chat for every CLI and surface. The same function serves the sidebar tag, the chat header,
 * the filter and the counts, so a chat never says two things. It reads only what the app already knows (status, restart marker, the person's
 * own marks); it never reads a transcript, so a question asked in plain prose stays "finished" (a hint is not a claim).
 * ticket 755: "your turn because something waits on you" is the Needs you rule itself (`waitCauseOf`, store/needsYou.ts), never the raw status:
 * a chat whose status still says needs_you or error with nothing left to approve, answer or retry is not blocked on you, so no row,
 * header or count can call it Needs you while the Needs you list leaves it out.
 * Sentences and labels are in `TURN` (config.ts), per CLI.
 */

export interface TurnInfo {
  turn: TurnId;
  cause: TurnCause;
  agent: AgentChoice | null;
  /** `output` = judged from a terminal's output, not reported by the CLI. */
  basis: TurnSignal;
  /** The CLI's sentence for this cause. */
  text: string;
  flagged: boolean;
  remindAt: number | null;
  reminderDue: boolean;
}

export interface TurnFacts {
  session: Pick<Session, 'id' | 'kind' | 'status' | 'providerSessionId' | 'handoff' | 'lastEventAt' | 'lastActivityAt' | 'restartInterrupt' | 'archived'>;
  agent: AgentChoice | null;
  /** Why the chat waits on you, from the Needs you rule (store/needsYou.ts `waitCauseOf`); null when nothing waits. */
  waiting: WaitCause | null;
  mark?: TurnMark | undefined;
  /** When the person last wrote in this chat here (null = unknown or never). */
  lastUserAt: number | null;
  now: number;
}

/** True while the chat is the CLI's terminal (a handed-off chat), or a CLI that only has a terminal. */
export const inTerminal = (s: Pick<Session, 'handoff'>, agent: AgentChoice | null): boolean => s.handoff !== undefined || agent === 'antigravity';

/** A flag stays until the person writes in the chat after it (or clears it). */
export const flagActive = (mark: TurnMark | undefined, lastUserAt: number | null): boolean =>
  mark?.flagAt !== undefined && (lastUserAt === null || lastUserAt <= mark.flagAt);

/** The turn of one chat; null for a plain shell (no AI in it). */
export function turnOf(f: TurnFacts): TurnInfo | null {
  const { session: s, agent } = f;
  if (s.kind === 'shell') return null;
  const signal = agent ? TURN.signal[agent][inTerminal(s, agent) ? 'terminal' : 'chat'] : 'exact';
  const say = (cause: TurnCause): string => TURN.cli[agent ?? 'claude'][cause];
  const flagged = flagActive(f.mark, f.lastUserAt);
  const remindAt = flagged ? f.mark?.remindAt ?? null : null;
  const make = (turn: TurnId, cause: TurnCause, basis: TurnSignal = signal): TurnInfo => ({
    turn, cause, agent, basis, text: say(cause), flagged, remindAt, reminderDue: remindAt !== null && remindAt <= f.now,
  });
  if (f.waiting === 'error') return make('you', 'error');
  if (f.waiting) return make('you', f.waiting === 'question' ? 'question' : 'approval');
  if (s.status === 'working') return make('ai', 'working');
  // Stopped with an error you have already seen (the host dropped its item): the chat says how it ended, but nothing waits on you.
  if (s.status === 'error') return make('idle', 'error');
  if (s.restartInterrupt !== undefined) return make('you', 'interrupted');
  const quiet = signal === 'output' && s.providerSessionId !== undefined;
  if (s.status === 'done') {
    if (quiet) return make('unknown', 'quiet');
    if (f.mark?.handledAt !== undefined && f.mark.handledAt >= s.lastEventAt) return make('idle', 'handled');
    return make('you', 'finished');
  }
  // "Nothing said yet" only for a chat with no activity at all: a chat whose CLI never reported its id but holds messages (an import, a
  // restart before the first reply) has been talked to, so it says "nothing pending" instead of contradicting its own transcript.
  if (s.providerSessionId === undefined && s.lastActivityAt === undefined) return make('idle', 'new');
  if (s.providerSessionId === undefined) return make('idle', 'nothing');
  return quiet ? make('unknown', 'quiet') : make('idle', 'nothing');
}

/** The newest time the person wrote in a chat, from the messages this window holds. */
export function lastUserAt(messages: readonly Message[] | undefined): number | null {
  let at: number | null = null;
  for (const m of messages ?? []) if (m.role === 'user' && !m.queued && (at === null || m.ts > at)) at = m.ts;
  return at;
}

type TurnState = Pick<IdxState, 'messages' | 'profiles'> & OneChatFacts;

/** Everything `turnOf` needs for one chat, from the store state and the person's marks. */
export function turnFor(st: TurnState, session: Session, marks: Readonly<Record<string, TurnMark>>, now: number): TurnInfo | null {
  const agent = agentOfSession(session, st.profiles as readonly Profile[]);
  return turnOf({
    session, agent, now, mark: marks[session.id],
    waiting: waitCauseOf(st, session),
    lastUserAt: marks[session.id]?.flagAt !== undefined ? lastUserAt(st.messages[session.id]) : null,
  });
}

/**
 * ticket 617: the one test for "this chat is blocked on you" (an approval, a question, an error). A finished reply, a restart cut or age never
 * counts: those are quiet (a finished reply you have not seen keeps its unread dot). Counts, the filter, the row tag and the rail read this.
 */
export const isBlocker = (info: Pick<TurnInfo, 'turn' | 'cause'> | null | undefined): boolean => info?.turn === 'you' && TURN.blockers.includes(info.cause);

/** Counts for the filter row: chats blocked on you (ticket 617), chats the AI is working on, flagged chats. */
export interface TurnCounts { you: number; ai: number; flagged: number }
export type TurnFilterId = 'all' | 'you' | 'ai' | 'flagged';

export function turnList(st: TurnState & Pick<IdxState, 'sessions' | 'pendingArchive'>, marks: Readonly<Record<string, TurnMark>>, now: number): Array<{ session: Session; info: TurnInfo }> {
  const out: Array<{ session: Session; info: TurnInfo }> = [];
  for (const session of Object.values(st.sessions)) {
    if (session.archived || st.pendingArchive[session.id]) continue;
    const info = turnFor(st, session, marks, now);
    if (info) out.push({ session, info });
  }
  return out;
}

export function turnCounts(list: ReadonlyArray<{ info: TurnInfo }>): TurnCounts {
  return {
    you: list.filter((x) => isBlocker(x.info)).length,
    ai: list.filter((x) => x.info.turn === 'ai').length,
    flagged: list.filter((x) => x.info.flagged).length,
  };
}

export const matchesTurnFilter = (info: TurnInfo, f: TurnFilterId): boolean =>
  f === 'all' || (f === 'flagged' ? info.flagged : f === 'you' ? isBlocker(info) : info.turn === f);

/**
 * The next 09:00 local time after `from`, or `from + afterMs`: when a reminder of the flag fires. `none` = no reminder.
 * (Pure: the clock is passed in.)
 */
export function reminderAt(id: string, from: number): number | null {
  const r = TURN.flag.reminders.find((x) => x.id === id);
  if (!r) return null;
  if (r.afterMs !== undefined) return from + r.afterMs;
  if (r.atHour !== undefined) {
    const d = new Date(from);
    d.setHours(r.atHour, 0, 0, 0);
    if (d.getTime() <= from) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  return null;
}
