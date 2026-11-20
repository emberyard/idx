import { phoneShip } from './ship.ts';
import { needsYou, unreadIds, type CoreState, type NeedsYouRow } from './state.ts';
import type { PrCheck, PrInfo, Session } from '@idx/protocol/schemas';

/** Why a chat waits on the person besides an open request: an unread reply, failing checks, or a send that did not leave the phone. */
export type WaitingExtra = 'reply' | 'checks' | 'send';

export interface WaitingFacts {
  /** Chats whose open pull request has failing checks. */
  failingChecks?: ReadonlySet<string>;
  /** Chats with a message the phone could not send. */
  failedSends?: ReadonlySet<string>;
}

export interface WaitingLoad {
  /** Approve, answer, error: the loud rows, oldest first. */
  rows: NeedsYouRow[];
  /** Chats waiting for another reason; never also in `rows`. */
  extras: Array<{ session: Session; why: WaitingExtra }>;
  /** The one number for the Inbox headline and the tab badge. */
  count: number;
}

/** Session ids whose open pull request has failing checks (the same reading as the PR chip). */
export function failingCheckIds(prs: Readonly<Record<string, { pr: PrInfo | null; checks: readonly PrCheck[] }>>): Set<string> {
  const ids = new Set<string>();
  for (const [id, row] of Object.entries(prs)) if (row.pr && phoneShip(row.pr, row.checks).kind === 'failing') ids.add(id);
  return ids;
}

/**
 * Everything that waits on the person, counted once per chat: a request to answer, a failed send, failing checks, an unread reply.
 * "Nothing needs you" is only true when this is empty. Same rule as the web phone, so both show the same number.
 */
export function waitingLoad(s: Pick<CoreState, 'attention' | 'sessions' | 'projects'> & Partial<Pick<CoreState, 'snoozes'>>, facts: WaitingFacts = {}): WaitingLoad {
  const rows = needsYou(s);
  const seen = new Set(rows.map((r) => r.session.id));
  const extras: WaitingLoad['extras'] = [];
  const unread = unreadIds({ attention: s.attention, sessions: s.sessions, snoozes: s.snoozes ?? [] });
  const add = (ids: Iterable<string>, why: WaitingExtra): void => {
    for (const id of ids) {
      const session = s.sessions[id];
      if (!session || session.archived || session.kind === 'shell' || seen.has(id)) continue;
      seen.add(id);
      extras.push({ session, why });
    }
  };
  add(facts.failedSends ?? [], 'send');
  const later = new Set((s.snoozes ?? []).map((z) => z.sessionId));
  add([...(facts.failingChecks ?? [])].filter((id) => !later.has(id)), 'checks');
  add(unread, 'reply');
  extras.sort((a, b) => b.session.lastEventAt - a.session.lastEventAt);
  return { rows, extras, count: rows.length + extras.length };
}
