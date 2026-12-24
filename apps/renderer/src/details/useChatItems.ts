import { BACKGROUND_REPLY } from '#config';
import { useMemo } from 'react';
import { taskEnd } from '../chat/taskEnds';
import { buildTimeline, type TimelineItem } from '../chat/timeline';
import { useMessageFacts } from '../chat/useMessageFacts';
import { useIdx } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import type { ToolCall } from '../chat/timeline';
import type { AgentItem } from './agentFacts';
import type { ItemKind, ItemRef } from './itemRef';
import { allCalls, chatFiles, findCall, kindOfCall, refOfCall } from './itemKinds';

/** The chat's timeline as the thread builds it (the per-turn memo makes a second build cheap). */
export function useChatTimeline(chat: string | null): TimelineItem[] {
  const messages = useIdx((s) => (chat ? s.messages[chat] ?? EMPTY_MESSAGES : EMPTY_MESSAGES));
  const working = useIdx((s) => (chat ? s.sessions[chat]?.status === 'working' : false));
  return useMemo(() => buildTimeline(messages, working), [messages, working]);
}

/** The same rows for a reader that never shows the agent's words (its sub-agents, their steps): not built again on every streamed token. */
export function useChatFacts(chat: string | null): TimelineItem[] {
  const messages = useMessageFacts(chat);
  const working = useIdx((s) => (chat ? s.sessions[chat]?.status === 'working' : false));
  return useMemo(() => buildTimeline(messages, working), [messages, working]);
}

export const agentItemsOf = (items: readonly TimelineItem[]): AgentItem[] => items.filter((i): i is AgentItem => i.kind === 'agent');
/** The agent call a reference names (its id is the Agent call's tool_use id), or undefined when it is not in the loaded transcript. */
export const resolveAgent = (items: readonly TimelineItem[], ref: ItemRef): AgentItem | undefined =>
  ref.kind === 'agent' ? agentItemsOf(items).find((i) => i.call.id === ref.id) : undefined;
export const agentRef = (item: AgentItem): ItemRef => ({ kind: 'agent', id: item.call.id });

/** What a reference resolves to in the loaded transcript. `todos` always resolves: the view reads the chat's checklist itself. */
export type Resolved =
  | { kind: 'agent'; item: AgentItem }
  | { kind: 'output' | 'diff' | 'plan'; call: ToolCall; live: boolean }
  | { kind: 'todos' }
  | { kind: 'file'; path: string }
  | { kind: 'job'; taskId: string }
  | { kind: 'reply'; id: string; title: string; text: string; failed: boolean };

export function resolveItem(items: readonly TimelineItem[], ref: ItemRef): Resolved | undefined {
  if (ref.kind === 'agent') { const item = resolveAgent(items, ref); return item ? { kind: 'agent', item } : undefined; }
  if (ref.kind === 'todos') return { kind: 'todos' };
  if (ref.kind === 'file') return { kind: 'file', path: ref.id };
  // ticket 1410: the view finds the job in the chat itself (its row can arrive after the tab was restored).
  if (ref.kind === 'job') return { kind: 'job', taskId: ref.id };
  // ticket 1724: a finished reply is a notice row of the thread; its text is read from the stored row.
  if (ref.kind === 'reply') {
    const row = items.find((i) => i.kind === 'notice' && i.id === ref.id);
    return row && row.kind === 'notice' && row.part.detail ? { kind: 'reply', id: ref.id, title: row.part.kind === 'task_done' && taskEnd(row.part).generic ? BACKGROUND_REPLY.endTitle(taskEnd(row.part).name ?? row.part.title, taskEnd(row.part).verb) : row.part.title, text: row.part.detail, failed: row.part.tone === 'error' } : undefined;
  }
  const hit = findCall(items, ref.id);
  return hit ? { kind: ref.kind, call: hit.call, live: hit.live } : undefined;
}

/** The chat's items of one kind in thread order: what [ and ] step through. */
export function itemsOfKind(items: readonly TimelineItem[], kind: ItemKind, root = ''): ItemRef[] {
  if (kind === 'agent') return agentItemsOf(items).map(agentRef);
  if (kind === 'todos' || kind === 'job' || kind === 'reply') return [];
  if (kind === 'file') return chatFiles(items, root).map((id) => ({ kind: 'file' as const, id }));
  return allCalls(items).filter((c) => kindOfCall(c.call) === kind).flatMap((c) => { const r = refOfCall(c.call); return r ? [r] : []; });
}
