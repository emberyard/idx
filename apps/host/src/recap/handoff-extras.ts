import { RECAP } from '@idx/protocol/config';
import type { ChatRecap, ContextEntry } from '@idx/protocol/schemas';

/** ticket 1936: the kinds worth carrying into a fresh chat (files, commands and links are already quoted or noise). */
const CARRIED: ReadonlySet<string> = new Set(['decision', 'goal', 'open']);

const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** A hand-off after weeks of work needs the decisions, not only the first and last asks. Stored lines only; nothing is made up. */
export function handoffExtras(entries: readonly ContextEntry[], summary: string | null | undefined): Pick<ChatRecap, 'compactSummary' | 'notes'> {
  const hand = (e: ContextEntry): number => (e.pinned ? 2 : e.origin !== 'observed' ? 1 : 0);
  const notes = entries.filter((e) => hand(e) > 0 || CARRIED.has(e.kind))
    .sort((a, b) => hand(b) - hand(a) || Number(b.kind === 'decision') - Number(a.kind === 'decision') || b.writtenAt - a.writtenAt)
    .slice(0, RECAP.handoffNotesMax)
    .map((e) => clip(e.text.replace(/\s+/g, ' ').trim(), RECAP.handoffNoteChars))
    .filter((t) => t !== '');
  const text = summary?.trim();
  return { ...(text ? { compactSummary: clip(text, RECAP.handoffSummaryChars) } : {}), ...(notes.length > 0 ? { notes } : {}) };
}
