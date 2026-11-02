import { LONG_CHAT } from '#config';
import type { TimelineItem } from './timeline';

type AgentItem = Extract<TimelineItem, { kind: 'agent' }>;

/** A run of idle or finished sub-agents that share one row. Failures and anything still running stay their own rows. */
export type FinishedAgentsItem = { kind: 'finished-agents'; id: string; items: AgentItem[] };
export type QuietItem = TimelineItem | FinishedAgentsItem;

/** A finished sub-agent with nothing to flag. A failure, a hook block, or a live run stays on its own. */
export function isQuietAgent(item: AgentItem): boolean {
  if (item.live) return false;
  if (item.call.isError) return false;
  const status = item.task?.status;
  if (status === 'failed' || status === 'running') return false;
  return true;
}

/** Consecutive quiet sub-agents (at least LONG_CHAT.foldAt) become one row, in the same order. Nothing else moves. */
export function foldFinishedAgents(items: readonly TimelineItem[]): QuietItem[] {
  const out: QuietItem[] = [];
  let buf: AgentItem[] = [];
  const flush = (): void => {
    if (buf.length >= LONG_CHAT.foldAt) out.push({ kind: 'finished-agents', id: `finished-agents:${buf[0]!.id}`, items: buf });
    else for (const item of buf) out.push(item);
    buf = [];
  };
  for (const item of items) {
    if (item.kind === 'agent' && isQuietAgent(item)) buf.push(item);
    else { flush(); out.push(item); }
  }
  flush();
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

export function markDividerScrolled(sessionId: string): void {
  const s = memory.get(sessionId);
  if (s) memory.set(sessionId, { ...s, scrolled: true });
}

/** Tests reset the window memory. */
export function resetLeaveMemory(): void {
  memory.clear();
}
