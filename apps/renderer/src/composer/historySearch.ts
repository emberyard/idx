import { COMPOSER, plainChatText } from '#config';

export interface HistoryHit { /** Index into the prompt list (oldest first). */ index: number; text: string }

/**
 * Ticket 352: Ctrl+R in the message box searches earlier prompts like the CLI's reverse search. `prompts` is oldest first (what Up walks);
 * hits come newest first. Case-insensitive substring, every word of the query must appear; an empty query lists the newest.
 */
export function searchPrompts(prompts: readonly string[], query: string, limit: number = COMPOSER.historySearchLimit): HistoryHit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const out: HistoryHit[] = [];
  for (let i = prompts.length - 1; i >= 0 && out.length < limit; i--) {
    const text = prompts[i]!;
    const low = text.toLowerCase();
    if (words.every((w) => low.includes(w))) out.push({ index: i, text });
  }
  return out;
}

/** One line for the list: the first non-empty line, with "(+N lines)" when the prompt has more. */
export function promptLabel(text: string): { label: string; more: number } {
  const lines = plainChatText(text).split('\n').filter((l) => l.trim() !== '');
  return { label: (lines[0] ?? '').trim(), more: Math.max(0, lines.length - 1) };
}
