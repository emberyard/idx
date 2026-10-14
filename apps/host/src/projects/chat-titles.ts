import { CHAT_TITLE, DEFAULT_SESSION_TITLE, LEGACY_DEFAULT_SESSION_TITLES } from '@idx/protocol/config';
import type { Db } from '../db/database.js';
import { titleFromPrompt } from './sandbox.js';
import { titleParts } from './chat-title.js';

/** The text of a stored user message (`parts` JSON), or '' when it has none. */
function promptText(parts: string): string {
  try {
    const list = JSON.parse(parts) as Array<{ type?: unknown; text?: unknown }>;
    return Array.isArray(list) ? list.filter((p) => p.type === 'text' && typeof p.text === 'string').map((p) => p.text as string).join(' ') : '';
  } catch {
    return '';
  }
}

const firstPrompts = (db: Db) => {
  const q = db.prepare("SELECT parts FROM messages WHERE session_id = ? AND role = 'user' ORDER BY ts, rowid LIMIT ?");
  return (sessionId: string): string[] => (q.all(sessionId, CHAT_TITLE.migration.promptsChecked) as Array<{ parts: string }>).map((m) => promptText(m.parts)).filter((t) => t.trim());
};

/**
 * IDX-66 (every start, idempotent): a chat still called "New session" (a pre-rename default) or "New chat" while it already
 * has a prompt takes its first prompt as its title (IDX-180: the short cleaned one), the same rule the first send applies;
 * with no prompt yet, a legacy title becomes "New chat". Returns how many chats were renamed. Only titles change; no message is touched.
 */
export function retitleUntitledChats(db: Db): number {
  const defaults = [DEFAULT_SESSION_TITLE, ...LEGACY_DEFAULT_SESSION_TITLES];
  const rows = db.prepare(`SELECT id, title FROM sessions WHERE kind != 'shell' AND title IN (${defaults.map(() => '?').join(', ')})`)
    .all(...defaults) as Array<{ id: string; title: string }>;
  const prompts = firstPrompts(db);
  const update = db.prepare("UPDATE sessions SET title = ?, title_source = 'auto-local', title_full = ? WHERE id = ?");
  let renamed = 0;
  db.transaction(() => {
    for (const r of rows) {
      const text = prompts(r.id)[0] ?? '';
      const { title, full } = text ? titleParts(text) : { title: DEFAULT_SESSION_TITLE, full: undefined };
      if (title !== r.title) { update.run(title, full ?? null, r.id); renamed++; }
    }
  })();
  return renamed;
}

/**
 * IDX-180 one-time sweep (every start, idempotent: it only looks at chats whose `title_source` is still NULL).
 * A title that EQUALS what an older build made from a first prompt (the 40-char cut, or a terminal import's 120-char cut) is
 * an auto title: it is shortened to the new clean title and the full cleaned text is kept in `title_full`. Every other
 * title (a rename, a CLI title, anything we cannot prove was automatic) is marked 'user' and never changed. Auto-named
 * sandbox projects follow the same rule. Only titles change; no message is touched. Returns how many chats were shortened.
 */
export function shortenAutoTitles(db: Db): { classified: number; shortened: number; projects: number } {
  const rows = db.prepare("SELECT id, project_id, title FROM sessions WHERE kind != 'shell' AND title_source IS NULL").all() as Array<{ id: string; project_id: string; title: string }>;
  if (rows.length === 0) return { classified: 0, shortened: 0, projects: 0 };
  const defaults = new Set([DEFAULT_SESSION_TITLE, ...LEGACY_DEFAULT_SESSION_TITLES]);
  const prompts = firstPrompts(db);
  const setSource = db.prepare('UPDATE sessions SET title_source = ?, title_full = ? WHERE id = ?');
  const setTitle = db.prepare("UPDATE sessions SET title = ?, title_source = 'auto-local', title_full = ? WHERE id = ?");
  const renameProject = db.prepare("UPDATE projects SET name = ? WHERE id = ? AND kind = 'sandbox' AND name = ?");
  const { legacyMax, importMax } = CHAT_TITLE.migration;
  let shortened = 0; let projects = 0;
  db.transaction(() => {
    for (const r of rows) {
      if (defaults.has(r.title.trim()) || !r.title.trim()) { setSource.run('auto-local', null, r.id); continue; }
      const made = prompts(r.id).find((t) => r.title === titleFromPrompt(t, legacyMax) || r.title === titleFromPrompt(t, importMax));
      if (made === undefined) { setSource.run('user', null, r.id); continue; }
      const { title, full } = titleParts(made);
      if (title === r.title) { setSource.run('auto-local', full ?? null, r.id); continue; }
      setTitle.run(title, full ?? r.title, r.id);
      shortened++;
      if (renameProject.run(title, r.project_id, r.title).changes > 0) projects++;
    }
  })();
  return { classified: rows.length, shortened, projects };
}
