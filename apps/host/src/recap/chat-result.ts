import { PHONE_REMOTE } from '@idx/protocol/config';
import type { ChatResult, Session } from '@idx/protocol/schemas';
import { resultDetail, spokenSummary } from '@idx/protocol/spoken';
import type { Db } from '../db/database.js';
import { TEXT_OF_PARTS } from '../search/chat-search-index.js';

/*
 * IDX-674 P0: a chat's latest finished answer for the phone (result card, catch-up list) and later the native app's read-aloud.
 * Rules only, from the stored rows: the last reply's first sentences (`spokenSummary`), the turn summary row's files and time.
 * Read-only (never writes the database), no model, no process.
 */

type Part = { type: string; [k: string]: unknown };
const parseParts = (raw: string): Part[] => {
  try { const v: unknown = JSON.parse(raw); return Array.isArray(v) ? (v as Part[]) : []; } catch { return []; }
};
const R = PHONE_REMOTE.results;
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : 0);

interface Row { id: string; role: string; parts: string; ts: number }

export type ResultSession = Pick<Session, 'id' | 'projectId' | 'status' | 'kind' | 'archived'>;

export class ChatResultReader {
  constructor(private readonly db: Db) {}

  /** The latest finished answer of one chat; null while a turn runs, for a shell, or when nothing was answered since the last ask. */
  result(session: ResultSession, opts: { detail?: boolean } = {}): ChatResult | null {
    if (session.kind === 'shell' || session.status === 'working') return null;
    // The person's last ask (a user row with text: tool results are stored as user rows too and are not asks).
    const lastAsk = this.db.prepare(`SELECT MAX(ts) AS t FROM (SELECT ts, ${TEXT_OF_PARTS('parts')} AS x FROM messages
      WHERE session_id = ? AND role = 'user' AND parent_tool_use_id IS NULL) WHERE x IS NOT NULL AND trim(x) <> ''`).get(session.id) as { t: number | null };
    const since = lastAsk.t ?? 0;
    const rows = this.db.prepare(`SELECT id, role, parts, ts FROM messages WHERE session_id = ? AND ts >= ? AND parent_tool_use_id IS NULL AND role IN ('assistant', 'system')
      ORDER BY ts DESC, rowid DESC LIMIT 200`).all(session.id, since) as Row[];
    let reply: { row: Row; text: string } | null = null;
    let summary: { row: Row; parts: Part[] } | null = null;
    for (const r of rows) {
      const parts = parseParts(r.parts);
      if (!summary && r.role === 'system' && parts.some((p) => p.type === 'worked' || p.type === 'files_changed' || p.type === 'usage')) summary = { row: r, parts };
      if (!reply && r.role === 'assistant') {
        const text = parts.filter((p) => p.type === 'text' && typeof p.text === 'string').map((p) => p.text as string).join('\n').trim();
        if (text) reply = { row: r, text };
      }
      if (reply && summary) break;
    }
    if (!reply && !summary) return null;
    const sp = summary?.parts ?? [];
    const changed = sp.find((p) => p.type === 'files_changed');
    const worked = sp.find((p) => p.type === 'worked');
    const files = Array.isArray(changed?.files) ? (changed.files as Array<{ path?: unknown; add?: unknown; del?: unknown }>).filter((f) => typeof f.path === 'string' && f.path !== '') : [];
    const list = files.map((f) => ({ path: f.path as string, add: num(f.add), del: num(f.del) }));
    const out: ChatResult = {
      sessionId: session.id,
      projectId: session.projectId,
      replyId: reply?.row.id ?? null,
      summaryId: summary?.row.id ?? null,
      spokenSummary: spokenSummary(reply?.text),
      finishedAt: Math.max(summary?.row.ts ?? 0, reply?.row.ts ?? 0),
      outcome: session.status === 'error' ? 'failed' : 'done',
      files: {
        count: list.length,
        add: list.reduce((n, f) => n + f.add, 0),
        del: list.reduce((n, f) => n + f.del, 0),
        list: list.slice(0, R.filesMax),
        diff: changed?.diff === true,
      },
      workedMs: worked ? num(worked.durationMs) : null,
      steps: worked ? num(worked.toolCount) : null,
    };
    if (opts.detail) out.detail = resultDetail(reply?.text, this.shellRuns(session.id, since));
    return out;
  }

  /** IDX-746 P7: the turn's shell calls (any tool whose input has a `command` string) with whether each failed; stored rows only. A tool's result is stored as a `tool` row. */
  private shellRuns(sessionId: string, since: number): Array<{ command: string; failed: boolean }> {
    const rows = this.db.prepare(`SELECT role, parts FROM messages WHERE session_id = ? AND ts >= ? AND parent_tool_use_id IS NULL AND role IN ('assistant', 'user', 'tool')
      ORDER BY ts ASC, rowid ASC LIMIT ?`).all(sessionId, since, R.detail.rowsMax) as Array<{ role: string; parts: string }>;
    const calls = new Map<string, string>();
    const order: string[] = [];
    const failed = new Map<string, boolean>();
    for (const row of rows) {
      for (const p of parseParts(row.parts)) {
        if (p.type === 'tool_use' && typeof p.id === 'string') {
          const input = p.input as { command?: unknown } | null;
          if (input && typeof input === 'object' && typeof input.command === 'string') { calls.set(p.id, input.command); order.push(p.id); }
        } else if (p.type === 'tool_result' && typeof p.id === 'string') failed.set(p.id, p.isError === true);
      }
    }
    // A call with no result yet is not a run (it may still be going, or was cut off).
    return order.filter((id) => failed.has(id)).map((id) => ({ command: calls.get(id)!, failed: failed.get(id)! }));
  }

  /** Catch-up: the latest finished answer of each live chat that finished at or after `since`, newest first, at most `limit`. */
  results(sessions: readonly (ResultSession & Pick<Session, 'lastEventAt'>)[], since: number, limit: number): ChatResult[] {
    const out: ChatResult[] = [];
    const live = sessions.filter((s) => !s.archived && s.kind !== 'shell' && s.status !== 'working' && s.lastEventAt >= since)
      .sort((a, b) => b.lastEventAt - a.lastEventAt);
    for (const s of live) {
      const r = this.result(s);
      if (r && r.finishedAt >= since) out.push(r);
    }
    return out.sort((a, b) => b.finishedAt - a.finishedAt).slice(0, limit);
  }
}
