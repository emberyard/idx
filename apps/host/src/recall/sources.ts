import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { parseGeminiConversation } from '@idx/adapter-gemini';
import { RECALL, type RecallCliId as RecallCli } from '@idx/protocol/config-recall';
import { listKimi, listOpenCode, openCodeShapeOf, opencodeDbPath, parseKimi, parseOpenCode } from '../outside/stores.js';
import { OUTSIDE_CHATS } from '@idx/protocol/config';

/**
 * IDX-920: where each CLI keeps its chats on this Mac, and how one line of each store reads. Shapes verified 4 Nov 2026 on real stores
 * (keys only) against Claude Code 2.1.x (incl. `subagents/agent-*.jsonl`, `ai-title`, `entrypoint`), Codex 0.16x rollouts (`session_meta`,
 * `event_msg.user_message`, `response_item` assistant messages), Gemini CLI 0.6x (`.json` and `.jsonl` with `$set` / `$rewindTo`),
 * Grok 1.0.x (`chat_history.jsonl` + `summary.json`), cursor-agent transcripts and agy's `conversation_summaries.db`.
 * Read-only: directories are listed, files are read; the one SQLite store is opened `readonly` + `fileMustExist`.
 */

export interface RecallHomes {
  home: string;
  claude: string;
  /** IDX-1405: the other Claude accounts' own config folders (each account's CLAUDE_CONFIG_DIR), read like `claude`. A folder that is the same place as another is read once. */
  claudeMore?: readonly string[] | undefined;
  codex: string;
  /** The folder that holds `.gemini` (Gemini CLI's `GEMINI_CLI_HOME`, else the home folder). */
  gemini: string;
  grok: string;
  cursor: string;
  /** IDX-1405: Kimi Code's home and OpenCode's XDG data home (absent in an old caller: not read). */
  kimi?: string | undefined;
  opencode?: string | undefined;
  /** IDX-1555: the file-system calls the listing makes (tests count them; absent = node's own). Read-only calls only. */
  fs?: RecallFs | undefined;
}

/** The two read-only calls the chat-file listing makes. */
export interface RecallFs {
  readdir(dir: string): Promise<string[]>;
  stat(file: string): Promise<{ size: number; mtimeMs: number; ino: number; isFile(): boolean }>;
}
const NODE_FS: RecallFs = { readdir: (d) => readdir(d), stat: (f) => stat(f) };
const fsOf = (h: RecallHomes): RecallFs => h.fs ?? NODE_FS;

export function recallHomes(home: string, env: Record<string, string | undefined>): RecallHomes {
  const s = RECALL.stores;
  return {
    home,
    claude: env[s.claude.env] || join(home, s.claude.dir),
    codex: env[s.codex.env] || join(home, s.codex.dir),
    gemini: env[s.gemini.env] || home,
    grok: env[s.grok.env] || join(home, s.grok.dir),
    cursor: env[s.cursor.env] || join(home, s.cursor.dir),
    kimi: env[s.kimi.env] || join(home, s.kimi.dir),
    opencode: env[s.opencode.env] || join(home, s.opencode.dir),
  };
}

/**
 * IDX-1405: Kimi and OpenCode chats for Past chats, every folder, newest first, capped like Chats started elsewhere. Their stores are not
 * one plain file per chat (Kimi: an index + wire logs; OpenCode: one SQLite file), so the index reads each chat whole, through the same
 * read-only readers as Chats started elsewhere, and only again when its fingerprint changes.
 */
export interface WholeChat { cli: RecallCli; key: string; nativeId: string; folder: string; title: string; startedAt: number; updatedAt: number; fingerprint: string; read(): Promise<Said[]> }
/** The outcome of listing one whole-chat store: `complete` = every chat it has was listed (under the cap), so one missing from it is gone. */
export interface WholeList { chats: WholeChat[]; unreadable: Array<{ cli: RecallCli; reason: string }>; complete: Set<RecallCli> }
export async function listWholeChats(h: RecallHomes, skip?: ReadonlySet<string>): Promise<WholeList> {
  const chats: WholeChat[] = [];
  const unreadable: Array<{ cli: RecallCli; reason: string }> = [];
  const complete = new Set<RecallCli>();
  const said = (messages: ReadonlyArray<{ role: string; parts: ReadonlyArray<{ type: string; text?: string }> }>): Said[] => messages.flatMap((m) => {
    if (m.role !== 'user' && m.role !== 'assistant') return [];
    const text = m.parts.flatMap((p) => (p.type === 'text' && typeof p.text === 'string' ? [p.text] : [])).join('\n').trim();
    return text ? [{ role: m.role, text, ts: 0 }] : [];
  });
  const stores = { home: h.home, grokHome: h.grok, cursorHome: h.cursor, kimiHome: h.kimi ?? '', opencodeHome: h.opencode ?? '', geminiHome: h.gemini };
  type Listed = { nativeId: string; file: string; folder?: string | undefined; title?: string | undefined; firstPrompt?: string | undefined; createdAt?: number | undefined; lastModified: number; fingerprint: string; size: number; storeCount?: number | undefined };
  const add = async (cli: 'kimi' | 'opencode', probe: () => Promise<'absent' | 'ok'>, list: () => Promise<Listed[]>, parse: (file: string) => Promise<{ messages: Array<{ role: string; parts: Array<{ type: string; text?: string }> }> }>, tooBig: (f: Listed) => boolean) => {
    try {
      // The readers return nothing both for "no store" and "store could not be read": probe first, so a busy or broken store never
      // reads as "every chat is gone" (its rows stay; it is named as unreadable).
      if ((await probe()) === 'absent') { complete.add(cli); return; }
      const listed = await list();
      for (const f of listed) {
        const title = f.title ?? f.firstPrompt ?? '';
        chats.push({
          cli, key: `${cli}:${f.nativeId}`, nativeId: f.nativeId, folder: f.folder ?? '', title, startedAt: f.createdAt ?? 0,
          updatedAt: Math.round(f.lastModified), fingerprint: f.fingerprint,
          // A chat over the size cap is listed by its title only (as Chats started elsewhere does), never loaded whole.
          read: async () => (tooBig(f) ? (title ? [{ role: 'user' as const, text: title, ts: 0 }] : []) : said((await parse(f.file)).messages as never)),
        });
      }
      if (listed.length < OUTSIDE_CHATS.scanLimit) complete.add(cli); // at the cap, older chats are simply not listed: none is dropped
    } catch (err) { unreadable.push({ cli, reason: err instanceof Error ? err.message.slice(0, RECALL.text.reasonChars) : 'unreadable' }); }
  };
  if (h.kimi && !skip?.has('kimi')) {
    const indexFile = join(h.kimi, 'session_index.jsonl');
    await add('kimi', async () => { if (!(await statOf(fsOf(h), indexFile))) return 'absent'; await readFile(indexFile, { encoding: 'utf8', flag: 'r' }).then(() => undefined); return 'ok'; },
      () => listKimi(stores, null), parseKimi as never, (f) => f.size > OUTSIDE_CHATS.maxParseBytes);
  }
  if (h.opencode && !skip?.has('opencode')) {
    const dbFile = opencodeDbPath(stores);
    await add('opencode', async () => {
      if (!(await statOf(fsOf(h), dbFile))) return 'absent';
      // IDX-1555: both store shapes (session_v2, or session + message) read; anything else is named unreadable, not "no chats".
      const shape = openCodeShapeOf(dbFile);
      if (shape.kind === 'unsupported') throw new Error(`unsupported OpenCode store shape: ${shape.reason}`);
      return 'ok';
    }, () => listOpenCode(stores, null), parseOpenCode as never, (f) => (f.storeCount ?? 0) > RECALL.limits.maxWholeChatMessages);
  }
  return { chats, unreadable, complete };
}

/** One chat file to index. `format` says how its lines read; `whole` = a single JSON document (read whole, capped). */
export interface ChatFile {
  cli: RecallCli;
  path: string;
  format: 'claude' | 'codex' | 'gemini' | 'grok' | 'cursor';
  whole: boolean;
  size: number;
  mtimeMs: number;
  ino: number;
  /** What the path itself says: the chat id, the folder, agent work. */
  nativeId: string;
  folder: string;
  agent: boolean;
  /** A small side file with the title and folder (Grok's summary.json). */
  sideFile?: string | undefined;
}

/** A chat with no file of its own to read line by line (Antigravity: title and preview from its summary database). */
export interface SummaryChat {
  cli: RecallCli;
  key: string;
  nativeId: string;
  title: string;
  preview: string;
  folder: string;
  updatedAt: number;
  fingerprint: string;
}

const names = async (io: RecallFs, dir: string): Promise<string[]> => {
  try {
    const all = await io.readdir(dir);
    return all.length > RECALL.limits.maxDirEntries ? [] : all;
  } catch { return []; }
};
const statOf = async (io: RecallFs, file: string) => { try { const s = await io.stat(file); return s.isFile() ? s : undefined; } catch { return undefined; } };

async function fileOf(io: RecallFs, base: Omit<ChatFile, 'size' | 'mtimeMs' | 'ino'>): Promise<ChatFile | undefined> {
  const st = await statOf(io, base.path);
  return st ? { ...base, size: st.size, mtimeMs: st.mtimeMs, ino: st.ino } : undefined;
}

const stripExt = (n: string): string => n.replace(/\.(jsonl|json)$/, '');

/** One Claude project folder: its chat files and, under each `<session>/subagents/`, that chat's sub-agent files (agent work). */
async function claudeDirFiles(io: RecallFs, d: string): Promise<ChatFile[]> {
  const S = RECALL.stores;
  const out: ChatFile[] = [];
  for (const n of await names(io, d)) {
    if (n.endsWith('.jsonl')) {
      const f = await fileOf(io, { cli: 'claude', path: join(d, n), format: 'claude', whole: false, nativeId: stripExt(n), folder: '', agent: false });
      if (f) out.push(f);
    } else if (!n.includes('.')) out.push(...await claudeHelperFiles(io, d, n));
  }
  return out;
}

/** The helper files of one conversation: `subagents/agent-*.jsonl`, and a workflow's agents one level further down. */
async function claudeHelperFiles(io: RecallFs, d: string, sessionId: string): Promise<ChatFile[]> {
  const out: ChatFile[] = [];
  const sub = join(d, sessionId, RECALL.stores.claude.subagents);
  const workflows = join(sub, RECALL.stores.claude.workflows);
  const dirs = [sub, ...(await names(io, workflows)).map((w) => join(workflows, w))];
  for (const dir of dirs) {
    for (const a of await names(io, dir)) {
      if (!a.startsWith('agent-') || !a.endsWith('.jsonl')) continue;
      const f = await fileOf(io, { cli: 'claude', path: join(dir, a), format: 'claude', whole: false, nativeId: `${sessionId}/${stripExt(a)}`, folder: '', agent: true });
      if (f) out.push(f);
    }
  }
  return out;
}

/** Ticket 1986: the files of ONE Claude conversation in a store folder: its own and its helpers'. */
export async function listSessionFiles(h: RecallHomes, folder: string, sessionId: string): Promise<ChatFile[]> {
  const io = fsOf(h);
  const main = await fileOf(io, { cli: 'claude', path: join(folder, `${sessionId}.jsonl`), format: 'claude', whole: false, nativeId: sessionId, folder: '', agent: false });
  return [...(main ? [main] : []), ...await claudeHelperFiles(io, folder, sessionId)];
}

/**
 * IDX-1555: the chat files of ONE working folder, for the hot pass after a chat write (Claude and Grok name their store folder after the
 * working folder; the other CLIs are found by the slow full listing). Never walks a whole store.
 */
export async function listFolderFiles(h: RecallHomes, folder: string): Promise<ChatFile[]> {
  const io = fsOf(h);
  const S = RECALL.stores;
  const out: ChatFile[] = [];
  const slug = folder.replace(/[^a-zA-Z0-9]/g, '-');
  const seen = new Set<string>();
  for (const base of [h.claude, ...(h.claudeMore ?? [])]) {
    const d = join(base, S.claude.projects, slug);
    if (seen.has(d)) continue;
    seen.add(d);
    out.push(...await claudeDirFiles(io, d));
  }
  const root = join(h.grok, S.grok.sessions, encodeURIComponent(folder));
  for (const id of await names(io, root)) {
    const f = await fileOf(io, { cli: 'grok', path: join(root, id, S.grok.history), format: 'grok', whole: false, nativeId: id, folder, agent: false, sideFile: join(root, id, S.grok.summary) });
    if (f) out.push(f);
  }
  return out;
}

/** Every chat file of every CLI, as found now. A store that fails to list is reported in `unreadable`; the rest still work. */
export async function listChatFiles(h: RecallHomes, skip?: ReadonlySet<string>): Promise<{ files: ChatFile[]; unreadable: Array<{ cli: RecallCli; reason: string }> }> {
  const io = fsOf(h);
  const files: ChatFile[] = [];
  const unreadable: Array<{ cli: RecallCli; reason: string }> = [];
  const guard = async (cli: RecallCli, fn: () => Promise<void>): Promise<void> => {
    // Ticket 1526: an agent in `skip` is never listed, so its folder is never opened.
    if (skip?.has(cli)) return;
    try { await fn(); } catch (err) { unreadable.push({ cli, reason: err instanceof Error ? err.message.slice(0, RECALL.text.reasonChars) : 'unreadable' }); }
  };
  const S = RECALL.stores;
  await Promise.all([
    guard('claude', async () => {
      const seen = new Set<string>();
      for (const base of [h.claude, ...(h.claudeMore ?? [])]) {
      const root = join(base, S.claude.projects);
      const real = await realpath(root).catch(() => undefined);
      if (!real || seen.has(real)) continue;
      seen.add(real);
      for (const dir of await names(io, root)) {
        files.push(...await claudeDirFiles(io, join(root, dir)));
      }
      }
    }),
    guard('codex', async () => {
      const walk = async (dir: string, depth: number): Promise<void> => {
        for (const n of await names(io, dir)) {
          const p = join(dir, n);
          if (n.endsWith('.jsonl')) {
            const f = await fileOf(io, { cli: 'codex', path: p, format: 'codex', whole: false, nativeId: stripExt(n).replace(/^rollout-[\dT:-]+-/, ''), folder: '', agent: false });
            if (f) files.push(f);
          } else if (depth > 0 && !n.includes('.')) await walk(p, depth - 1);
        }
      };
      await walk(join(h.codex, S.codex.sessions), 3);
      await walk(join(h.codex, S.codex.archived), 0);
    }),
    guard('gemini', async () => {
      const root = join(h.gemini, S.gemini.dir, S.gemini.tmp);
      for (const dir of await names(io, root)) {
        const chats = join(root, dir, S.gemini.chats);
        const list = await names(io, chats);
        if (list.length === 0) continue;
        let folder = '';
        try { folder = (await readFile(join(root, dir, '.project_root'), 'utf8')).trim(); } catch { /* an older layout: hash folder, no root file */ }
        for (const n of list) {
          if (!n.startsWith(S.gemini.filePrefix) || !(n.endsWith('.jsonl') || n.endsWith('.json'))) continue;
          const f = await fileOf(io, { cli: 'gemini', path: join(chats, n), format: 'gemini', whole: n.endsWith('.json'), nativeId: stripExt(n), folder, agent: false });
          if (f) files.push(f);
        }
      }
    }),
    guard('grok', async () => {
      const root = join(h.grok, S.grok.sessions);
      for (const enc of await names(io, root)) {
        let folder = '';
        try { folder = decodeURIComponent(enc); } catch { folder = enc; }
        for (const id of await names(io, join(root, enc))) {
          const f = await fileOf(io, { cli: 'grok', path: join(root, enc, id, S.grok.history), format: 'grok', whole: false, nativeId: id, folder, agent: false, sideFile: join(root, enc, id, S.grok.summary) });
          if (f) files.push(f);
        }
      }
    }),
    guard('cursor', async () => {
      // IDX-1405: the transcript's folder name is lossy; each chat's `chats/<md5 of folder>/<id>/meta.json` carries its `cwd` (read-only, capped like every list).
      const folders = new Map<string, string>();
      const chats = join(h.cursor, S.cursor.chats);
      for (const hash of await names(io, chats)) {
        for (const id of await names(io, join(chats, hash))) {
          const meta = join(chats, hash, id, 'meta.json');
          const st = await statOf(io, meta);
          if (!st || st.size > RECALL.limits.metaBytes) continue;
          try { const j: unknown = JSON.parse(await readFile(meta, 'utf8')); if (isObj(j) && typeof j.cwd === 'string' && j.cwd) folders.set(id, j.cwd); } catch { /* not this chat */ }
        }
      }
      const root = join(h.cursor, S.cursor.projects);
      for (const slug of await names(io, root)) {
        const tr = join(root, slug, S.cursor.transcripts);
        for (const id of await names(io, tr)) {
          const p = id.endsWith('.jsonl') ? join(tr, id) : join(tr, id, `${id}.jsonl`);
          const f = await fileOf(io, { cli: 'cursor', path: p, format: 'cursor', whole: false, nativeId: stripExt(id), folder: folders.get(stripExt(id)) ?? '', agent: false });
          if (f) files.push(f);
        }
      }
    }),
  ]);
  // IDX-1555: every file that exists is returned; the per-pass read cap is applied by the pass to what it READS, never to what is remembered.
  return { files: files.sort((a, b) => b.mtimeMs - a.mtimeMs), unreadable };
}

/** Antigravity: one row per top-level conversation (its messages are binary; the title and preview are what can be searched). */
export function listAgySummaries(h: RecallHomes): SummaryChat[] {
  const file = join(h.home, ...RECALL.stores.antigravity.summaries);
  let db: Database.Database | undefined;
  try {
    db = new Database(file, { readonly: true, fileMustExist: true });
    const rows = db.prepare(`SELECT conversation_id AS id, title, preview, last_modified_time AS at, workspace_uris AS ws,
        COALESCE(parent_conversation_id, '') AS parent FROM conversation_summaries`).all() as Array<Record<string, unknown>>;
    const out: SummaryChat[] = [];
    for (const r of rows) {
      if (typeof r.id !== 'string' || !r.id || (typeof r.parent === 'string' && r.parent)) continue;
      const title = typeof r.title === 'string' ? r.title.trim() : '';
      const preview = typeof r.preview === 'string' ? r.preview.trim() : '';
      if (!title && !preview) continue;
      let folder = '';
      try {
        const uris: unknown = JSON.parse(typeof r.ws === 'string' ? r.ws : '[]');
        const first = Array.isArray(uris) ? uris.find((u): u is string => typeof u === 'string' && u.startsWith('file:')) : undefined;
        if (first) folder = fileURLToPath(first);
      } catch { /* no folder */ }
      const at = typeof r.at === 'string' ? Date.parse(r.at.replace(' ', 'T')) : NaN;
      out.push({ cli: 'antigravity', key: `antigravity:${r.id}`, nativeId: r.id, title, preview, folder, updatedAt: Number.isFinite(at) ? at : 0, fingerprint: `${title}|${preview}|${String(r.at)}` });
    }
    return out;
  } catch {
    return [];
  } finally { try { db?.close(); } catch { /* closed */ } }
}

// ------------------------------------------------------------------ one line → what was said

export interface Said { role: 'user' | 'assistant'; text: string; ts: number }
export interface LineMeta {
  folder?: string | undefined;
  title?: string | undefined;
  /** A title the person gave: wins over a generated one. */
  customTitle?: string | undefined;
  nativeId?: string | undefined;
  startedAt?: number | undefined;
  agent?: boolean | undefined;
  /** The store rewrote its history (Gemini `$set` / `$rewindTo`): the chat is read again from the start. */
  reset?: boolean | undefined;
}
export interface LineOut {
  said?: Said[] | undefined;
  meta?: LineMeta | undefined;
  /** Claude: the line belongs to a sub-agent's side chain (kept only when reading that sub-agent's own file). */
  sidechain?: boolean | undefined;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);
const tsOf = (v: unknown): number => { if (typeof v === 'number') return v; const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : 0; };

/** The text items of a message's content (string, or a list of `{type: text | input_text | output_text, text}`); never tool output. */
export function textOfContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const out: string[] = [];
  for (const c of content) {
    if (!isObj(c)) continue;
    const t = c.type ?? 'text';
    if ((t === 'text' || t === 'input_text' || t === 'output_text') && typeof c.text === 'string') out.push(c.text);
  }
  return out.join('\n');
}

const NOISE = new RegExp(`<(${RECALL.noiseTags.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?:\\s[^>]*)?>[\\s\\S]*?</\\1>`, 'g');
/** CLI-added wrappers removed; whitespace kept. */
export const stripNoise = (t: string): string => t.replace(NOISE, ' ').trim();

const parse = (line: string): Obj | undefined => { try { const v: unknown = JSON.parse(line); return isObj(v) ? v : undefined; } catch { return undefined; } };

export function claudeLine(line: string): LineOut | undefined {
  const d = parse(line);
  if (!d) return undefined;
  const meta: LineMeta = {};
  if (typeof d.cwd === 'string') meta.folder = d.cwd;
  if (typeof d.sessionId === 'string') meta.nativeId = d.sessionId;
  if (d.entrypoint === 'sdk-cli') meta.agent = true;
  if (d.type === 'ai-title') meta.title = str(d.aiTitle);
  if (d.type === 'custom-title') meta.customTitle = str(d.customTitle);
  if (d.type === 'summary') meta.title = str(d.summary);
  if ((d.type !== 'user' && d.type !== 'assistant') || d.isMeta === true || d.isCompactSummary === true || d.isVisibleInTranscriptOnly === true) return { meta };
  const m = isObj(d.message) ? d.message : {};
  const text = stripNoise(textOfContent(m.content));
  if (!text) return { meta };
  return { meta, said: [{ role: d.type, text, ts: tsOf(d.timestamp) }], ...(d.isSidechain === true ? { sidechain: true } : {}) };
}

export function codexLine(line: string): LineOut | undefined {
  const d = parse(line);
  if (!d) return undefined;
  const p = isObj(d.payload) ? d.payload : {};
  const ts = tsOf(d.timestamp);
  if (d.type === 'session_meta') {
    return { meta: { folder: str(p.cwd), nativeId: str(p.id), startedAt: tsOf(p.timestamp) || ts, agent: p.originator === 'codex_exec' || p.source === 'exec' } };
  }
  if (d.type === 'event_msg' && p.type === 'user_message' && typeof p.message === 'string') {
    const text = stripNoise(p.message);
    return text ? { said: [{ role: 'user', text, ts }] } : undefined;
  }
  if (d.type === 'response_item' && p.type === 'message' && p.role === 'assistant') {
    const text = stripNoise(textOfContent(p.content));
    return text ? { said: [{ role: 'assistant', text, ts }] } : undefined;
  }
  return undefined;
}

function geminiRecord(r: Obj): Said | undefined {
  if (r.type !== 'user' && r.type !== 'gemini') return undefined;
  const c = r.content;
  const text = stripNoise(typeof c === 'string' ? c : textOfContent(Array.isArray(c) ? c.map((x) => (isObj(x) && typeof x.text === 'string' && x.type === undefined ? { type: 'text', text: x.text } : x)) : c));
  return text ? { role: r.type === 'user' ? 'user' : 'assistant', text, ts: tsOf(r.timestamp) } : undefined;
}

export function geminiLine(line: string): LineOut | undefined {
  const d = parse(line);
  if (!d) return undefined;
  if (typeof d.$rewindTo === 'string' || isObj(d.$set)) return { meta: { reset: true } };
  if (typeof d.sessionId === 'string') {
    const said = Array.isArray(d.messages) ? d.messages.flatMap((m) => (isObj(m) ? [geminiRecord(m)].filter((x): x is Said => !!x) : [])) : [];
    return { meta: { nativeId: d.sessionId, startedAt: tsOf(d.startTime) || undefined }, said };
  }
  const s = geminiRecord(d);
  return s ? { said: [s] } : undefined;
}

/** A whole Gemini session file, `.json` or `.jsonl`, with its rewinds and replacements applied (the CLI's own reading, from its adapter). */
export function geminiWhole(text: string): LineOut[] {
  const conv = parseGeminiConversation(text);
  const said = conv.records.flatMap((r) => { const s = isObj(r) ? geminiRecord(r as unknown as Obj) : undefined; return s ? [s] : []; });
  const head = /"startTime"\s*:\s*"([^"]+)"/.exec(text.slice(0, RECALL.text.headerScanBytes));
  return [{ meta: { nativeId: conv.sessionId, startedAt: head ? tsOf(head[1]) || undefined : undefined }, said }];
}

const QUERY = /<user_query>\s*([\s\S]*?)\s*<\/user_query>/;
export function grokLine(line: string): LineOut | undefined {
  const d = parse(line);
  if (!d) return undefined;
  if (d.type === 'user' && d.synthetic_reason === undefined) {
    // IDX-1405: Grok wraps what was typed in <user_query> (its adapter unwraps it the same way); a list showed the tags.
    const raw = textOfContent(d.content);
    const m = QUERY.exec(raw);
    const text = stripNoise(m ? m[1]! : raw);
    return text ? { said: [{ role: 'user', text, ts: 0 }] } : undefined;
  }
  if (d.type === 'assistant') {
    const text = stripNoise(textOfContent(d.content));
    return text ? { said: [{ role: 'assistant', text, ts: 0 }] } : undefined;
  }
  return undefined;
}

export function cursorLine(line: string): LineOut | undefined {
  const d = parse(line);
  if (!d || (d.role !== 'user' && d.role !== 'assistant')) return undefined;
  const raw = textOfContent(isObj(d.message) ? d.message.content : undefined);
  let text = raw;
  if (d.role === 'user') { const m = QUERY.exec(raw); text = m ? m[1]! : raw.includes('<') ? '' : raw; }
  text = stripNoise(text);
  return text ? { said: [{ role: d.role, text, ts: 0 }] } : undefined;
}

export const LINE_READERS: Record<ChatFile['format'], (line: string) => LineOut | undefined> = {
  claude: claudeLine, codex: codexLine, gemini: geminiLine, grok: grokLine, cursor: cursorLine,
};

/** Grok's `summary.json`: the generated title, the folder and the start. */
export async function grokSummary(file: string): Promise<LineMeta> {
  try {
    const st = await stat(file);
    if (st.size > RECALL.limits.chunkBytes) return {};
    const j: unknown = JSON.parse(await readFile(file, 'utf8'));
    if (!isObj(j)) return {};
    const info = isObj(j.info) ? j.info : {};
    return { title: str(j.generated_title) ?? str(j.session_summary), folder: str(info.cwd), startedAt: tsOf(j.created_at) || undefined };
  } catch { return {}; }
}
