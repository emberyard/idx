import type { ChatResult, FileChange, Message } from '@idx/protocol/schemas';

/** Longest summary shown on a result card before it is cut (the full answer is one tap away). */
export const SUMMARY_MAX_CHARS = 280;

/**
 * IDX-674: the short spoken-length summary of a finished answer. IDX-674 P0 adds a host field for it (`spokenSummary`); until a
 * Mac sends one, the phone uses the same rule locally: the first one or two sentences of the answer's text, code left out.
 * Rules only, never a model call.
 */
export function answerSummary(m: Message): string | null {
  const host = (m as { spokenSummary?: unknown }).spokenSummary;
  if (typeof host === 'string' && host.trim()) return host.trim();
  const text = m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n');
  return firstSentences(text);
}

/** The first one or two sentences of plain text: fenced code, tables and headings left out, list and quote markers and link syntax removed. */
export function firstSentences(text: string, count = 2): string | null {
  const plain = text
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    // A table row (`| a | b |`) or its rule line is never a sentence: it printed as raw pipes on the Results screen.
    .replace(/^\s*\|.*$/gm, ' ')
    .replace(/^\s*:?-{3,}:?(\s*\|\s*:?-{3,}:?)*\s*$/gm, ' ')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s.*$/gm, ' ')
    .replace(/^\s{0,3}([-*+]|\d+\.)\s+/gm, '')
    .replace(/\*\*|__/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain) return null;
  // A sentence ends at . ! or ? followed by a space (or the end): "0.1.58" and "README.md" are not ends.
  const sentences = plain.split(/(?<=[.!?])\s+/).filter((x) => x.trim());
  const out = sentences.slice(0, count).join(' ').trim();
  return out.length > SUMMARY_MAX_CHARS ? `${out.slice(0, SUMMARY_MAX_CHARS - 1).trimEnd()}…` : out;
}

export interface ResultCard {
  sessionId: string;
  messageId: string;
  at: number;
  summary: string | null;
  files: FileChange[];
}

/**
 * Ticket 1819: the Mac's one-call answer (`session.results`) as the same cards the Results screen draws, keyed by chat. A chat the Mac
 * did not list has no entry. A reply with no written answer (`replyId` null) is not a result.
 */
export function cardsFromResults(results: readonly ChatResult[]): Record<string, ResultCard> {
  const out: Record<string, ResultCard> = {};
  for (const r of results) {
    if (r.replyId === null || out[r.sessionId]) continue;
    out[r.sessionId] = { sessionId: r.sessionId, messageId: r.replyId, at: r.finishedAt, summary: r.spokenSummary, files: r.files.list.map((f) => ({ path: f.path, add: f.add, del: f.del })) };
  }
  return out;
}

/** The latest finished answer of a chat: its summary and the files the turn changed (the last `files_changed` after it). */
export function latestResult(sessionId: string, messages: readonly Message[]): ResultCard | null {
  let answer: Message | null = null;
  let files: FileChange[] = [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i]!;
    if (m.parentToolUseId !== undefined) continue;
    if (m.role === 'user' && !m.queued) break;
    // The host sends a turn's summary (worked, files changed) as its own system message after the answer.
    if (m.role !== 'assistant' && m.role !== 'system') continue;
    for (const p of m.parts) if (p.type === 'files_changed' && files.length === 0) files = p.files;
    if (!answer && m.role === 'assistant' && m.parts.some((p) => p.type === 'text' && p.text.trim())) answer = m;
  }
  if (!answer) return null;
  return { sessionId, messageId: answer.id, at: answer.ts, summary: answerSummary(answer), files };
}
