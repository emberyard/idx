import { SIDEBAR_COLUMN } from '#config';
import { parseQuestions } from '../chat/toolSteps';
import type { Permission } from '../host/rpc';
import type { WaitingChat } from '../store/needsYou';
import type { GlyphKind } from '../ui';

/*
 * ticket 1748: what a waiting chat asks, as ONE short reason word and one short line. The "Next up" line and the marked chat rows read this, so
 * they never disagree. The list itself (who waits, in which order) is store/needsYou.ts; this file only words one entry.
 */
export type WaitReason = keyof typeof SIDEBAR_COLUMN.nextUp.reason;

/** The reason word's id for a chat that waits: a plan request, a question, a failure, else an approval. */
export function waitReason(cause: WaitingChat['cause'], requests: readonly Pick<Permission, 'tool' | 'isQuestion' | 'elicitation'>[]): WaitReason {
  const p = requests[0];
  if (p) {
    if (p.tool === 'ExitPlanMode') return 'plan';
    if (p.isQuestion === true || p.tool === 'AskUserQuestion' || p.elicitation !== undefined) return 'question';
    return 'approve';
  }
  return cause === 'error' || cause === 'quiet' || cause === 'unsent' ? cause : cause === 'question' ? 'question' : 'approve';
}

/** The same word from a row's glyph kind (a row knows its glyph, a plan request is told by the request itself). */
export function reasonOfGlyph(kind: GlyphKind, requests: readonly Pick<Permission, 'tool' | 'isQuestion' | 'elicitation'>[] | undefined): WaitReason | null {
  if (kind === 'error') return 'error';
  if (kind === 'limit') return 'limit';
  if (kind === 'answer' || kind === 'input') return 'question';
  if (kind === 'plan') return 'plan';
  if (kind === 'approval' || kind === 'approval-safe' || kind === 'approval-serious') return requests?.[0] ? waitReason('permission', requests) : 'approve';
  return null;
}

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** What the chat asks, in one line (its request's title or question, or the error's first line); empty when it only says it waits (a terminal prompt). */
export function askLine(w: Pick<WaitingChat, 'requests' | 'attention' | 'session'>): string {
  const p = w.requests[0];
  if (p) {
    if (p.tool === 'AskUserQuestion' || p.isQuestion === true) {
      const q = parseQuestions(p.input)[0]?.question;
      if (q) return oneLine(q);
    }
    return oneLine(p.title ?? `Allow ${p.displayName ?? p.tool}?`);
  }
  return oneLine(w.attention?.summary ?? w.session.lastError ?? '');
}
