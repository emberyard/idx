import { ATTENTION, URGENT_ATTENTION_KINDS } from './config.js';

/** One row the phone badge looks at. Archived chats and shell sessions never count. */
export interface PhoneBadgeRow {
  sessionId: string;
  kind: string;
  archived: boolean;
  sessionKind: string;
  snoozed: boolean;
  /** ticket 1918: a finished reply already seen is not unread. */
  seen?: boolean | undefined;
}

const urgent = new Set<string>(URGENT_ATTENTION_KINDS);

/**
 * The icon number: one per chat that needs you, plus one per unread finished reply.
 * A snoozed done-reply waits. Host SQL in `PHONE_BADGE_SQL` must match this.
 */
export function phoneBadgeCount(rows: readonly PhoneBadgeRow[]): number {
  const needs = new Set<string>();
  const unread = new Set<string>();
  for (const row of rows) {
    if (row.archived || row.sessionKind === 'shell') continue;
    if (urgent.has(row.kind)) needs.add(row.sessionId);
    else if (row.kind === 'done' && !row.snoozed && !row.seen) unread.add(row.sessionId);
  }
  return needs.size + unread.size;
}

/** The host query. Placeholders for the urgent kinds are bound by the caller, in `URGENT_ATTENTION_KINDS` order. */
export const PHONE_BADGE_SQL = {
  needs: `SELECT COUNT(*) AS n FROM attention a JOIN sessions s ON s.id = a.session_id
     WHERE s.archived = 0 AND s.kind <> 'shell' AND a.kind IN `,
  unread: `SELECT COUNT(*) AS n FROM attention a JOIN sessions s ON s.id = a.session_id
     WHERE s.archived = 0 AND s.kind <> 'shell' AND a.kind = 'done'
       AND a.session_id NOT IN (SELECT value FROM json_each(COALESCE((SELECT value FROM settings WHERE key = '${ATTENTION.seenKey}'), '[]')))
       AND NOT EXISTS (SELECT 1 FROM chat_snoozes z WHERE z.session_id = a.session_id)`,
} as const;
