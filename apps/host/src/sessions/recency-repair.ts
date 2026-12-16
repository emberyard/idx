import type { Db } from '../db/database.js';

/** Ticket 1762: settings row that says the one-time recency repair ran. */
export const RECENCY_REPAIR_KEY = 'repair.recency.1762';

/**
 * Ticket 1762: before this fix, seeing a finished or failed chat moved its `last_event_at` to now, so quiet chats read as
 * just active. This puts back ONLY that column, ONLY for a chat whose recency is newer than its newest stored message,
 * and only when nothing is running or waiting. A chat with no message is left alone (nothing to measure against), and a
 * chat whose recency is not newer than its newest message is already right. Nothing is deleted; the pass runs once
 * (marker row) and running it again changes nothing. Returns how many chats it moved.
 */
export function repairRecency(db: Db, log: (msg: string) => void = () => undefined): number {
  const done = db.prepare('SELECT value FROM settings WHERE key = ?').get(RECENCY_REPAIR_KEY) as { value: string } | undefined;
  if (done) return 0;
  let moved = 0;
  db.transaction(() => {
    const r = db.prepare(`
      UPDATE sessions SET last_event_at = (SELECT MAX(m.ts) FROM messages m WHERE m.session_id = sessions.id)
      WHERE status NOT IN ('working', 'needs_you')
        AND EXISTS (SELECT 1 FROM messages m WHERE m.session_id = sessions.id)
        AND last_event_at > (SELECT MAX(m.ts) FROM messages m WHERE m.session_id = sessions.id)`).run();
    moved = r.changes;
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(RECENCY_REPAIR_KEY, String(Date.now()));
  })();
  if (moved > 0) log(`recency repair: ${moved} chat(s) put back to the time of their last message`);
  return moved;
}
