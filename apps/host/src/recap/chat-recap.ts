import { DAY_MS, RECAP, SUGGEST } from '@idx/protocol/config';
import type { ChatRecap, ChatSuggestion, MergedChat, RecapPr, Session, SuggestParams } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';
import { TEXT_OF_PARTS } from '../search/chat-search-index.js';

/*
 * IDX-705: what the recap card, the New chat suggestions and auto-park read, straight from the chat's stored rows. Rules only:
 * quotes, counts and patterns; no model, no network, no process. Read-only (never writes the database).
 */

type Part = { type: string; [k: string]: unknown };
const parseParts = (raw: string): Part[] => {
  try { const v: unknown = JSON.parse(raw); return Array.isArray(v) ? (v as Part[]) : []; } catch { return []; }
};
const cut = (s: string, n: number): string => (s.length <= n ? s : s.slice(0, n));
const firstMatch = (re: RegExp, text: string): RegExpExecArray | null => { const r = new RegExp(re.source, re.flags.replace('g', '')); return r.exec(text); };

/** Every ticket key in a text, in order of appearance. Used only on what the person types in a New chat box; never on a chat's own messages or titles (a chat's ticket is its stored label). */
export function ticketKeys(text: string): string[] {
  return [...new Set(text.match(new RegExp(RECAP.ticketPattern.source, 'g')) ?? [])];
}

/** The ticket in a chat's stored labels JSON (`sessions.labels`), upper case; undefined when none or unreadable. The one place a chat's ticket is read from a row. */
export function labelTicketOf(raw: string | null | undefined): string | undefined {
  try { const t = (JSON.parse(raw ?? '{}') as { ticket?: unknown }).ticket; return typeof t === 'string' && t !== '' ? t.toUpperCase() : undefined; } catch { return undefined; }
}

/** Branch-like tokens (feat/IDX-705-x) in a text. */
export function branchTokens(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(new RegExp(SUGGEST.branchPattern.source, 'gi'))) {
    const b = m[1]!.replace(/[.,;:)]+$/, '');
    if (!out.includes(b)) out.push(b);
  }
  return out;
}

/** The typed words a match may use: lower case, letters and digits, no stop words, no ticket or branch parts, at most `maxWords`. */
export function matchWords(text: string): string[] {
  const stripped = text.replace(new RegExp(RECAP.ticketPattern.source, 'g'), ' ').replace(new RegExp(SUGGEST.branchPattern.source, 'gi'), ' ').replace(/https?:\/\/\S+/g, ' ');
  const out: string[] = [];
  for (const w of stripped.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (Array.from(w).length < SUGGEST.minWordChars || /^\d+$/.test(w) || SUGGEST.stopWords.includes(w) || out.includes(w)) continue;
    out.push(w);
    if (out.length >= SUGGEST.maxWords) break;
  }
  return out;
}

/** An FTS5 phrase from free text: its letter/digit tokens, quoted (so no operator can get in). */
const phrase = (s: string): string | null => {
  const toks = s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return toks.length === 0 ? null : `"${toks.join(' ')}"`;
};

interface ToolUse { id: string; command: string; ts: number }

export class ChatRecapReader {
  constructor(private readonly db: Db) {}

  private texts(sessionId: string, role: 'user' | 'assistant', order: 'ASC' | 'DESC', limit: number): string[] {
    const rows = this.db.prepare(`SELECT t FROM (SELECT ${TEXT_OF_PARTS('parts')} AS t, ts, rowid AS r FROM messages
      WHERE session_id = ? AND role = ? AND parent_tool_use_id IS NULL) WHERE t IS NOT NULL AND trim(t) <> '' ORDER BY ts ${order}, r ${order} LIMIT ?`).all(sessionId, role, limit) as Array<{ t: string }>;
    return rows.map((r) => cut(r.t, RECAP.textMaxChars));
  }

  /** The recap's facts for one chat. `transcriptPath` comes from the caller (only the session service knows the account's folder). */
  recap(session: Pick<Session, 'id' | 'kind' | 'labels'>, transcriptPath: string | null): ChatRecap {
    const id = session.id;
    const firstAsks = this.texts(id, 'user', 'ASC', RECAP.asksScanned);
    const lastAsks = this.texts(id, 'user', 'DESC', RECAP.asksScanned).reverse();
    const lastReply = this.texts(id, 'assistant', 'DESC', 1)[0] ?? null;
    // The chat's ticket is its stored label (from its git branch, or a key the person typed in a title they set). Never read from message text or an app-made title.
    const ticket = session.labels?.ticket ?? null;
    const messageCount = (this.db.prepare('SELECT COUNT(*) AS n FROM messages WHERE session_id = ?').get(id) as { n: number }).n;
    const compacted = this.db.prepare(`SELECT 1 FROM messages WHERE session_id = ? AND role = 'system' AND parts LIKE '%"kind":"compact"%' LIMIT 1`).get(id) !== undefined;
    return { sessionId: id, kind: session.kind, firstAsks, lastAsks, lastReply, files: this.files(id), ticket, pr: this.pr(id), contextTokens: this.contextTokens(id), compacted, transcriptPath, messageCount };
  }

  private files(id: string): ChatRecap['files'] {
    const rows = this.db.prepare(`SELECT parts FROM messages WHERE session_id = ? AND role = 'system' AND parts LIKE '%"files_changed"%' ORDER BY ts`).all(id) as Array<{ parts: string }>;
    const byPath = new Map<string, { add: number; del: number }>();
    for (const r of rows) {
      for (const p of parseParts(r.parts)) {
        if (p.type !== 'files_changed' || !Array.isArray(p.files)) continue;
        for (const f of p.files as Array<{ path?: unknown; add?: unknown; del?: unknown }>) {
          if (typeof f.path !== 'string' || f.path === '') continue;
          const was = byPath.get(f.path) ?? { add: 0, del: 0 };
          byPath.set(f.path, { add: was.add + (Number(f.add) || 0), del: was.del + (Number(f.del) || 0) });
        }
      }
    }
    let add = 0; let del = 0;
    for (const v of byPath.values()) { add += v.add; del += v.del; }
    return { count: byPath.size, add, del, paths: [...byPath.keys()].slice(-RECAP.pathsMax) };
  }

  /** The prompt size of the last call the CLI reported. 0 or no usage row = not reported. */
  private contextTokens(id: string): number | null {
    const rows = this.db.prepare(`SELECT parts FROM messages WHERE session_id = ? AND role = 'system' AND parts LIKE '%"type":"usage"%' ORDER BY ts DESC LIMIT 3`).all(id) as Array<{ parts: string }>;
    for (const r of rows) {
      const u = parseParts(r.parts).find((p) => p.type === 'usage');
      if (!u) continue;
      const n = typeof u.lastInputTokens === 'number' ? u.lastInputTokens : typeof u.inputTokens === 'number' ? u.inputTokens : 0;
      return n > 0 ? n : null;
    }
    return null;
  }

  /** The newest PR link the chat mentions, and whether the chat merged it itself. Reads only the newest `RECAP.scanRows` rows. */
  private pr(id: string): RecapPr | null {
    const rows = this.db.prepare(`SELECT parts FROM (SELECT parts, ts, rowid AS r FROM messages WHERE session_id = ? ORDER BY ts DESC, rowid DESC LIMIT ?)
      WHERE parts LIKE '%github.com/%/pull/%' ORDER BY ts DESC, r DESC LIMIT 40`).all(id, RECAP.scanRows) as Array<{ parts: string }>;
    let url: string | null = null;
    let number: number | undefined;
    for (const r of rows) {
      const all = [...r.parts.matchAll(new RegExp(RECAP.prPattern.source, 'g'))];
      const last = all[all.length - 1];
      if (last) { url = last[0]; number = Number(last[1]); break; }
    }
    const merge = this.merges([id]).get(id);
    const link = url ?? merge?.url ?? null;
    if (!link) return null;
    const merged = merge !== undefined && (merge.number === undefined || number === undefined || merge.number === number);
    return { url: link,...(number !== undefined ? { number } : merge?.number !== undefined ? { number: merge.number } : {}), merged, ...(merged ? { mergedAt: merge!.at } : {}) };
  }

  /**
   * `gh pr merge` calls (not `--auto`) whose result did not fail, newest per chat. `ids` = only these chats; absent = every live chat.
   * IDX-1834: per chat, the newest rows only (`RECAP.scanRows`), merge commands newest first, and the first one with a successful result wins.
   * A result is read from the few rows after its call through the (session, ts) index, never by a text scan of the whole chat per call.
   */
  private merges(ids?: readonly string[]): Map<string, { at: number; number?: number; url?: string }> {
    const sids = ids ?? (this.db.prepare('SELECT id FROM sessions WHERE archived = 0').all() as Array<{ id: string }>).map((r) => r.id);
    const out = new Map<string, { at: number; number?: number; url?: string }>();
    const newest = this.db.prepare(`SELECT parts, ts FROM (SELECT parts, ts, role, rowid AS r FROM messages WHERE session_id = ? ORDER BY ts DESC, rowid DESC LIMIT ?)
      WHERE role = 'assistant' AND parts LIKE '%pr merge%' ORDER BY ts DESC, r DESC LIMIT ?`);
    const after = this.db.prepare(`SELECT parts, ts FROM (SELECT parts, ts FROM messages WHERE session_id = ? AND ts >= ? ORDER BY ts LIMIT ?) WHERE parts LIKE ?`);
    for (const sid of sids) {
      const rows = newest.all(sid, RECAP.scanRows, RECAP.mergeCandidates) as Array<{ parts: string; ts: number }>;
      let tried = 0;
      search: for (const r of rows) {
        const uses: ToolUse[] = [];
        for (const p of parseParts(r.parts)) {
          if (p.type !== 'tool_use' || typeof p.id !== 'string') continue;
          const input = p.input as { command?: unknown } | undefined;
          const command = typeof input?.command === 'string' ? input.command : '';
          if (!RECAP.mergeCommand.test(command) || RECAP.mergeAuto.test(command)) continue;
          uses.push({ id: p.id, command, ts: r.ts });
        }
        for (const u of uses.reverse()) {
          if (++tried > RECAP.mergeCandidates) break search;
          const res = after.all(sid, u.ts, RECAP.resultRows, `%"tool_result"%${u.id}%`) as Array<{ parts: string; ts: number }>;
          const hit = res.flatMap((x) => parseParts(x.parts).filter((p) => p.type === 'tool_result' && p.id === u.id).map((p) => ({ p, ts: x.ts })))[0];
          if (!hit || hit.p.isError === true) continue;
          const urlHit = firstMatch(RECAP.prPattern, u.command);
          const num = /\bgh\s+pr\s+merge\s+#?(\d+)\b/.exec(u.command)?.[1] ?? urlHit?.[1];
          out.set(sid, { at: hit.ts, ...(num ? { number: Number(num) } : {}), ...(urlHit ? { url: urlHit[0] } : {}) });
          break search;
        }
      }
    }
    return out;
  }

  mergedChats(): MergedChat[] {
    return [...this.merges()].map(([sessionId, m]) => ({ sessionId, mergedAt: m.at }));
  }

  /**
   * IDX-1642: the same answer as `mergedChats()`, but one chat at a time with a turn of the event loop in between, so the host
   * keeps answering pings while it works. (`mergedChats()` scanned every message of every live chat in one synchronous call: 2 to 7.6 s.)
   * Stops early and returns what it has when `signal` aborts.
   */
  async mergedChatsYielding(signal?: AbortSignal): Promise<MergedChat[]> {
    const ids = (this.db.prepare('SELECT id FROM sessions WHERE archived = 0').all() as Array<{ id: string }>).map((r) => r.id);
    const out: MergedChat[] = [];
    for (const id of ids) {
      if (signal?.aborted) break;
      const m = this.merges([id]).get(id);
      if (m) out.push({ sessionId: id, mergedAt: m.at });
      await new Promise<void>((r) => setImmediate(r));
    }
    return out;
  }

  /**
   * New chat suggestions: chats of the project (every project when none) active in the last `SUGGEST.windowDays`, not archived,
   * not shells. Ticket first (a chat whose stored ticket label equals the key typed in the box; never a key found in a chat's text or title), then a branch name, then shared words (`ftsReady` = the IDX-700 index can answer; else the
   * words are matched against titles and first prompts only).
   */
  suggest(p: SuggestParams, opts: { now: number; ftsReady: boolean }): ChatSuggestion[] {
    const limit = p.limit ?? SUGGEST.maxResults;
    const since = opts.now - SUGGEST.windowDays * DAY_MS;
    const cands = this.db.prepare(`SELECT id, project_id, title, title_full, preview, labels, COALESCE(last_activity_at, last_event_at) AS at FROM sessions
      WHERE archived = 0 AND kind <> 'shell' AND COALESCE(last_activity_at, last_event_at) >= @since ${p.projectId ? 'AND project_id = @pid' : ''}`)
      .all({ since, ...(p.projectId ? { pid: p.projectId } : {}) }) as Array<{ id: string; project_id: string; title: string; title_full: string | null; preview: string | null; labels: string | null; at: number }>;
    if (cands.length === 0) return [];
    const byId = new Map(cands.map((c) => [c.id, c]));
    const head = (c: (typeof cands)[number]): string => `${c.title}\n${c.title_full ?? ''}\n${c.preview ?? ''}`.toLowerCase();
    const ftsSessions = (q: string): Set<string> => {
      if (!opts.ftsReady) return new Set();
      try {
        return new Set((this.db.prepare('SELECT DISTINCT session_id AS sid FROM chat_fts WHERE chat_fts MATCH ?').all(q) as Array<{ sid: string }>).map((r) => r.sid).filter((s) => byId.has(s)));
      } catch { return new Set(); }
    };
    const out: ChatSuggestion[] = [];
    const taken = new Set<string>();
    const push = (ids: Iterable<string>, tier: ChatSuggestion['tier'], matched: string[]) => {
      const sorted = [...ids].filter((x) => !taken.has(x)).sort((a, b) => byId.get(b)!.at - byId.get(a)!.at);
      for (const sid of sorted) {
        if (out.length >= limit) return;
        taken.add(sid);
        const c = byId.get(sid)!;
        out.push({ sessionId: sid, projectId: c.project_id, tier, matched: matched.slice(0, SUGGEST.maxWords), lastAt: c.at });
      }
    };
    const exact = (token: string, tier: ChatSuggestion['tier']) => {
      const low = token.toLowerCase();
      const ids = new Set(cands.filter((c) => head(c).includes(low)).map((c) => c.id));
      const q = phrase(token);
      if (q) for (const s of ftsSessions(q)) ids.add(s);
      push(ids, tier, [token]);
    };
    // Same label on both: the chat's stored `labels.ticket` (branch, or a typed title) equals the key in the box. Its text and title are never searched for a key.
    for (const key of ticketKeys(p.text)) push(cands.filter((c) => labelTicketOf(c.labels) === key.toUpperCase()).map((c) => c.id), 'ticket', [key]);
    for (const b of branchTokens(p.text)) exact(b, 'branch');
    if (out.length >= limit) return out;
    const words = matchWords(p.text);
    if (words.length < SUGGEST.minWords) return out;
    const hits = new Map<string, Set<string>>();
    for (const w of words) {
      const ids = new Set(cands.filter((c) => head(c).split(/[^\p{L}\p{N}]+/u).includes(w)).map((c) => c.id));
      for (const s of ftsSessions(`"${w}"`)) ids.add(s);
      for (const s of ids) hits.set(s, new Set([...(hits.get(s) ?? []), w]));
    }
    const need = Math.min(SUGGEST.minShared, words.length);
    const ranked = [...hits].filter(([s, ws]) => ws.size >= need && !taken.has(s))
      .sort((a, b) => b[1].size - a[1].size || byId.get(b[0])!.at - byId.get(a[0])!.at);
    for (const [sid, ws] of ranked) {
      if (out.length >= limit) break;
      taken.add(sid);
      const c = byId.get(sid)!;
      out.push({ sessionId: sid, projectId: c.project_id, tier: 'words', matched: words.filter((w) => ws.has(w)), lastAt: c.at });
    }
    return out;
  }
}
