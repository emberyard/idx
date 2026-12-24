import { splitCarried } from '../composer/switcher/carry';
import type { IdxState } from '../store/store';

/** How many hand-overs back a chat reads its earlier parts (A → B → C … beyond this the hand-over line still links the earlier chat). */
const MAX_HOPS = 8;

/** The chat this one went on from: read from the carried part it is about to send, or from its first message once sent. */
export function parentOf(s: Pick<IdxState, 'carryBySession' | 'messages'>, sessionId: string): string | null {
  const pending = s.carryBySession[sessionId];
  if (pending) return splitCarried(pending.text)?.parentId ?? null;
  const first = (s.messages[sessionId] ?? []).find((m) => m.role === 'user' && m.parentToolUseId === undefined);
  const text = first?.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n') ?? '';
  return text ? splitCarried(text)?.parentId ?? null : null;
}

/** The chats this one continues, oldest first. A chat whose messages are not loaded yet ends the walk until they are. */
export function ancestorsOf(s: Pick<IdxState, 'carryBySession' | 'messages'>, sessionId: string): string[] {
  const out: string[] = [];
  let at: string | null = parentOf(s, sessionId);
  while (at && out.length < MAX_HOPS && !out.includes(at) && at !== sessionId) {
    out.unshift(at);
    if (!s.messages[at]) break;
    at = parentOf(s, at);
  }
  return out;
}
