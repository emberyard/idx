import { URGENT_ATTENTION_KINDS } from '@idx/protocol/config';
import type { Db } from '../db/database.js';

/**
 * IDX-1001: the number on a phone's icon. Same rule as the phone clients (`badgeCount` in phone-core and the web app):
 * one per chat that needs you (approve, answer, error) plus one per unread finished reply, skipping archived chats
 * and skipping a finished reply that is snoozed. Attention is one row per chat.
 */
export function phonePushBadge(db: Db): number {
  const urgent = URGENT_ATTENTION_KINDS.map(() => '?').join(',');
  const needs = db.prepare(
    `SELECT COUNT(*) AS n FROM attention a JOIN sessions s ON s.id = a.session_id
     WHERE s.archived = 0 AND s.kind <> 'shell' AND a.kind IN (${urgent})`,
  ).get(...URGENT_ATTENTION_KINDS) as { n: number };
  const unread = db.prepare(
    `SELECT COUNT(*) AS n FROM attention a JOIN sessions s ON s.id = a.session_id
     WHERE s.archived = 0 AND s.kind <> 'shell' AND a.kind = 'done'
       AND NOT EXISTS (SELECT 1 FROM chat_snoozes z WHERE z.session_id = a.session_id)`,
  ).get() as { n: number };
  return needs.n + unread.n;
}
