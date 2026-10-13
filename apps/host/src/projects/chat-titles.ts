import { DEFAULT_SESSION_TITLE, LEGACY_DEFAULT_SESSION_TITLES } from '@idx/protocol/config';
import type { Db } from '../db/database.js';
import { titleFromPrompt } from './sandbox.js';

/** The text of a stored user message (`parts` JSON), or '' when it has none. */
function promptText(parts: string): string {
  try {
    const list = JSON.parse(parts) as Array<{ type?: unknown; text?: unknown }>;
    return Array.isArray(list) ? list.filter((p) => p.type === 'text' && typeof p.text === 'string').map((p) => p.text as string).join(' ') : '';
  } catch {
    return '';
  }
}

/**
 * IDX-66 (every start, idempotent): a chat still called "New session" (a pre-rename default) or "New chat" while it already
 * has a prompt takes its first prompt as its title, the same rule the first send applies today; with no prompt yet, a
 * legacy title becomes "New chat". Returns how many chats were renamed. Only titles change; no message is touched.
 */
export function retitleUntitledChats(db: Db): number {
  const defaults = [DEFAULT_SESSION_TITLE, ...LEGACY_DEFAULT_SESSION_TITLES];
  const rows = db.prepare(`SELECT id, title FROM sessions WHERE kind != 'shell' AND title IN (${defaults.map(() => '?').join(', ')})`)
    .all(...defaults) as Array<{ id: string; title: string }>;
  const first = db.prepare("SELECT parts FROM messages WHERE session_id = ? AND role = 'user' ORDER BY ts, rowid LIMIT 5");
  const update = db.prepare('UPDATE sessions SET title = ? WHERE id = ?');
  let renamed = 0;
  db.transaction(() => {
    for (const r of rows) {
      const prompts = first.all(r.id) as Array<{ parts: string }>;
      const text = prompts.map((m) => promptText(m.parts)).find((t) => t.trim()) ?? '';
      const title = titleFromPrompt(text) || DEFAULT_SESSION_TITLE;
      if (title !== r.title) { update.run(title, r.id); renamed++; }
    }
  })();
  return renamed;
}
