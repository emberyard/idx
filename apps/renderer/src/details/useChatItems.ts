import { useMemo } from 'react';
import { buildTimeline, type TimelineItem } from '../chat/timeline';
import { useIdx } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import type { AgentItem } from './agentFacts';
import type { ItemRef } from './itemRef';

/** The chat's timeline as the thread builds it (the per-turn memo makes a second build cheap). */
export function useChatTimeline(chat: string | null): TimelineItem[] {
  const messages = useIdx((s) => (chat ? s.messages[chat] ?? EMPTY_MESSAGES : EMPTY_MESSAGES));
  const working = useIdx((s) => (chat ? s.sessions[chat]?.status === 'working' : false));
  return useMemo(() => buildTimeline(messages, working), [messages, working]);
}

export const agentItemsOf = (items: readonly TimelineItem[]): AgentItem[] => items.filter((i): i is AgentItem => i.kind === 'agent');
/** The agent call a reference names (its id is the Agent call's tool_use id), or undefined when it is not in the loaded transcript. */
export const resolveAgent = (items: readonly TimelineItem[], ref: ItemRef): AgentItem | undefined =>
  ref.kind === 'agent' ? agentItemsOf(items).find((i) => i.call.id === ref.id) : undefined;
export const agentRef = (item: AgentItem): ItemRef => ({ kind: 'agent', id: item.call.id });
