import { TURN } from '#config';

/** What the person marked on one chat (kept in the renderer prefs, local only). */
export interface TurnMark {
  /** "Come back to this": when it was flagged. Sticky until the person replies in the chat or clears it. */
  flagAt?: number;
  /** A reminder time for the flag. */
  remindAt?: number;
  /** "Mark as handled": the chat's last event at that moment; a newer event reopens it. */
  handledAt?: number;
}

/** Marks as stored: drop the empty ones and keep the newest `TURN.flag.max`. */
export function pruneMarks(marks: Readonly<Record<string, TurnMark>>): Record<string, TurnMark> {
  const entries = Object.entries(marks).filter(([, m]) => m.flagAt !== undefined || m.handledAt !== undefined);
  entries.sort((a, b) => Math.max(b[1].flagAt ?? 0, b[1].handledAt ?? 0) - Math.max(a[1].flagAt ?? 0, a[1].handledAt ?? 0));
  return Object.fromEntries(entries.slice(0, TURN.flag.max));
}
