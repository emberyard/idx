import { sameEntries } from './streamedRows';
import type { TimelineItem } from './timeline';

type AgentItem = Extract<TimelineItem, { kind: 'agent' }>;

/** ONE block for the sub-agents a reply started, at the place of the first of them. The rows inside are the agents themselves, in thread order. */
export type AgentsBlockItem = { kind: 'agents-block'; id: string; items: AgentItem[] };
export type QuietItem = TimelineItem | AgentsBlockItem;

const blockCache = new WeakMap<AgentItem, AgentsBlockItem>();
/**
 * Sub-agent runs of one reply (everything between two messages of the person's) become one block, where the first of them stood. Nothing else moves.
 * A single run still gets the block, so a chat reads the same with one agent or six.
 */
export function groupAgents(items: readonly TimelineItem[]): QuietItem[] {
  const out: QuietItem[] = [];
  const blocks: number[] = [];
  let block: AgentsBlockItem | null = null;
  for (const item of items) {
    if (item.kind === 'user') block = null;
    if (item.kind !== 'agent') { out.push(item); continue; }
    if (!block) { block = { kind: 'agents-block', id: `agents:${item.id}`, items: [] }; blocks.push(out.length); out.push(block); }
    block.items.push(item);
  }
  // Same runs as last time = the same block object (the row memo holds).
  for (const i of blocks) {
    const made = out[i] as AgentsBlockItem;
    const hit = blockCache.get(made.items[0]!);
    if (hit && sameEntries(hit.items, made.items)) out[i] = hit; else blockCache.set(made.items[0]!, made);
  }
  return out;
}

export interface LeaveState {
  /** Last message id seen while this chat was in front and the window was focused. null = the chat was empty. */
  seenId: string | null;
  /** First message id that arrived while away. null = nothing new. */
  dividerId: string | null;
  /** The transcript already scrolled to the divider once. */
  scrolled: boolean;
  present: boolean;
}

/** First timeline row that belongs to `messageId`, so the divider can sit above it. */
export function itemOwnsMessage(itemId: string, messageId: string): boolean {
  return itemId === messageId || itemId.startsWith(`${messageId}-`) || itemId.startsWith(`work-${messageId}`);
}

/**
 * ticket 802: while you are here, the watermark follows the last message. Leaving freezes it.
 * Coming back marks the first message after that watermark, once. Later messages do not move the mark.
 */
export function stepLeave(prev: LeaveState | undefined, present: boolean, ids: readonly string[]): LeaveState {
  const last = ids.at(-1) ?? null;
  if (!prev) return { seenId: last, dividerId: null, scrolled: true, present };
  if (!present) return { ...prev, present: false };
  if (!prev.present) {
    const at = prev.seenId === null ? -1 : ids.indexOf(prev.seenId);
    const lost = prev.seenId !== null && at < 0;
    const next = lost ? undefined : ids[at + 1];
    const dividerId = prev.dividerId && ids.includes(prev.dividerId) ? prev.dividerId : next ?? null;
    const fresh = dividerId !== null && dividerId !== prev.dividerId;
    return { seenId: last, dividerId, scrolled: fresh ? false : prev.scrolled, present: true };
  }
  return { ...prev, present: true, seenId: last };
}

const memory = new Map<string, LeaveState>();

/** Per chat, for this window only. The first call counts as already here (no divider for history you open). */
export function leaveMemory(sessionId: string, present: boolean, ids: readonly string[]): LeaveState {
  const next = stepLeave(memory.get(sessionId), present, ids);
  memory.set(sessionId, next);
  return next;
}

/** The last row the person saw in a chat they left: the line "new since you left" sits under it. */
export const lastSeenRow = (sessionId: string): string | null => memory.get(sessionId)?.seenId ?? null;

/** Tests reset the window memory. */
export function resetLeaveMemory(): void {
  memory.clear();
}
