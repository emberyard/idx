import { randomUUID } from 'node:crypto';
import type { ReviewComment, ReviewMark } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';

/**
 * IDX-1166 lane B: the owner's review of a chat, stored by the host (tables of migration v54). Accepted marks, line comments and the
 * pending note. No file and no git is touched here.
 */

export interface NoteEntry {
  path: string;
  /** `file` = the whole file was put back; `hunk` = one change. */
  kind: 'file' | 'hunk';
  /** The sentence for the agent, built when the revert ran (so a later rename of words never changes a note already kept). */
  sentence: string;
  /** Undo token of the revert (an undone revert removes its entry). */
  token: string;
  at: number;
}

interface CommentRow { id: string; session_id: string; path: string; side: 'old' | 'new'; line: number; end_line: number; line_text: string; text: string; state: 'draft' | 'sent' | 'resolved'; message_id: string | null; at: number }

const toComment = (r: CommentRow): ReviewComment => {
  let lineText: string[] = [];
  try { const v: unknown = JSON.parse(r.line_text); if (Array.isArray(v)) lineText = v.filter((x): x is string => typeof x === 'string'); } catch { /* an unreadable quote is no quote */ }
  return {
    id: r.id, path: r.path, side: r.side, line: r.line, endLine: r.end_line, lineText, text: r.text, state: r.state,
    ...(r.message_id === null ? {} : { messageId: r.message_id }), at: r.at,
  };
};

export class ReviewStore {
  constructor(private readonly db: Db, private readonly now: () => number) {}

  // ---- accepted marks ----

  accepted(sessionId: string): ReviewMark[] {
    const rows = this.db.prepare('SELECT path, hunk_hash FROM review_marks WHERE session_id = ? ORDER BY at, path, hunk_hash').all(sessionId) as Array<{ path: string; hunk_hash: string }>;
    return rows.map((r) => ({ path: r.path, ...(r.hunk_hash === '' ? {} : { hunkHash: r.hunk_hash }) }));
  }

  setMark(sessionId: string, path: string, hunkHash: string | undefined, on: boolean): void {
    const h = hunkHash ?? '';
    if (on) this.db.prepare('INSERT OR REPLACE INTO review_marks (session_id, path, hunk_hash, at) VALUES (?, ?, ?, ?)').run(sessionId, path, h, this.now());
    else if (hunkHash === undefined) this.db.prepare('DELETE FROM review_marks WHERE session_id = ? AND path = ?').run(sessionId, path); // un-accepting the file clears its hunks too
    else this.db.prepare('DELETE FROM review_marks WHERE session_id = ? AND path = ? AND hunk_hash = ?').run(sessionId, path, h);
  }

  // ---- comments ----

  comments(sessionId: string): ReviewComment[] {
    return (this.db.prepare('SELECT * FROM review_comments WHERE session_id = ? ORDER BY at, rowid').all(sessionId) as CommentRow[]).map(toComment);
  }

  comment(sessionId: string, id: string): ReviewComment | undefined {
    const r = this.db.prepare('SELECT * FROM review_comments WHERE session_id = ? AND id = ?').get(sessionId, id) as CommentRow | undefined;
    return r ? toComment(r) : undefined;
  }

  countComments(sessionId: string): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM review_comments WHERE session_id = ?').get(sessionId) as { n: number }).n;
  }

  addComment(sessionId: string, c: { id?: string | undefined; path: string; side: 'old' | 'new'; line: number; endLine: number; lineText: readonly string[]; text: string }): ReviewComment {
    const id = c.id ?? randomUUID();
    this.db.prepare(`INSERT INTO review_comments (id, session_id, path, side, line, end_line, line_text, text, state, message_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', NULL, ?)`)
      .run(id, sessionId, c.path, c.side, c.line, c.endLine, JSON.stringify(c.lineText), c.text, this.now());
    return this.comment(sessionId, id)!;
  }

  editComment(sessionId: string, id: string, text: string): ReviewComment | undefined {
    this.db.prepare('UPDATE review_comments SET text = ? WHERE session_id = ? AND id = ?').run(text, sessionId, id);
    return this.comment(sessionId, id);
  }

  deleteComment(sessionId: string, id: string): boolean {
    return this.db.prepare('DELETE FROM review_comments WHERE session_id = ? AND id = ?').run(sessionId, id).changes > 0;
  }

  setState(sessionId: string, id: string, state: 'draft' | 'sent' | 'resolved'): ReviewComment | undefined {
    this.db.prepare('UPDATE review_comments SET state = ? WHERE session_id = ? AND id = ?').run(state, sessionId, id);
    return this.comment(sessionId, id);
  }

  markSent(sessionId: string, ids: readonly string[], messageId: string): void {
    const up = this.db.prepare("UPDATE review_comments SET state = 'sent', message_id = ? WHERE session_id = ? AND id = ?");
    this.db.transaction(() => { for (const id of ids) up.run(messageId, sessionId, id); })();
  }

  /** A message IDX held got its real id when the agent read it. */
  moveMessage(sessionId: string, from: string, to: string): void {
    this.db.prepare('UPDATE review_comments SET message_id = ? WHERE session_id = ? AND message_id = ?').run(to, sessionId, from);
  }

  /** The comments a user message carried, in the order they were numbered. */
  sentWith(sessionId: string, messageId: string): ReviewComment[] {
    return (this.db.prepare('SELECT * FROM review_comments WHERE session_id = ? AND message_id = ? ORDER BY at, rowid').all(sessionId, messageId) as CommentRow[]).map(toComment);
  }

  // ---- the note ----

  note(sessionId: string): { text: string; entries: NoteEntry[] } | null {
    const r = this.db.prepare('SELECT text, files_json FROM review_notes WHERE session_id = ?').get(sessionId) as { text: string; files_json: string } | undefined;
    if (!r) return null;
    let entries: NoteEntry[] = [];
    try { const v: unknown = JSON.parse(r.files_json); if (Array.isArray(v)) entries = v as NoteEntry[]; } catch { /* the text still stands */ }
    return { text: r.text, entries };
  }

  setNote(sessionId: string, text: string, entries: readonly NoteEntry[]): void {
    if (entries.length === 0) { this.clearNote(sessionId); return; }
    this.db.prepare('INSERT OR REPLACE INTO review_notes (session_id, text, files_json, at) VALUES (?, ?, ?, ?)').run(sessionId, text, JSON.stringify(entries), this.now());
  }

  clearNote(sessionId: string): void {
    this.db.prepare('DELETE FROM review_notes WHERE session_id = ?').run(sessionId);
  }

  /** Everything of a chat (it was deleted; the cascade does the same when the session row goes). */
  removeSession(sessionId: string): void {
    for (const t of ['review_marks', 'review_comments', 'review_notes']) this.db.prepare(`DELETE FROM ${t} WHERE session_id = ?`).run(sessionId);
  }
}
