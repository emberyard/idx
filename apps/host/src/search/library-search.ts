import { RECALL_CLIS as RECALL_CLI_LIST } from '@idx/protocol/config-recall';
import { SEARCH, looseMatchExpression, matchExpression } from '@idx/protocol/config';
import { LIBRARY, LIBRARY_MIN_CHARS, parseLibraryQuery } from '@idx/protocol/config-search';
import type { SessionSearchHit } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';
import type { OutputsService } from '../outputs/outputs-service.js';
import type { RecallLine, SearchLinesArgs } from '../recall/recall-index.js';
import type { ChatSearchIndex } from './chat-search-index.js';

/**
 * `session.search`. The past-chats index is the engine for every agent's stored chats. Chats kept here fill the gaps
 * (text not flushed to a file yet). Kept memory notes and output files are searched too, when they exist.
 * Account, Needs you and Has files only apply to chats kept here: a past chat has none of those.
 */

const HIT_CLIS = new Set(['claude', 'codex', 'gemini', 'grok', 'cursor', 'kimi', 'opencode', 'dsh', 'shell', 'antigravity']);
const RECALL_CLIS: ReadonlySet<string> = new Set<string>(RECALL_CLI_LIST); // IDX-1405: one list (Kimi and OpenCode are in Past chats too)

export interface LibrarySearchParams {
  query: string;
  limit?: number | undefined;
  projectId?: string | undefined;
  agent?: string | undefined;
  accountId?: string | undefined;
  since?: number | undefined;
  until?: number | undefined;
  hasFiles?: boolean | undefined;
  needsYou?: boolean | undefined;
  /** ticket 1941: one hit per chat, chats only, up to `SEARCH.perChatLimit`. */
  perChat?: boolean | undefined;
  projectIds?: string[] | undefined;
}

interface RecallLines {
  enabled(): boolean;
  searchLines(p: SearchLinesArgs): Array<RecallLine & { held?: { sessionId: string; projectId: string; messageId?: string }; projectId?: string }>;
}

interface OutsideHits {
  withHits(query: string, base: SessionSearchHit[], limit: number, projectIds?: string[] | null): SessionSearchHit[];
}

interface IdxSearch {
  search(query: string, limit?: number): SessionSearchHit[];
  searchIndex(): ChatSearchIndex;
}

interface GateRow { id: string; kind: string; provider_session_id: string | null; profile_id: string; project_id: string }

export class LibrarySearch {
  constructor(private readonly d: {
    db: Db;
    sessions: IdxSearch;
    recall: RecallLines | null;
    outputs: OutputsService | null;
    outside: OutsideHits | null;
    log: (m: string, e?: unknown) => void;
  }) {}

  search(p: LibrarySearchParams): SessionSearchHit[] {
    const parsed = parseLibraryQuery(p.query);
    const text = parsed.text;
    if (text.length < LIBRARY_MIN_CHARS || !matchExpression(text)) return [];
    const perChat = p.perChat === true;
    const limit = perChat ? SEARCH.perChatLimit : Math.min(p.limit ?? SEARCH.defaultLimit, SEARCH.maxLimit);
    const agents = p.agent ? [p.agent.toLowerCase()] : parsed.agents;
    const hasFiles = p.hasFiles !== undefined ? p.hasFiles : parsed.hasFiles;
    const needsYou = p.needsYou !== undefined ? p.needsYou : parsed.needsYou;
    const since = p.since ?? parsed.since;
    const until = p.until ?? parsed.until;
    const accountId = p.accountId ?? this.accountId(parsed.account);
    const projectIds = p.projectIds ?? this.projectIds(p.projectId, parsed.projects);
    if (projectIds && projectIds.length === 0) return [];
    if (parsed.account && !accountId) return [];

    const hard = hasFiles || needsYou || Boolean(accountId);
    const gate = this.gate({ projectIds, agents, accountId, hasFiles, needsYou });
    // Needs you and account only exist on a chat kept here. Has files still matches a copy whose chat is gone.
    if (gate && gate.length === 0 && (needsYou || Boolean(accountId))) return [];

    const words = text.match(/[\p{L}\p{N}_]+/gu) ?? [];
    const chatsOk = !gate || gate.length > 0;

    // ticket 1933: each source is gathered on its own, then the list is shared out, so none can push the others off it.
    const chats = (match?: string): { kept: SessionSearchHit[]; past: SessionSearchHit[] } => {
      const kept: SessionSearchHit[] = [];
      const past: SessionSearchHit[] = [];
      if (!chatsOk) return { kept, past };
      const seen = new Set<string>();
      const per = new Map<string, number>();
      const add = (to: SessionSearchHit[], h: SessionSearchHit): void => {
        const k = `${h.sessionId}|${h.messageId}`;
        const n = per.get(h.sessionId) ?? 0;
        if (seen.has(k) || n >= (perChat ? 1 : SEARCH.hitsPerChat) || to.length >= limit) return;
        seen.add(k);
        per.set(h.sessionId, n + 1);
        to.push(match ? { ...h, close: true } : h);
      };
      const idxIds = gate ? gate.map((r) => r.id) : undefined;
      // More than are shown: one long chat takes only `hitsPerChat` of them.
      for (const h of this.idxHits(text, perChat ? limit : Math.min(limit * 4, SEARCH.maxLimit), { sessionIds: idxIds, since, until, projectId: projectIds?.length === 1 ? projectIds[0] : undefined, perChat }, match)) {
        add(kept, match || perChat ? h : this.withContext(h));
      }
      if (this.d.recall?.enabled()) {
        // A named set of projects can be hundreds of folders (one per chat with no project): those are held to their chats' own ids instead.
        const folders = projectIds && !p.projectIds ? this.paths(projectIds) : undefined;
        if (!projectIds || p.projectIds || (folders && folders.length > 0)) {
          const allow = (hard || p.projectIds) && gate ? gate.flatMap((r) => {
            if (!r.provider_session_id) return [];
            const cli = this.recallCli(r);
            return cli ? [{ cli, nativeId: r.provider_session_id }] : [];
          }) : undefined;
          try {
            for (const line of this.d.recall.searchLines({
              query: text, limit, ...(perChat ? { perChat } : {}), ...(match ? { match } : {}), ...(agents.length > 0 ? { clis: agents.filter((a) => RECALL_CLIS.has(a)) } : {}),
              ...(folders && folders.length > 0 ? { folders } : {}),
              ...(since !== undefined ? { since } : {}), ...(until !== undefined ? { until } : {}),
              ...(allow ? { allow } : {}),
            })) add(line.held ? kept : past, lineHit(line, perChat));
          } catch (err) { this.d.log('past-chat line search failed', err); }
        }
      }
      return { kept, past };
    };

    let found = chats();
    if (found.kept.length + found.past.length === 0) {
      const loose = looseMatchExpression(text);
      if (loose) found = chats(loose);
    }

    let memory: SessionSearchHit[] = [];
    const files: SessionSearchHit[] = [];
    if (!needsYou && !accountId && !perChat) {
      memory = this.memoryHits(words, { projectIds, agents, since, until, limit });
      if (this.d.outputs) {
        try {
          for (const row of this.d.outputs.search(words, { projectIds: projectIds ?? undefined, since, until, agents, limit })) {
            const snip = snippetAround(`${row.name} ${row.excerpt ?? ''}`, words);
            if (!snip) continue;
            const kind = row.session_kind && HIT_CLIS.has(row.session_kind) ? row.session_kind : 'claude';
            files.push({
              sessionId: row.session_id, projectId: row.project_id, messageId: `output:${row.id}`, role: 'user', ts: row.created_at,
              ...snip, cli: kind as SessionSearchHit['cli'], source: 'output', outputId: row.id, title: row.name,
            });
          }
        } catch (err) { this.d.log('output search failed', err); }
      }
    }

    // Memory notes and files each keep a fifth of the list when they have hits; chats kept here come before past ones.
    const share = Math.max(1, Math.floor(limit / 5));
    const forMemory = Math.min(memory.length, share);
    const forFiles = Math.min(files.length, share);
    const chatHits = [...found.kept, ...found.past].slice(0, Math.max(0, limit - forMemory - forFiles));
    const room = limit - chatHits.length;
    const memoryShown = memory.slice(0, Math.max(forMemory, room - forFiles));
    const hits = [...chatHits, ...memoryShown, ...files.slice(0, Math.max(0, room - memoryShown.length))];

    let out = hits.slice(0, limit);
    if (this.d.outside && !this.d.recall?.enabled()) {
      const rebuilt = [text, ...parsed.projects.map((n) => `in:${JSON.stringify(n)}`), ...agents.map((a) => `cli:${a}`)].join(' ');
      out = this.d.outside.withHits(rebuilt, out, limit, projectIds); // ticket 1946: a project's search shows no other project's outside chats
    }
    return out;
  }

  private idxHits(text: string, limit: number, opts: { sessionIds?: string[] | undefined; since?: number | undefined; until?: number | undefined; projectId?: string | undefined; perChat?: boolean }, match?: string): SessionSearchHit[] {
    const index = this.d.sessions.searchIndex();
    if (index.ready()) {
      // exactOptionalPropertyTypes: omit a field rather than pass undefined.
      const searchOpts: Parameters<ChatSearchIndex['search']>[1] = { limit };
      if (opts.perChat) searchOpts.perChat = true;
      if (match) searchOpts.match = match;
      if (opts.sessionIds) searchOpts.sessionIds = opts.sessionIds;
      if (opts.since !== undefined) searchOpts.since = opts.since;
      if (opts.until !== undefined) searchOpts.until = opts.until;
      if (opts.projectId !== undefined) searchOpts.projectId = opts.projectId;
      return index.search(text, searchOpts);
    }
    if (match) return []; // the slow scan (no index yet) only knows every word
    const raw = this.d.sessions.search(text, opts.perChat ? SEARCH.perChatScanRows : limit);
    const ids = opts.sessionIds ? new Set(opts.sessionIds) : null;
    return raw.filter((h) => (ids === null || ids.has(h.sessionId))
      && (opts.projectId === undefined || h.projectId === opts.projectId)
      && (opts.since === undefined || h.ts >= opts.since)
      && (opts.until === undefined || h.ts <= opts.until));
  }

  private withContext(h: SessionSearchHit): SessionSearchHit {
    if (h.before || h.after || h.outside) return h;
    const prev = this.d.db.prepare(`SELECT parts FROM messages WHERE session_id = ? AND id != ? AND role IN ('user','assistant') AND ts <= ? ORDER BY ts DESC LIMIT 1`)
      .get(h.sessionId, h.messageId, h.ts) as { parts: string } | undefined;
    const next = this.d.db.prepare(`SELECT parts FROM messages WHERE session_id = ? AND id != ? AND role IN ('user','assistant') AND ts >= ? ORDER BY ts ASC LIMIT 1`)
      .get(h.sessionId, h.messageId, h.ts) as { parts: string } | undefined;
    const before = prev ? one(textOf(prev.parts)) : '';
    const after = next ? one(textOf(next.parts)) : '';
    return { ...h, ...(before ? { before } : {}), ...(after ? { after } : {}) };
  }

  /** null = no chat filter. [] = nothing qualifies. */
  private gate(f: { projectIds: string[] | null; agents: string[]; accountId: string | undefined; hasFiles: boolean; needsYou: boolean }): GateRow[] | null {
    const soft = f.projectIds !== null || f.agents.length > 0;
    if (!soft && !f.accountId && !f.hasFiles && !f.needsYou) return null;
    const where: string[] = [];
    const args: Array<string | number> = [];
    if (f.projectIds && f.projectIds.length === 1) { where.push('s.project_id = ?'); args.push(f.projectIds[0]!); }
    else if (f.projectIds && f.projectIds.length > 1) { where.push(`s.project_id IN (${f.projectIds.map(() => '?').join(', ')})`); args.push(...f.projectIds); }
    if (f.accountId) { where.push('s.profile_id = ?'); args.push(f.accountId); }
    if (f.agents.length > 0) {
      const agy = f.agents.includes('antigravity');
      const kinds = f.agents.filter((a) => a !== 'antigravity');
      const parts: string[] = [];
      if (kinds.length > 0) { parts.push(`s.kind IN (${kinds.map(() => '?').join(', ')})`); args.push(...kinds); }
      if (agy) parts.push(`s.profile_id IN (SELECT id FROM profiles WHERE kind LIKE 'antigravity%')`);
      if (parts.length > 0) where.push(`(${parts.join(' OR ')})`);
    }
    if (f.needsYou) where.push(`(s.status = 'needs_you' OR EXISTS (SELECT 1 FROM permissions p WHERE p.session_id = s.id AND p.resolved_as IS NULL) OR EXISTS (SELECT 1 FROM attention a WHERE a.session_id = s.id AND a.kind IN ('permission','question')))`);
    if (f.hasFiles) where.push(`(EXISTS (SELECT 1 FROM messages m WHERE m.session_id = s.id AND m.parts LIKE '%"type":"files_changed"%') OR EXISTS (SELECT 1 FROM chat_outputs o WHERE o.session_id = s.id))`);
    if (where.length === 0) return null;
    return this.d.db.prepare(`SELECT s.id, s.kind, s.provider_session_id, s.profile_id, s.project_id FROM sessions s WHERE ${where.join(' AND ')}`).all(...args) as GateRow[];
  }

  private memoryHits(words: string[], opts: { projectIds: string[] | null; agents: string[]; since?: number | undefined; until?: number | undefined; limit: number }): SessionSearchHit[] {
    let rows: Array<{ id: string; project_id: string | null; text: string; why: string | null; cli: string | null; created_at: number }>;
    try {
      rows = this.d.db.prepare(`SELECT id, project_id, text, why, cli, created_at FROM memory_items WHERE state = 'kept' AND (expires_at IS NULL OR expires_at > ?) ORDER BY created_at DESC LIMIT ?`)
        .all(Date.now(), LIBRARY.memoryScan) as typeof rows;
    } catch { return []; }
    const need = words.map((w) => w.toLowerCase());
    const out: SessionSearchHit[] = [];
    for (const r of rows) {
      if (opts.projectIds && (!r.project_id || !opts.projectIds.includes(r.project_id))) continue;
      if (opts.agents.length > 0 && !opts.agents.includes((r.cli ?? '').toLowerCase())) continue;
      if (opts.since !== undefined && r.created_at < opts.since) continue;
      if (opts.until !== undefined && r.created_at > opts.until) continue;
      const hay = `${r.text}\n${r.why ?? ''}`.toLowerCase();
      if (!need.every((w) => hay.includes(w))) continue;
      const snip = snippetAround(`${r.text} ${r.why ?? ''}`, words);
      if (!snip) continue;
      const cli = HIT_CLIS.has(r.cli ?? '') ? r.cli! : 'claude';
      out.push({
        sessionId: `memory:${r.id}`, projectId: r.project_id ?? LIBRARY.noProject, messageId: `memory:${r.id}`, role: 'user', ts: r.created_at,
        ...snip, cli: cli as SessionSearchHit['cli'], source: 'memory', memoryId: r.id, title: one(r.text),
      });
      if (out.length >= opts.limit) break;
    }
    return out;
  }

  private projectIds(projectId: string | undefined, names: string[]): string[] | null {
    if (projectId) return [projectId];
    if (names.length === 0) return null;
    const rows = this.d.db.prepare('SELECT id, name FROM projects').all() as Array<{ id: string; name: string }>;
    const ids = rows.filter((r) => names.every((n) => r.name.toLowerCase().includes(n))).map((r) => r.id);
    return ids;
  }

  private paths(ids: string[]): string[] {
    if (ids.length === 0) return [];
    const rows = this.d.db.prepare(`SELECT path FROM projects WHERE id IN (${ids.map(() => '?').join(', ')})`).all(...ids) as Array<{ path: string }>;
    return rows.map((r) => r.path);
  }

  private accountId(name: string | undefined): string | undefined {
    if (!name) return undefined;
    const row = this.d.db.prepare('SELECT id FROM profiles WHERE id = ? OR lower(label) = ?').get(name, name) as { id: string } | undefined;
    return row?.id;
  }

  private recallCli(r: GateRow): string | null {
    if (RECALL_CLIS.has(r.kind)) return r.kind;
    const row = this.d.db.prepare('SELECT kind FROM profiles WHERE id = ?').get(r.profile_id) as { kind: string } | undefined;
    const profileKind = row?.kind ?? '';
    if (profileKind.slice(0, 12) === 'antigravity') return 'antigravity';
    return null;
  }
}

/** A transcript or a file time can carry a fraction of a millisecond. A search hit is a whole millisecond. */
function wholeMs(ts: number): number {
  return Number.isFinite(ts) ? Math.round(ts) : 0;
}

/** `used` (All chats, a Mac window): a past chat also says its folder and when it was last used. A phone's search never asks for it. */
function lineHit(line: RecallLine & { held?: { sessionId: string; projectId: string; messageId?: string }; projectId?: string }, used: boolean): SessionSearchHit {
  const held = line.held;
  const cli = HIT_CLIS.has(line.cli) ? line.cli : 'claude';
  return {
    sessionId: held?.sessionId ?? `past:${line.chatId}`,
    projectId: held?.projectId ?? line.projectId ?? LIBRARY.noProject,
    messageId: held?.messageId ?? `past:${line.chatId}:${line.seq}`,
    role: line.role, ts: wholeMs(line.ts), snippet: line.snippet, matchStart: line.matchStart, matchLength: line.matchLength, matches: line.matches,
    cli: cli as SessionSearchHit['cli'], title: line.title,
    ...(line.before ? { before: line.before } : {}), ...(line.after ? { after: line.after } : {}),
    ...(held ? {} : { past: { id: line.chatId, seq: line.seq, ...(used ? { folder: line.folder, usedAt: wholeMs(line.usedAt) } : {}) } }),
  };
}

function textOf(parts: string): string {
  try {
    const parsed = JSON.parse(parts) as Array<{ type?: string; text?: string }>;
    return parsed.filter((p) => p.type === 'text' && p.text).map((p) => p.text!).join(' ');
  } catch { return ''; }
}

function one(s: string): string {
  return s.replace(/\s+/g, ' ').trim().slice(0, LIBRARY.lines.contextChars);
}

export function snippetAround(text: string, words: string[]): { snippet: string; matchStart: number; matchLength: number; matches: Array<[number, number]> } | null {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (!flat || words.length === 0) return null;
  const lower = flat.toLowerCase();
  const marks: Array<[number, number]> = [];
  for (const w of words) {
    const n = w.toLowerCase();
    if (!n) continue;
    let from = 0;
    while (from < lower.length) {
      const i = lower.indexOf(n, from);
      if (i < 0) break;
      marks.push([i, n.length]);
      from = i + Math.max(1, n.length);
      if (marks.length > 8) break;
    }
  }
  if (marks.length === 0) return null;
  marks.sort((a, b) => a[0] - b[0]);
  const first = marks[0]!;
  const radius = SEARCH.snippetRadiusChars;
  const start = Math.max(0, first[0] - radius);
  const end = Math.min(flat.length, first[0] + first[1] + radius);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < flat.length ? '…' : '';
  const snippet = prefix + flat.slice(start, end) + suffix;
  const shift = prefix.length - start;
  const moved = marks.filter(([s, l]) => s >= start && s + l <= end).map(([s, l]) => [s + shift, l] as [number, number]);
  const use = moved.length > 0 ? moved : [[prefix.length, first[1]] as [number, number]];
  if (use[0]![1] <= 0) return null;
  return { snippet, matchStart: use[0]![0], matchLength: use[0]![1], matches: use };
}
