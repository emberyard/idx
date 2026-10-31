import type { FileChange, Message } from '@idx/protocol/schemas';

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

/** The first one or two sentences of plain text: fenced code and headings left out, list markers removed. */
export function firstSentences(text: string, count = 2): string | null {
  const plain = text
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s.*$/gm, ' ')
    .replace(/^\s{0,3}([-*+]|\d+\.)\s+/gm, '')
    .replace(/\*\*|__/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain) return null;
  const sentences = plain.match(/[^.!?]+[.!?]+(?=\s|$)|[^.!?]+$/g) ?? [plain];
  const out = sentences.slice(0, count).join(' ').replace(/\s+/g, ' ').trim();
  return out.length > SUMMARY_MAX_CHARS ? `${out.slice(0, SUMMARY_MAX_CHARS - 1).trimEnd()}…` : out;
}

export interface ResultCard {
  sessionId: string;
  messageId: string;
  at: number;
  summary: string | null;
  files: FileChange[];
}

/** The latest finished answer of a chat: its summary and the files the turn changed (the last `files_changed` after it). */
export function latestResult(sessionId: string, messages: readonly Message[]): ResultCard | null {
  let answer: Message | null = null;
  let files: FileChange[] = [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i]!;
    if (m.role === 'user' && !m.queued) break;
    if (m.role !== 'assistant') continue;
    for (const p of m.parts) if (p.type === 'files_changed' && files.length === 0) files = p.files;
    if (!answer && m.parts.some((p) => p.type === 'text' && p.text.trim())) answer = m;
  }
  if (!answer) return null;
  return { sessionId, messageId: answer.id, at: answer.ts, summary: answerSummary(answer), files };
}
