import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { extname, join, relative } from 'node:path';
import ignore from 'ignore';
import { smartDisplayTitle } from '@idx/protocol/config';
import { PROJECT_MEMORY as M } from '@idx/protocol/config-control';
import { chatLinkMarkdown, chatRefsIn } from '@idx/protocol/config-chat-links';
import { LINK_SYSTEM_ROOTS, realFolder, safeLinkTarget, within } from '@idx/protocol/safe-path';
import type { Db } from '../db/database.js';
import { ControlError } from '../cli-bridge/guard.js';
import type { ChatSearchIndex } from './chat-search-index.js';

/** JSON the CLI bridge returns. */
type Data = Record<string, unknown>;

interface SessionRow {
  id: string;
  project_id: string;
  kind: string;
  title: string;
  title_source: string | null;
  status: string;
  last_event_at: number;
  archived: number;
  smart: string | null;
}

/**
 * IDX-1127: read-only project memory for the CLI that is running a chat.
 * Chats come from the existing full-text index (kept by database triggers). Files are scanned when asked, so a
 * deleted file disappears on the next search. Nothing is sent off this Mac.
 */
export class ProjectMemory {
  constructor(private readonly d: {
    db: Db;
    search: ChatSearchIndex;
    embeddingsOn: () => boolean;
    /** IDX-1366: the home folder for the link rule (default: the user's). */
    home?: string | undefined;
    /** IDX-1366: system folders a link may never lead to (tests pass their own: the temp folder is under /private). */
    linkSystemRoots?: readonly string[] | undefined;
  }) {}

  enabled(settings: { projectMemory?: boolean | undefined }): boolean {
    return settings.projectMemory !== false;
  }

  search(caller: string | undefined, settings: { projectMemory?: boolean | undefined }, a: Record<string, unknown>): Data {
    this.needOn(settings);
    const project = this.projectOf(caller);
    const scope = a.scope === 'chats' || a.scope === 'files' ? a.scope : 'both';
    const limit = this.limit(a.limit);
    const query = String(a.query);
    const chats = scope === 'files' ? [] : this.rankChats(this.d.search.search(query, { limit, projectId: project.id }), query);
    const files = scope === 'chats' ? [] : this.scanFiles(project.path, query, limit);
    return {
      projectId: project.id,
      name: project.name,
      scope,
      vectors: this.d.embeddingsOn() ? 'local-hash' : 'off',
      chats,
      files,
    };
  }

  listChats(caller: string | undefined, settings: { projectMemory?: boolean | undefined }, a: Record<string, unknown>): Data {
    this.needOn(settings);
    const project = this.projectOf(caller);
    const limit = this.limit(a.limit);
    const cli = typeof a.cli === 'string' ? a.cli : '';
    const archived = a.includeArchived === true ? 1 : 0;
    const rows = this.d.db.prepare(`SELECT id, project_id, kind, title, title_source, status, last_event_at, archived, smart FROM sessions
      WHERE project_id = ? AND (? = 1 OR archived = 0) AND (? = '' OR kind = ?)
      ORDER BY last_event_at DESC LIMIT ?`).all(project.id, archived, cli, cli, limit) as SessionRow[];
    return { projectId: project.id, name: project.name, chats: rows.map(chatRow) };
  }

  /** IDX-1587: `anyProject` (the CEO, from the one scope table) reads a chat of any project; `otherProject` is the refusal words a coordinator sees. */
  readChat(caller: string | undefined, settings: { projectMemory?: boolean | undefined }, a: Record<string, unknown>, scope: { anyProject?: boolean; otherProject?: string; onNamedRead?: (chat: { id: string; title: string }) => void } = {}): Data {
    this.needOn(settings);
    if (scope.anyProject && !caller) throw new ControlError('not_allowed', M.copy.noCaller);
    const project = scope.anyProject ? undefined : this.projectOf(caller);
    const chatId = String(a.chatId);
    const row = this.d.db.prepare('SELECT id, project_id, kind, title, title_source, status, last_event_at, archived, smart FROM sessions WHERE id = ?').get(chatId) as SessionRow | undefined;
    if (!row) throw new ControlError('not_found', `No chat with id "${chatId.slice(0, M.snippetChars)}".`);
    if (project && row.project_id !== project.id) {
      // ticket 1758: a chat of another project may be read when the person's own message in the calling chat names it (its id or an idx://chat link).
      if (!caller || !this.namedByPerson(caller, chatId)) throw new ControlError('not_allowed', scope.otherProject ?? M.copy.otherProject);
      scope.onNamedRead?.({ id: row.id, title: String(chatRow(row).title) });
    }
    const from = typeof a.from === 'number' ? a.from : 0;
    const count = typeof a.count === 'number' ? a.count : M.readTurns;
    const maxChars = typeof a.maxChars === 'number' ? a.maxChars : M.readMaxChars;
    // IDX-1679: only the asked window of turns is read (LIMIT/OFFSET), never every row of a huge chat.
    const slice = this.d.db.prepare(`SELECT role, ts, parts FROM messages WHERE session_id = ? AND parent_tool_use_id IS NULL AND role IN ('user', 'assistant') ORDER BY ts, rowid LIMIT ? OFFSET ?`)
      .all(chatId, Math.max(0, Math.floor(count)), Math.max(0, Math.floor(from))) as Array<{ role: string; ts: number; parts: string }>;
    let used = 0;
    const turns: Data[] = [];
    for (let i = 0; i < slice.length; i++) {
      const text = textOf(slice[i]!.parts);
      if (!text) continue;
      const room = maxChars - used;
      if (room <= 0) break;
      const cut = text.length > room ? text.slice(0, room) : text;
      used += cut.length;
      turns.push({ index: from + i, role: slice[i]!.role, ts: slice[i]!.ts, text: cut });
    }
    return { ...chatRow(row), from, turns, truncated: used >= maxChars };
  }

  /**
   * ticket 1758: true when a message the PERSON typed in chat `callerId` (text marked `by: 'person'`) names chat `chatId`. Agent text, tool output,
   * messages other chats sent in and anything unmarked never count, so an id an agent found or invented cannot open another project.
   */
  private namedByPerson(callerId: string, chatId: string): boolean {
    return personNamedChat(this.d.db, callerId, chatId);
  }

  summary(caller: string | undefined, settings: { projectMemory?: boolean | undefined }): Data {
    this.needOn(settings);
    const project = this.projectOf(caller);
    const counts = this.d.db.prepare(`SELECT COUNT(*) AS n, SUM(CASE WHEN archived = 1 THEN 1 ELSE 0 END) AS archived FROM sessions WHERE project_id = ?`).get(project.id) as { n: number; archived: number | null };
    const recent = (this.d.db.prepare(`SELECT id, project_id, kind, title, title_source, status, last_event_at, archived, smart FROM sessions WHERE project_id = ? ORDER BY last_event_at DESC LIMIT ?`).all(project.id, M.listDefault) as SessionRow[]).map(chatRow);
    return { projectId: project.id, name: project.name, path: project.path, chats: counts.n, archived: counts.archived ?? 0, recent };
  }

  private needOn(settings: { projectMemory?: boolean | undefined }): void {
    if (!this.enabled(settings)) throw new ControlError('switch_off', M.copy.off);
  }

  private projectOf(caller: string | undefined): { id: string; name: string; path: string } {
    if (!caller) throw new ControlError('not_allowed', M.copy.noCaller);
    const session = this.d.db.prepare('SELECT project_id FROM sessions WHERE id = ?').get(caller) as { project_id: string } | undefined;
    if (!session) throw new ControlError('not_found', M.copy.noCaller);
    const project = this.d.db.prepare('SELECT id, name, path FROM projects WHERE id = ?').get(session.project_id) as { id: string; name: string; path: string } | undefined;
    if (!project) throw new ControlError('not_found', M.copy.noProject);
    return project;
  }

  private limit(v: unknown): number {
    const n = typeof v === 'number' ? v : M.listDefault;
    return n > M.listMax ? M.listMax : n;
  }

  /** When the Labs switch is on, blend keyword order with a local hash vector. Otherwise keep keyword order. */
  private rankChats(hits: Array<{ sessionId: string; messageId: string; role: string; ts: number; snippet: string; cli: string }>, query: string): Data[] {
    const use = this.d.embeddingsOn();
    const qv = use ? hashEmbed(query, M.embedDims) : [];
    const ranked = hits.map((h, i) => {
      const keyword = 1 / (i + 1);
      const vector = use ? cosine(qv, hashEmbed(h.snippet, M.embedDims)) : 0;
      const score = use ? keyword * M.keywordWeight + vector * M.vectorWeight : keyword;
      return { score, row: h };
    }).sort((a, b) => b.score - a.score);
    const titles = this.titlesOf([...new Set(hits.map((h) => h.sessionId))]);
    return ranked.map(({ score, row }) => ({
      chatId: row.sessionId, messageId: row.messageId, role: row.role, cli: row.cli, ts: row.ts,
      ...(titles.has(row.sessionId) ? { title: titles.get(row.sessionId)! } : {}),
      ...linkOf(row.sessionId, titles.get(row.sessionId) ?? null),
      snippet: row.snippet.slice(0, M.snippetChars), score: Math.round(score * M.probeBytes) / M.probeBytes,
    }));
  }

  /** IDX-1497: the shown title of each chat a hit names (one query). */
  private titlesOf(ids: readonly string[]): Map<string, string> {
    const out = new Map<string, string>();
    if (ids.length === 0) return out;
    const rows = this.d.db.prepare(`SELECT id, project_id, kind, title, title_source, status, last_event_at, archived, smart FROM sessions WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids) as SessionRow[];
    for (const r of rows) out.set(r.id, chatRow(r).title as string);
    return out;
  }

  private scanFiles(root: string, query: string, limit: number): Data[] {
    // IDX-1366: every entry is judged by its real location; a link that leads out of the project is never read or walked.
    let rootReal: string;
    try { rootReal = realpathSync(root); } catch { return []; }
    let rootStat: ReturnType<typeof statSync> | undefined;
    try { rootStat = statSync(rootReal); } catch { return []; }
    if (!rootStat.isDirectory()) return [];
    const ig = ignore();
    for (const d of M.skipDirs) ig.add(`${d}/`);
    try { ig.add(readFileSync(join(root, '.gitignore'), 'utf8')); } catch { /* no ignore file */ }
    const words = query.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
    if (words.length === 0) return [];
    const hits: Array<{ score: number; path: string; snippet: string }> = [];
    const stack = [root];
    const seenReal = new Set<string>([rootReal]);
    const homeReal = realFolder(this.d.home ?? homedir());
    let seen = 0;
    let dirs = 0;
    while (stack.length > 0 && hits.length < limit && seen < M.fileMaxCount && dirs < M.dirMaxCount) {
      const dir = stack.pop()!;
      dirs += 1;
      let names: string[] = [];
      try { names = readdirSync(dir); } catch { continue; }
      for (const name of names) {
        if (seen >= M.fileMaxCount || hits.length >= limit) break;
        const abs = join(dir, name);
        const rel = relative(root, abs);
        if (!rel || ig.ignores(rel) || ig.ignores(`${rel}/`)) continue;
        let real: string;
        try { real = realpathSync(abs); } catch { continue; }
        if (seenReal.has(real)) continue; // already read through another name: loops end
        // Review P-4: a link out of the project is followed to other code (an external drive, a synced drive), never to home, a hidden
        // or app-data home folder, a system folder, or the project's own parents.
        if (!within(rootReal, real) && !safeLinkTarget(real, [rootReal], homeReal, this.d.linkSystemRoots ?? LINK_SYSTEM_ROOTS)) continue;
        seenReal.add(real);
        let st: ReturnType<typeof statSync>;
        try { st = statSync(real); } catch { continue; }
        if (st.isDirectory()) { stack.push(abs); continue; }
        if (!st.isFile() || st.size > M.fileMaxBytes || st.size === 0) continue;
        if ((M.binaryExt as readonly string[]).includes(extname(name).toLowerCase())) continue;
        seen += 1;
        let raw: Buffer;
        try { raw = readFileSync(real); } catch { continue; }
        if (raw.subarray(0, M.probeBytes).includes(0)) continue;
        const text = raw.toString('utf8');
        const lower = text.toLowerCase();
        const score = words.reduce((n, w) => n + (lower.includes(w) ? 1 : 0), 0);
        if (score === 0) continue;
        const at = lower.indexOf(words[0]!);
        const start = Math.max(0, at - M.snippetChars);
        hits.push({ score, path: rel, snippet: text.slice(start, start + M.snippetChars).replace(/\s+/g, ' ') });
      }
    }
    hits.sort((a, b) => b.score - a.score);
    return hits.slice(0, limit);
  }
}

/** IDX-1497: `{ link }`: a Markdown link that opens the chat when the person clicks it. */
function linkOf(id: string, title: string | null): { link?: string } {
  const link = chatLinkMarkdown(title, id);
  return link ? { link } : {};
}

function chatRow(r: SessionRow): Data {
  const smart = readSmart(r.smart);
  const title = smartDisplayTitle({ title: r.title, titleSource: r.title_source ?? undefined, smart });
  return {
    chatId: r.id, cli: r.kind, title, ...linkOf(r.id, title), status: r.status, lastEventAt: r.last_event_at, archived: r.archived === 1,
    ...(smart?.summary ? { summary: smart.summary } : {}),
    ...(smart?.tags ? { tags: smart.tags } : {}),
  };
}

function readSmart(raw: string | null): { title?: string; summary?: string; tags?: string[] } | undefined {
  if (!raw) return undefined;
  try {
    const v = JSON.parse(raw) as { title?: unknown; summary?: unknown; tags?: unknown };
    const tags = Array.isArray(v.tags) ? v.tags.filter((t): t is string => typeof t === 'string') : undefined;
    return {
      ...(typeof v.title === 'string' ? { title: v.title } : {}),
      ...(typeof v.summary === 'string' ? { summary: v.summary } : {}),
      ...(tags && tags.length > 0 ? { tags } : {}),
    };
  } catch {
    return undefined;
  }
}

function textOf(parts: string): string {
  try {
    const arr = JSON.parse(parts) as Array<{ type?: string; text?: string }>;
    if (!Array.isArray(arr)) return '';
    return arr.filter((p) => p.type === 'text' && p.text).map((p) => p.text).join('\n');
  } catch { return ''; }
}

/** Local feature hash. A stand-in until a real embedding model is switched on. It does not know synonyms. */
export function hashEmbed(text: string, dims: number): number[] {
  const v = new Array<number>(dims).fill(0);
  const words = text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1);
  for (const w of words) {
    let h = 0;
    for (let i = 0; i < w.length; i++) h = (h * M.hashPrime + w.charCodeAt(i)) >>> 0;
    const sign = (h & 1) === 0 ? 1 : -1;
    v[h % dims] = (v[h % dims] ?? 0) + sign;
  }
  return v;
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += (a[i] ?? 0) * (b[i] ?? 0);
    na += (a[i] ?? 0) ** 2;
    nb += (b[i] ?? 0) ** 2;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / Math.sqrt(na * nb);
}

/** Hand-placed vectors for a fixture measurement: close words score high even when the letters differ. */
export function toyEmbed(text: string, table: Readonly<Record<string, readonly number[]>>): number[] {
  const dims = Object.values(table)[0]?.length ?? 0;
  const v = new Array<number>(dims).fill(0);
  for (const w of text.toLowerCase().split(/[^a-z0-9]+/)) {
    const row = table[w];
    if (!row) continue;
    for (let i = 0; i < row.length; i++) v[i] = (v[i] ?? 0) + (row[i] ?? 0);
  }
  return v;
}

export function hybridScore(keyword: number, vector: number, on: boolean): number {
  return on ? keyword * M.keywordWeight + vector * M.vectorWeight : keyword;
}

/** ticket 1758 / 1761: true when a message the PERSON typed in chat `callerId` (text marked `by: 'person'`) names chat `chatId` (its id or an idx://chat link). */
export function personNamedChat(db: Db, callerId: string, chatId: string): boolean {
  const rows = db.prepare(`SELECT parts FROM messages WHERE session_id = ? AND role = 'user' AND parent_tool_use_id IS NULL AND instr(parts, ?) > 0`).all(callerId, chatId) as Array<{ parts: string }>;
  for (const r of rows) {
    let arr: unknown;
    try { arr = JSON.parse(r.parts); } catch { continue; }
    if (!Array.isArray(arr)) continue;
    for (const p of arr as Array<{ type?: string; text?: string; by?: string }>) {
      if (p.type === 'text' && p.by === 'person' && typeof p.text === 'string' && chatRefsIn(p.text).includes(chatId)) return true;
    }
  }
  return false;
}
