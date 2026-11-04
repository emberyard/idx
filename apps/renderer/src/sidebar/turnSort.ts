import { CHAT_IDENTITY } from '#config';
import type { AttentionItem, Permission, Profile, Session } from '../host/rpc';
import { turnFor, type TurnInfo } from '../store/turn';
import type { TurnMark } from '../store/turnMarks';

/*
 * ticket 599: the "Your turn first" chat order. Chats whose next move is yours come first (approval, question, error, cut off, finished, in
 * the order of `CHAT_IDENTITY.turnOrder`), then AI working, then Not sure, then the rest. Within a rank the incoming (recency) order stays.
 */

const AFTER = 100;
export function turnRank(info: TurnInfo | null): number {
  if (!info) return AFTER + 3;
  if (info.turn === 'you') {
    const i = CHAT_IDENTITY.turnOrder.indexOf(info.cause);
    return i < 0 ? CHAT_IDENTITY.turnOrder.length : i;
  }
  return AFTER + (info.turn === 'ai' ? 0 : info.turn === 'unknown' ? 1 : 2);
}

/** A stable sort of `ids` by rank. */
export function sortByTurn(ids: readonly string[], rankOf: (id: string) => number): string[] {
  return ids.map((id, i) => ({ id, i, r: rankOf(id) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.id);
}

export function turnRanks(ids: readonly string[], facts: { sessions: Readonly<Record<string, Session>>; attention: readonly AttentionItem[]; profiles: readonly Profile[]; permissions?: Readonly<Record<string, Permission[]>> }, marks: Readonly<Record<string, TurnMark>>): (id: string) => number {
  const out = new Map<string, number>();
  for (const id of ids) {
    const s = facts.sessions[id];
    out.set(id, turnRank(s ? turnFor({ attention: [...facts.attention], messages: {}, profiles: [...facts.profiles], permissions: { ...facts.permissions } }, s, marks, 0) : null));
  }
  return (id) => out.get(id) ?? AFTER + 3;
}
