/**
 * The one reading of how full a chat's context window is, for the Mac and the phones. A reading older than the newest compaction describes a
 * window that no longer exists, so it is dropped: `ctx` is null and `updating` is true until the CLI reports again. Never the old figure, never 0.
 */
import type { ContextPart, Message, Part } from './schemas/entities.js';

export interface ContextRead { ctx: ContextPart | null; updating: boolean }

/** ticket 80: a reading without usable numbers is skipped (the meter shows the previous one). */
export const usableContext = (p: Part): p is ContextPart => p.type === 'context' && Number.isFinite(p.usedTokens) && Number.isFinite(p.maxTokens) && Number.isFinite(p.percentage);
// ticket 1608: a fresh start of a coordinator chat ends the old conversation's window just as a compaction does.
export const isCompactNotice = (p: Part): boolean => p.type === 'notice' && (p.kind === 'compact' || p.fresh !== undefined || p.cleared === true);

export function readContext(messages: readonly Message[]): ContextRead {
  for (let i = messages.length - 1; i >= 0; i--) {
    const parts = messages[i]?.parts ?? [];
    const c = parts.find(usableContext);
    if (c) return { ctx: c, updating: false };
    if (parts.some(isCompactNotice)) return { ctx: null, updating: true };
  }
  return { ctx: null, updating: false };
}
