import { CONTEXT_REVIEW } from './config.js';
import type { ContextReviewFlag } from './schemas/context-review.js';

/**
 * Ticket 757 slice 2. Rules only, no model.
 * A path named in the text that `inRepo` rejects, a ticket key whose newest memory line is newer than `at`,
 * and (compaction only) a decision line dated after `at`.
 */

export interface ReviewMemoryLine {
  kind: string;
  text: string;
  at: number;
}

const pathRe = (): RegExp => new RegExp(CONTEXT_REVIEW.pathPattern.source, 'g');
const keyRe = (): RegExp => new RegExp(CONTEXT_REVIEW.ticketPattern.source, 'g');

/** File paths named in the text, in order, without duplicates. URLs are skipped. */
export function mentionedPaths(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(pathRe())) {
    const path = m[1];
    if (!path || seen.has(path)) continue;
    const at = m.index ?? 0;
    const before = text.slice(Math.max(0, at - 8), at);
    if (before.includes('://')) continue;
    seen.add(path);
    out.push(path);
    if (out.length >= CONTEXT_REVIEW.pathMax) break;
  }
  return out;
}

export function ticketKeysInText(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(keyRe())) {
    const key = m[1];
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

export function reviewContextFlags(input: {
  text: string;
  inRepo: (path: string) => boolean;
  memory: readonly ReviewMemoryLine[];
  at: number;
  compaction: boolean;
}): ContextReviewFlag[] {
  const flags: ContextReviewFlag[] = [];
  for (const path of mentionedPaths(input.text)) {
    let inside = false;
    try { inside = input.inRepo(path); } catch { inside = false; }
    if (!inside) flags.push({ kind: 'missing-path', detail: path });
  }
  for (const key of ticketKeysInText(input.text)) {
    let newest: ReviewMemoryLine | null = null;
    for (const line of input.memory) {
      if (!line.text.includes(key)) continue;
      if (!newest || line.at > newest.at) newest = line;
    }
    if (newest && newest.at > input.at) flags.push({ kind: 'newer-note', detail: key });
  }
  if (input.compaction) {
    for (const line of input.memory) {
      if (line.kind === 'decision' && line.at > input.at) {
        flags.push({ kind: 'decision-after', detail: line.text.slice(0, CONTEXT_REVIEW.decisionDetailMax) });
        break;
      }
    }
  }
  return flags.slice(0, CONTEXT_REVIEW.flagMax);
}
