import { resolveEndOfTurnLimits } from '#config';
import { useEffect, useMemo } from 'react';
import { splitCarried } from '../composer/switcher/carry';
import { useClient, useIdx, useIdxStore } from '../store/context';
import { loadMessages } from '../store/hydrate';
import type { IdxState } from '../store/store';
import { usePrefs } from '../theme/prefs';
import { EarlierRowsContext } from './earlierRows';
import { buildTimeline } from './timeline';
import { TranscriptRow } from './TranscriptRow';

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

/**
 * ticket 1266: a chat that went on in another agent reads as ONE conversation. Above its own messages, the earlier chats' own messages
 * are drawn exactly as they were (your bubbles, the agents' formatted replies, steps), each followed by its hand-over line; their actions
 * stay with those chats. The carried text is never drawn as a message.
 */
export function EarlierParts({ sessionId }: { sessionId: string }) {
  const client = useClient();
  const store = useIdxStore();
  const chainKey = useIdx((s) => ancestorsOf(s, sessionId).join('|'));
  const chain = useMemo(() => (chainKey ? chainKey.split('|') : []), [chainKey]);
  useEffect(() => {
    for (const id of chain) if (!store.getState().messagesLoad[id]) void loadMessages(client, store, id);
  }, [chain, client, store]);
  if (chain.length === 0) return null;
  return (
    <EarlierRowsContext.Provider value>
      <div data-earlier-parts className="flex flex-col gap-transcript">
        {chain.map((id) => <EarlierChat key={id} sessionId={id} />)}
      </div>
    </EarlierRowsContext.Provider>
  );
}

function EarlierChat({ sessionId }: { sessionId: string }) {
  const messages = useIdx((s) => s.messages[sessionId]);
  const endSeconds = usePrefs((p) => p.endOfTurnSeconds);
  const endSteps = usePrefs((p) => p.endOfTurnSteps);
  const items = useMemo(() => (messages ? buildTimeline(messages, false, resolveEndOfTurnLimits(endSeconds, endSteps), false) : []), [messages, endSeconds, endSteps]);
  return (
    <div data-earlier-chat={sessionId} className="flex flex-col gap-transcript">
      {items.map((item) => (
        <div key={item.id} data-row-id={`earlier-${item.id}`}><TranscriptRow item={item} sessionId={sessionId} latest={false} enter={false} /></div>
      ))}
    </div>
  );
}

/** True when this chat continues an earlier one (its empty state is the earlier part, never "No messages yet"). */
export const useHasEarlier = (sessionId: string | null): boolean => useIdx((s) => (sessionId ? parentOf(s, sessionId) !== null : false));

/** One earlier leg of a chat that went on in other agents: which chat, which agent and model it ran on (read from the hand-over). */
export interface EarlierLeg { sessionId: string; cli: string; model: string | null }

function packOf(s: Pick<IdxState, 'carryBySession' | 'messages'>, sessionId: string): string | null {
  const pending = s.carryBySession[sessionId];
  if (pending) return pending.text;
  const first = (s.messages[sessionId] ?? []).find((m) => m.role === 'user' && m.parentToolUseId === undefined);
  return first ? first.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n') : null;
}

/** The earlier legs of this chat, oldest first (each named by the hand-over that followed it). */
export function earlierLegs(s: Pick<IdxState, 'carryBySession' | 'messages'>, sessionId: string): EarlierLeg[] {
  const chain = [...ancestorsOf(s, sessionId), sessionId];
  const out: EarlierLeg[] = [];
  for (let i = 0; i < chain.length - 1; i++) {
    const text = packOf(s, chain[i + 1]!);
    const parts = text ? splitCarried(text) : null;
    if (parts) out.push({ sessionId: chain[i]!, cli: parts.cli, model: parts.model });
  }
  return out;
}
