import { createHash } from 'node:crypto';
import { open as openFile, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { geminiRecordsToMessages, parseGeminiConversation, projectTempDirs } from '@idx/adapter-gemini';
import { grokRecordsToMessages, parseGrokHistory } from '@idx/adapter-grok';
import { CHAT_SYNC, OPENCODE_CLI, OUTSIDE_CHATS } from '@idx/protocol/config';
import type { DriverMessage, Part } from '@idx/protocol/driver';
import type { OutsideCli } from '@idx/protocol/schemas';

/**
 * IDX-716: read-only readers of each CLI's own chat store for one folder. Shapes verified 31 Oct 2026 against Claude Code 2.1.295,
 * Gemini CLI 0.65.0, Grok 1.0.70, cursor-agent 2026.10.22 and agy 1.4.7 (research IDX-716/plan.md, IDX-625/p0-capture.md).
 * Nothing here writes: files are read with `readFile`, SQLite stores are opened `readonly` + `fileMustExist`. A store that is
 * missing lists nothing; one that cannot be parsed throws, and the caller says "can't read <CLI> history".
 */

/** One conversation found in a store. `file` + `fingerprint` key the parse cache; `parse` reads its messages (may be absent). */
export interface Found {
  cli: OutsideCli;
  nativeId: string;
  lastModified: number;
  createdAt?: number | undefined;
  /** The CLI's own title (Grok generated title, Cursor name, agy title, Claude custom title / summary). */
  title?: string | undefined;
  firstPrompt?: string | undefined;
  /** A count the store keeps itself (Grok summary, agy steps), used when the messages are not parsed. */
  storeCount?: number | undefined;
  countUnit: 'messages' | 'steps';
  readable: boolean;
  /** The CLI's own preview line (agy). */
  note?: string | undefined;
  /** What the parse cache is keyed on. */
  fingerprint: string;
  size: number;
  /** IDX-1405: the folder the chat ran in (set by the readers that can list every folder: `cwd` null). */
  folder?: string | undefined;
}

export interface Parsed { messages: DriverMessage[] }

export interface StoreHomes {
  /** The user's home (HOME of the host, or a test's scratch home). */
  home: string;
  /** `$GROK_HOME`, else `<home>/.grok`. */
  grokHome: string;
  /** `$CURSOR_CONFIG_DIR`, else `<home>/.cursor`. */
  cursorHome: string;
  /** `$KIMI_CODE_HOME`, else `<home>/.kimi-code`. */
  kimiHome: string;
  /** IDX-1167: `$CODEX_HOME`, else `<home>/.codex`; the chats are `sessions/<y>/<m>/<d>/rollout-<time>-<thread id>.jsonl`. */
  codexHome?: string | undefined;
  /** OpenCode's XDG data home (`$XDG_DATA_HOME`, else `<home>/.local/share`); the db is at `opencode/opencode.db` inside it. */
  opencodeHome: string;
  /** `$GEMINI_CLI_HOME`, else `<home>`. */
  geminiHome: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const names = async (dir: string): Promise<string[]> => { try { return await readdir(dir); } catch { return []; } };
const statOf = async (file: string): Promise<{ mtimeMs: number; size: number } | undefined> => { try { const s = await stat(file); return { mtimeMs: s.mtimeMs, size: s.size }; } catch { return undefined; } };
const readJson = async (file: string): Promise<unknown> => { try { return JSON.parse(await readFile(file, 'utf8')) as unknown; } catch { return undefined; } };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The folder as given and with links resolved (each CLI keys by its process cwd, which the OS reports resolved). */
export async function cwdForms(cwd: string): Promise<string[]> {
  return [...new Set([resolve(cwd), await realpath(cwd).catch(() => resolve(cwd))])];
}

/** Newest first, capped (a huge store never stalls a list). */
const newest = <T extends { lastModified: number }>(rows: T[]): T[] => rows.sort((a, b) => b.lastModified - a.lastModified).slice(0, OUTSIDE_CHATS.scanLimit);

/**
 * IDX-1555: what one background pass lists once and shares across projects. Codex's rollouts (walk + head reads) and Kimi's session index
 * are the same for every project, so a pass reads each once and groups by folder in memory; nothing is kept after the pass. A caller with
 * no pass passes nothing and gets a fresh one (the old per-call behaviour). `calls` counts the real store reads (tests).
 */
export interface PassListings {
  codex?: Promise<CodexRow[]> | undefined;
  kimi?: Promise<KimiLine[] | null> | undefined;
  calls: { codex: number; kimi: number };
}
export const newPassListings = (): PassListings => ({ calls: { codex: 0, kimi: 0 } });

// ---------------------------------------------------------------- Gemini CLI

/** `<home>/.gemini/tmp/<slug>/chats/session-*.json(l)` for this folder (projects.json slug, or a dir whose `.project_root` names it). */
export async function listGemini(h: StoreHomes, cwd: string): Promise<Array<Found & { file: string }>> {
  const g = CHAT_SYNC.gemini;
  const out: Array<Found & { file: string }> = [];
  const seen = new Set<string>();
  for (const form of await cwdForms(cwd)) {
    for (const dir of await projectTempDirs(h.geminiHome, form)) {
      const chats = join(dir, g.chatsDir);
      for (const f of await names(chats)) {
        if (!f.startsWith(g.filePrefix) || !(f.endsWith('.jsonl') || f.endsWith('.json'))) continue;
        const file = join(chats, f);
        if (seen.has(file)) continue;
        seen.add(file);
        const st = await statOf(file);
        if (!st) continue;
        // The id is in the header line; read only the start of the file for the list.
        let head = '';
        try { head = (await readFile(file, 'utf8')).slice(0, OUTSIDE_CHATS.headBytes); } catch { continue; }
        const m = /"sessionId"\s*:\s*"([^"]+)"/.exec(head);
        if (!m) continue;
        const startTime = /"startTime"\s*:\s*"([^"]+)"/.exec(head);
        out.push({
          cli: 'gemini', nativeId: m[1]!, lastModified: st.mtimeMs, ...(startTime ? { createdAt: Date.parse(startTime[1]!) || undefined } : {}),
          countUnit: 'messages', readable: true, fingerprint: `${st.mtimeMs}:${st.size}`, size: st.size, file,
        });
      }
    }
  }
  // Two files with one id (the CLI's collision copies): the newest wins.
  const byId = new Map<string, Found & { file: string }>();
  for (const r of out) { const prev = byId.get(r.nativeId); if (!prev || prev.lastModified < r.lastModified) byId.set(r.nativeId, r); }
  return newest([...byId.values()]);
}

export async function parseGemini(file: string): Promise<Parsed> {
  const conv = parseGeminiConversation(await readFile(file, 'utf8'));
  return { messages: geminiRecordsToMessages(conv.records, 'outside', 0) };
}

// ---------------------------------------------------------------- Grok

/** `<grok home>/sessions/<encodeURIComponent(cwd)>/<id>/` with `summary.json` and `chat_history.jsonl`. */
export async function listGrok(h: StoreHomes, cwd: string): Promise<Array<Found & { file: string }>> {
  const g = CHAT_SYNC.grok;
  const out: Array<Found & { file: string }> = [];
  for (const form of await cwdForms(cwd)) {
    const dir = join(h.grokHome, g.sessionsDir, encodeURIComponent(form));
    for (const id of await names(dir)) {
      const file = join(dir, id, g.historyFile);
      const st = await statOf(file);
      if (!st || out.some((r) => r.nativeId === id)) continue;
      const sum = await readJson(join(dir, id, 'summary.json'));
      const s = isObj(sum) ? sum : {};
      const str = (k: string): string | undefined => (typeof s[k] === 'string' && (s[k] as string).trim() ? (s[k] as string).trim() : undefined);
      const info = isObj(s.info) ? s.info : {};
      if (typeof info.cwd === 'string' && resolve(info.cwd) !== form && (await realpath(info.cwd).catch(() => info.cwd)) !== form) continue; // another folder's session
      const updated = Date.parse(str('last_active_at') ?? str('updated_at') ?? '') || st.mtimeMs;
      out.push({
        cli: 'grok', nativeId: typeof info.id === 'string' && info.id ? info.id : id, lastModified: Math.max(updated, st.mtimeMs),
        createdAt: Date.parse(str('created_at') ?? '') || undefined, title: str('generated_title') ?? str('session_summary'),
        ...(typeof s.num_chat_messages === 'number' ? { storeCount: s.num_chat_messages } : {}),
        countUnit: 'messages', readable: true, fingerprint: `${st.mtimeMs}:${st.size}`, size: st.size, file,
      });
    }
  }
  return newest(out);
}

export async function parseGrok(file: string): Promise<Parsed> {
  return { messages: grokRecordsToMessages(parseGrokHistory(await readFile(file, 'utf8')), 'outside', 0) };
}

// ---------------------------------------------------------------- Cursor

/** Cursor's project slug: the path without its leading slash, every other character than a letter or digit as `-` (`Users-me-My-App`). */
export const cursorSlug = (cwd: string): string => cwd.replace(/^\/+/, '').replace(/[^A-Za-z0-9]/g, '-');

/** `<cursor home>/chats/<md5(cwd)>/<id>/meta.json` + `store.db` (name); readable text from `projects/<slug>/agent-transcripts/<id>/<id>.jsonl`. */
export async function listCursor(h: StoreHomes, cwd: string): Promise<Array<Found & { file: string | undefined }>> {
  const out: Array<Found & { file: string | undefined }> = [];
  for (const form of await cwdForms(cwd)) {
    const dir = join(h.cursorHome, 'chats', createHash('md5').update(form).digest('hex'));
    for (const id of await names(dir)) {
      if (!UUID.test(id) || out.some((r) => r.nativeId === id)) continue;
      const meta = await readJson(join(dir, id, 'meta.json'));
      const m = isObj(meta) ? meta : {};
      if (m.hasConversation === false) continue; // an empty chat the CLI made at start
      const dbStat = await statOf(join(dir, id, 'store.db'));
      const name = dbStat ? cursorChatName(join(dir, id, 'store.db')) : undefined;
      const file = await cursorTranscript(h, form, id);
      const tStat = file ? await statOf(file) : undefined;
      const updated = typeof m.updatedAtMs === 'number' ? m.updatedAtMs : Math.max(dbStat?.mtimeMs ?? 0, tStat?.mtimeMs ?? 0);
      if (!updated) continue;
      out.push({
        cli: 'cursor', nativeId: id, lastModified: updated, ...(typeof m.createdAtMs === 'number' ? { createdAt: m.createdAtMs } : {}), title: name,
        countUnit: 'messages', readable: file !== undefined, fingerprint: `${updated}:${tStat?.mtimeMs ?? 0}:${tStat?.size ?? 0}`, size: tStat?.size ?? 0, file,
      });
    }
  }
  return newest(out);
}

/** The chat's name from `store.db` table `meta`, key `0` (hex of a JSON object). Only `name` is read; the rest (keys) is never kept or logged. */
function cursorChatName(file: string): string | undefined {
  let db: Database.Database | undefined;
  try {
    db = new Database(file, { readonly: true, fileMustExist: true });
    const row = db.prepare("SELECT value FROM meta WHERE key = '0'").get() as { value?: unknown } | undefined;
    if (typeof row?.value !== 'string') return undefined;
    const j: unknown = JSON.parse(Buffer.from(row.value, 'hex').toString('utf8'));
    return isObj(j) && typeof j.name === 'string' && j.name.trim() ? j.name.trim() : undefined;
  } catch { return undefined; } finally { try { db?.close(); } catch { /* closed */ } }
}

async function cursorTranscript(h: StoreHomes, cwd: string, id: string): Promise<string | undefined> {
  const projects = join(h.cursorHome, 'projects');
  const at = (slug: string): string => join(projects, slug, 'agent-transcripts', id, `${id}.jsonl`);
  const first = at(cursorSlug(cwd));
  if (await statOf(first)) return first;
  // The slug rule is inferred from real folders: fall back to any project folder holding that (unique) chat id.
  for (const slug of await names(projects)) if (await statOf(at(slug))) return at(slug);
  return undefined;
}

const QUERY = /<user_query>\s*([\s\S]*?)\s*<\/user_query>/;

/** Cursor transcript lines `{role, message: {content: [{type: 'text', text} | {type: 'tool_use', name, input}]}}`. */
export async function parseCursor(file: string): Promise<Parsed> {
  const messages: DriverMessage[] = [];
  const lines = (await readFile(file, 'utf8')).split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.trim()) continue;
    let r: unknown;
    try { r = JSON.parse(line); } catch { continue; }
    if (!isObj(r) || (r.role !== 'user' && r.role !== 'assistant')) continue;
    const content = isObj(r.message) && Array.isArray(r.message.content) ? r.message.content : [];
    const parts: Part[] = [];
    for (const p of content) {
      if (!isObj(p)) continue;
      if (p.type === 'text' && typeof p.text === 'string') {
        if (r.role === 'user') {
          // The user's words ride inside <user_query>; a user row without one is context the CLI added (timestamps, agent lists).
          const m = QUERY.exec(p.text);
          const t = m ? m[1]!.trim() : p.text.includes('<') ? '' : p.text.trim();
          if (t) parts.push({ type: 'text', text: t });
        } else if (p.text.trim()) parts.push({ type: 'text', text: p.text });
      } else if (p.type === 'tool_use' && r.role === 'assistant') {
        parts.push({ type: 'tool_use', id: typeof p.id === 'string' ? p.id : `cursor-tool:${i}`, name: typeof p.name === 'string' ? p.name : 'Tool', input: isObj(p.input) ? p.input : {} });
      }
    }
    if (parts.length > 0) messages.push({ id: `cursor-file:${i}`, sessionId: 'outside', role: r.role, ts: 0, parts });
  }
  return { messages };
}

// ---------------------------------------------------------------- Kimi Code

/**
 * IDX-969: `<kimi home>/session_index.jsonl` (one line per session: sessionId, sessionDir, workDir) names the folder of each chat;
 * `<sessionDir>/state.json` has createdAt / updatedAt (ISO), title and lastPrompt; the text is in `<sessionDir>/agents/main/wire.jsonl`.
 * Shapes seen on kimi 0.20.1 (docs/adapters/kimi.md). The title and prompt can hold invisible tag characters (U+E0000..E007F): stripped.
 */
const TAGS = /[\u{E0000}-\u{E007F}]/gu;
const clean = (s: unknown): string | undefined => (typeof s === 'string' ? s.replace(TAGS, '').trim() || undefined : undefined);
interface KimiLine { sessionId: string; sessionDir: string; workDir: string }
/** The whole `session_index.jsonl` once (null = unreadable or absent). */
async function readKimiIndex(h: StoreHomes): Promise<KimiLine[] | null> {
  let index: string;
  try { index = await readFile(join(h.kimiHome, 'session_index.jsonl'), 'utf8'); } catch { return null; }
  const lines: KimiLine[] = [];
  for (const line of index.split('\n')) {
    if (!line.trim()) continue;
    let r: unknown;
    try { r = JSON.parse(line); } catch { continue; }
    if (!isObj(r) || typeof r.sessionId !== 'string' || typeof r.sessionDir !== 'string' || typeof r.workDir !== 'string') continue;
    lines.push({ sessionId: r.sessionId, sessionDir: r.sessionDir, workDir: r.workDir });
  }
  return lines;
}
export async function listKimi(h: StoreHomes, cwd: string | null, shared: PassListings = newPassListings()): Promise<Array<Found & { file: string }>> {
  const out: Array<Found & { file: string }> = [];
  // IDX-1405: `cwd` null = every folder (Past chats); the caps are the same.
  const forms = cwd === null ? null : new Set(await cwdForms(cwd));
  // IDX-1555: the index is read once per pass; each project then takes its own folder's lines (and stats only those sessions).
  const index = await (shared.kimi ??= (shared.calls.kimi++, readKimiIndex(h)));
  if (index === null) return [];
  for (const r of index) {
    if (forms !== null && !forms.has(r.workDir)) continue;
    if (out.some((o) => o.nativeId === r.sessionId)) continue;
    const dir = r.sessionDir;
    const file = join(dir, 'agents', 'main', 'wire.jsonl');
    const st = await statOf(file);
    if (!st) continue;
    const state = await readJson(join(dir, 'state.json'));
    const s = isObj(state) ? state : {};
    const updated = typeof s.updatedAt === 'string' ? Date.parse(s.updatedAt) : NaN;
    const created = typeof s.createdAt === 'string' ? Date.parse(s.createdAt) : NaN;
    const last = Number.isFinite(updated) ? Math.max(updated, st.mtimeMs) : st.mtimeMs;
    out.push({
      cli: 'kimi', nativeId: r.sessionId, lastModified: last, ...(Number.isFinite(created) ? { createdAt: created } : {}),
      title: clean(s.title), firstPrompt: clean(s.lastPrompt), countUnit: 'messages', readable: true, fingerprint: `${last}:${st.size}`, size: st.size, file, folder: r.workDir,
    });
  }
  return newest(out);
}

/** Wire log -> messages: the user's prompts (`context.append_message`, not the CLI's own system reminders) and the assistant's text parts. */
export async function parseKimi(file: string): Promise<Parsed> {
  const messages: DriverMessage[] = [];
  const lines = (await readFile(file, 'utf8')).split('\n');
  let open: { key: string; at: number; text: string } | undefined;
  const flush = (): void => {
    if (open && open.text.trim()) messages.push({ id: `kimi-file:${open.at}`, sessionId: 'outside', role: 'assistant', ts: 0, parts: [{ type: 'text', text: open.text }] });
    open = undefined;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.startsWith('{"type":"context.append_message"') && !line.startsWith('{"type":"context.append_loop_event"')) continue;
    let r: unknown;
    try { r = JSON.parse(line); } catch { continue; }
    if (!isObj(r)) continue;
    if (r.type === 'context.append_message' && isObj(r.message) && r.message.role === 'user' && Array.isArray(r.message.content)) {
      const text = r.message.content.flatMap((c) => (isObj(c) && c.type === 'text' && typeof c.text === 'string' ? [c.text] : [])).join('\n').trim();
      if (text && !text.startsWith('<system-reminder>')) { flush(); messages.push({ id: `kimi-file:${i}`, sessionId: 'outside', role: 'user', ts: 0, parts: [{ type: 'text', text }] }); }
    } else if (r.type === 'context.append_loop_event' && isObj(r.event) && r.event.type === 'content.part' && isObj(r.event.part) && r.event.part.type === 'text' && typeof r.event.part.text === 'string') {
      const key = `${String(r.event.turnId)}`;
      if (open && open.key !== key) flush();
      open = open ? { ...open, text: open.text + r.event.part.text } : { key, at: i, text: r.event.part.text };
    }
  }
  flush();
  return { messages };
}

// ---------------------------------------------------------------- Codex

/**
 * IDX-1167: Codex writes one rollout file per thread, `<codex home>/sessions/<y>/<m>/<d>/rollout-<time>-<thread id>.jsonl` (the thread id of
 * `thread/start` is the id in the name: rollout/src/recorder.rs, rust-v0.167.1). Its first line is `session_meta` (payload.id, payload.cwd); the text is
 * `event_msg` / `user_message` and `response_item` / `message` (assistant `output_text`), the shapes the Past chats reader already uses (recall/sources.ts).
 * Read-only: the head of each file is read for the folder, newest files first.
 */
const codexText = (content: unknown): string => (Array.isArray(content) ? content.flatMap((c) => (isObj(c) && typeof c.text === 'string' ? [c.text] : [])).join('\n') : '').trim();
const codexNoise = (t: string): boolean => t.startsWith('<environment_context>') || t.startsWith('<user_instructions>') || t.startsWith('<system-reminder>');
type CodexRow = Found & { file: string; rolloutFolder: string };
/** The newest `filesChecked` rollouts of the whole store, each with the folder its first line names (no folder filter: shared by every project of a pass). */
async function readCodexAll(h: StoreHomes): Promise<CodexRow[]> {
  const files: Array<{ file: string; mtimeMs: number; size: number }> = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    for (const n of await names(dir)) {
      const p = join(dir, n);
      if (n.endsWith('.jsonl') && n.startsWith('rollout-')) { const st = await statOf(p); if (st) files.push({ file: p, ...st }); }
      else if (depth > 0 && !n.includes('.')) await walk(p, depth - 1);
    }
  };
  await walk(join(h.codexHome ?? join(h.home, '.codex'), 'sessions'), 3);
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const out: CodexRow[] = [];
  for (const f of files.slice(0, OUTSIDE_CHATS.codex.filesChecked)) {
    let head = '';
    try {
      const fh = await openFile(f.file, 'r');
      try { const buf = Buffer.alloc(OUTSIDE_CHATS.codex.headBytes); const { bytesRead } = await fh.read(buf, 0, OUTSIDE_CHATS.codex.headBytes, 0); head = buf.toString('utf8', 0, bytesRead); } finally { await fh.close(); }
    } catch { continue; }
    let id: string | undefined;
    let folder: string | undefined;
    let created: number | undefined;
    let first: string | undefined;
    for (const line of head.split('\n')) {
      if (!line.startsWith('{')) continue;
      let r: unknown;
      try { r = JSON.parse(line); } catch { continue; }
      if (!isObj(r) || !isObj(r.payload)) continue;
      if (r.type === 'session_meta') {
        if (r.payload.source === 'exec' || r.payload.originator === 'codex_exec') { id = undefined; break; } // a one-shot `codex exec` run is not a chat
        id = typeof r.payload.id === 'string' ? r.payload.id : undefined;
        folder = typeof r.payload.cwd === 'string' ? r.payload.cwd : undefined;
        const t = typeof r.payload.timestamp === 'string' ? Date.parse(r.payload.timestamp) : NaN;
        if (Number.isFinite(t)) created = t;
      } else if (first === undefined && r.type === 'event_msg' && r.payload.type === 'user_message' && typeof r.payload.message === 'string' && !codexNoise(r.payload.message)) {
        first = r.payload.message.trim().slice(0, OUTSIDE_CHATS.codex.firstPromptChars);
      }
    }
    if (id === undefined || folder === undefined) continue;
    out.push({ cli: 'codex', nativeId: id, lastModified: f.mtimeMs, ...(created !== undefined ? { createdAt: created } : {}), firstPrompt: first, countUnit: 'messages', readable: true, fingerprint: `${f.mtimeMs}:${f.size}`, size: f.size, file: f.file, rolloutFolder: folder });
  }
  return out;
}

export async function listCodex(h: StoreHomes, cwd: string, shared: PassListings = newPassListings()): Promise<Array<Found & { file: string }>> {
  const forms = new Set(await cwdForms(cwd));
  // IDX-1555: walked and head-read once per pass, then grouped by folder here (same caps as before: the newest `filesChecked` files of the store).
  const all = await (shared.codex ??= (shared.calls.codex++, readCodexAll(h)));
  const out: Array<Found & { file: string }> = [];
  for (const { rolloutFolder, ...row } of all) {
    if (!forms.has(rolloutFolder) || out.some((o) => o.nativeId === row.nativeId)) continue;
    out.push(row);
  }
  return newest(out);
}

/** A rollout -> messages: the person's prompts and the assistant's text. Tool calls and reasoning are not carried (Codex keeps them; the chat resumes with them). */
export async function parseCodex(file: string): Promise<Parsed> {
  const messages: DriverMessage[] = [];
  const lines = (await readFile(file, 'utf8')).split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.startsWith('{')) continue;
    let r: unknown;
    try { r = JSON.parse(line); } catch { continue; }
    if (!isObj(r) || !isObj(r.payload)) continue;
    const ts = typeof r.timestamp === 'string' && Number.isFinite(Date.parse(r.timestamp)) ? Date.parse(r.timestamp) : 0;
    if (r.type === 'event_msg' && r.payload.type === 'user_message' && typeof r.payload.message === 'string') {
      const text = r.payload.message.trim();
      if (text && !codexNoise(text)) messages.push({ id: `codex-file:${i}`, sessionId: 'outside', role: 'user', ts, parts: [{ type: 'text', text }] });
    } else if (r.type === 'response_item' && r.payload.type === 'message' && r.payload.role === 'assistant') {
      const text = codexText(r.payload.content);
      if (text) messages.push({ id: `codex-file:${i}`, sessionId: 'outside', role: 'assistant', ts, parts: [{ type: 'text', text }] });
    }
  }
  return { messages };
}

// ---------------------------------------------------------------- OpenCode

/**
 * IDX-970: OpenCode keeps every session in one SQLite file, `<data home>/opencode/opencode.db` (XDG data home; default ~/.local/share). Shapes seen on
 * opencode 2.2.5 (docs/adapters/opencode.md): table `session_v2` (id, directory, title, parent_id, time_created, time_updated), table `session_message`
 * (session_id, seq, type `user` | `assistant` | ..., data JSON: `user` has `text`; `assistant` has `content[]` of `text`, `reasoning`, `tool`).
 * Opened `readonly`; nothing is written. A row's `file` is `<db path>#<session id>` so the parse cache can key on it.
 */
export const opencodeDbPath = (h: StoreHomes): string => join(h.opencodeHome, OPENCODE_CLI.dbRelPath);
const withOpenCodeDb = <T>(file: string, f: (db: Database.Database) => T): T | undefined => {
  let db: Database.Database | undefined;
  try { db = new Database(file, { readonly: true, fileMustExist: true }); return f(db); } catch { return undefined; } finally { try { db?.close(); } catch { /* closed */ } }
};

/**
 * IDX-1555: OpenCode has two store shapes. The newer one (2.x) keeps `session_v2` + `session_message`. Versions up to 1.19.6 (checked in the
 * public source, anomalyco/opencode tag v1.19.6, packages/core/src/session/sql.ts and packages/schema/src/v1/session.ts) keep `session`
 * (same id / directory / title / parent_id / time_created / time_updated / time_archived columns), `message` (id, session_id, time_created,
 * data JSON with `role`) and `part` (id, message_id, session_id, data JSON: `type` text | reasoning | tool, `text`, `tool`, `callID`, `state.input`).
 * The shape is read from `sqlite_master` and `PRAGMA table_info` (read-only); a column that is not there is simply absent for that field.
 */
export type OpenCodeShape = { kind: 'v2' | 'legacy'; sessionTable: string; sessionCols: ReadonlySet<string>; hasPart: boolean } | { kind: 'unsupported'; reason: string };
export function openCodeShape(db: Database.Database): OpenCodeShape {
  const tables = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((r) => r.name));
  const cols = (t: string): Set<string> => new Set((db.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string }>).map((r) => r.name));
  const kind = tables.has('session_v2') && tables.has('session_message') ? 'v2' : tables.has('session') && tables.has('message') ? 'legacy' : undefined;
  if (!kind) return { kind: 'unsupported', reason: 'no session_v2 / session_message and no session / message tables' };
  const sessionTable = kind === 'v2' ? 'session_v2' : 'session';
  const sessionCols = cols(sessionTable);
  if (!sessionCols.has('id') || !sessionCols.has('directory')) return { kind: 'unsupported', reason: `${sessionTable} has no id or directory column` };
  if (kind === 'legacy') {
    const m = cols('message');
    if (!m.has('session_id') || !m.has('data')) return { kind: 'unsupported', reason: 'message has no session_id or data column' };
  }
  return { kind, sessionTable, sessionCols, hasPart: kind === 'legacy' && tables.has('part') };
}
/** The shape of the db at `file` (throws when it cannot be opened); used by the Past chats probe. */
export function openCodeShapeOf(file: string): OpenCodeShape {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try { return openCodeShape(db); } finally { db.close(); }
}
const warnedShapes = new Set<string>();
const warnShapeOnce = (file: string, reason: string, log?: (m: string) => void): void => {
  const key = `${file}|${reason}`;
  if (warnedShapes.has(key)) return;
  warnedShapes.add(key);
  log?.(`unsupported OpenCode store shape (${reason}); its chats are not listed`);
};

export async function listOpenCode(h: StoreHomes, cwd: string | null, log?: (m: string) => void): Promise<Array<Found & { file: string }>> {
  const file = opencodeDbPath(h);
  const st = await statOf(file);
  if (!st) return [];
  // IDX-1405: `cwd` null = every folder (Past chats); the row cap is the same.
  const forms = cwd === null ? null : await cwdForms(cwd);
  const rows = withOpenCodeDb(file, (db) => {
    const shape = openCodeShape(db);
    if (shape.kind === 'unsupported') { warnShapeOnce(file, shape.reason, log); return []; }
    const c = (name: string, as: string): string => (shape.sessionCols.has(name) ? `s.${name} AS ${as}` : `NULL AS ${as}`);
    const where = [shape.sessionCols.has('parent_id') ? 's.parent_id IS NULL' : '1=1', shape.sessionCols.has('time_archived') ? 's.time_archived IS NULL' : '1=1'];
    if (forms !== null) where.push(`s.directory IN (${forms.map(() => '?').join(',')})`);
    const order = shape.sessionCols.has('time_updated') ? 's.time_updated DESC' : 's.rowid DESC';
    const counts = shape.kind === 'v2'
      ? `(SELECT json_extract(m.data, '$.text') FROM session_message m WHERE m.session_id = s.id AND m.type = 'user' ORDER BY m.seq LIMIT 1) AS first,
         (SELECT COUNT(*) FROM session_message m WHERE m.session_id = s.id AND m.type IN ('user','assistant')) AS n`
      : `${shape.hasPart
        ? `(SELECT json_extract(p.data, '$.text') FROM message m JOIN part p ON p.message_id = m.id WHERE m.session_id = s.id AND json_extract(m.data, '$.role') = 'user'
             AND json_extract(p.data, '$.type') = 'text' AND COALESCE(json_extract(p.data, '$.synthetic'), 0) = 0 AND COALESCE(json_extract(p.data, '$.ignored'), 0) = 0
             ORDER BY m.time_created, m.id, p.id LIMIT 1) AS first`
        : 'NULL AS first'},
         (SELECT COUNT(*) FROM message m WHERE m.session_id = s.id AND json_extract(m.data, '$.role') IN ('user','assistant')) AS n`;
    return db.prepare(`SELECT s.id AS id, ${c('title', 'title')}, s.directory AS dir, ${c('time_created', 'created')}, ${c('time_updated', 'updated')}, ${counts}
      FROM ${shape.sessionTable} s WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ?`)
      .all(...(forms ?? []), OUTSIDE_CHATS.scanLimit) as Array<{ id: string; title: string | null; dir: string | null; created: number | null; updated: number | null; first: string | null; n: number }>;
  });
  const out: Array<Found & { file: string }> = [];
  for (const r of rows ?? []) {
    if (r.n === 0) continue; // a session OpenCode made at start and never used
    const updated = typeof r.updated === 'number' ? r.updated : st.mtimeMs;
    out.push({
      cli: 'opencode', nativeId: r.id, lastModified: updated, ...(typeof r.created === 'number' ? { createdAt: r.created } : {}), title: r.title?.trim() || undefined, firstPrompt: r.first?.trim() || undefined,
      storeCount: r.n, countUnit: 'messages', readable: true, fingerprint: `${updated}:${r.n}`, size: st.size, file: `${file}#${r.id}`, folder: r.dir ?? undefined,
    });
  }
  return newest(out);
}

const openCodeTool = (name: string): string => (name === 'shell' || name === 'bash' ? 'Bash' : name === 'write' ? 'Write' : name === 'edit' ? 'Edit' : name === 'read' ? 'Read' : name);

/** The chat's messages: the user's text, and the assistant's text parts and tool calls (reasoning is not shown). */
export async function parseOpenCode(fileAndId: string): Promise<Parsed> {
  const at = fileAndId.lastIndexOf('#');
  const file = fileAndId.slice(0, at), id = fileAndId.slice(at + 1);
  const messages: DriverMessage[] = [];
  const rows = withOpenCodeDb(file, (db) => {
    const shape = openCodeShape(db);
    if (shape.kind === 'unsupported') return { legacy: false, v2: [], msgs: [], parts: [] as Array<{ message_id: string; data: string }> };
    if (shape.kind === 'v2') {
      return { legacy: false, v2: db.prepare("SELECT id, type, data, time_created AS ts FROM session_message WHERE session_id = ? AND type IN ('user','assistant') ORDER BY seq").all(id) as Array<{ id: string; type: 'user' | 'assistant'; data: string; ts: number }>, msgs: [], parts: [] };
    }
    const msgs = db.prepare("SELECT id, data, time_created AS ts FROM message WHERE session_id = ? AND json_extract(data, '$.role') IN ('user','assistant') ORDER BY time_created, id").all(id) as Array<{ id: string; data: string; ts: number | null }>;
    const parts = shape.hasPart ? db.prepare('SELECT message_id, data FROM part WHERE session_id = ? ORDER BY id').all(id) as Array<{ message_id: string; data: string }> : [];
    return { legacy: true, v2: [], msgs, parts };
  });
  if (!rows) return { messages };
  const toolPart = (name: string, callId: unknown, input: unknown, fallback: string): Part => ({ type: 'tool_use', id: typeof callId === 'string' ? callId : fallback, name: openCodeTool(name), input: isObj(input) ? input : {} });
  for (const r of rows.v2) {
    let d: unknown;
    try { d = JSON.parse(r.data); } catch { continue; }
    if (!isObj(d)) continue;
    const parts: Part[] = [];
    if (r.type === 'user') {
      if (typeof d.text === 'string' && d.text.trim()) parts.push({ type: 'text', text: d.text.trim() });
    } else {
      for (const c of Array.isArray(d.content) ? d.content : []) {
        if (!isObj(c)) continue;
        if (c.type === 'text' && typeof c.text === 'string' && c.text.trim()) parts.push({ type: 'text', text: c.text });
        else if (c.type === 'tool' && typeof c.name === 'string') parts.push(toolPart(c.name, c.id, isObj(c.state) ? c.state.input : undefined, `opencode-tool:${r.id}`));
      }
    }
    if (parts.length > 0) messages.push({ id: `opencode-db:${r.id}`, sessionId: 'outside', role: r.type, ts: r.ts, parts });
  }
  if (rows.legacy) {
    const byMessage = new Map<string, unknown[]>();
    for (const p of rows.parts) {
      let d: unknown;
      try { d = JSON.parse(p.data); } catch { continue; }
      byMessage.set(p.message_id, [...(byMessage.get(p.message_id) ?? []), d]);
    }
    for (const m of rows.msgs) {
      let info: unknown;
      try { info = JSON.parse(m.data); } catch { continue; }
      const role = isObj(info) ? info.role : undefined;
      if (role !== 'user' && role !== 'assistant') continue;
      const parts: Part[] = [];
      for (const c of byMessage.get(m.id) ?? []) {
        if (!isObj(c) || c.ignored === true) continue;
        if (c.type === 'text' && typeof c.text === 'string' && c.text.trim() && !(role === 'user' && c.synthetic === true)) parts.push({ type: 'text', text: role === 'user' ? c.text.trim() : c.text });
        else if (c.type === 'tool' && role === 'assistant' && typeof c.tool === 'string') parts.push(toolPart(c.tool, c.callID, isObj(c.state) ? c.state.input : undefined, `opencode-tool:${m.id}`));
      }
      if (parts.length > 0) messages.push({ id: `opencode-db:${m.id}`, sessionId: 'outside', role, ts: m.ts ?? 0, parts });
    }
  }
  return { messages };
}

// ---------------------------------------------------------------- Antigravity (agy)

/**
 * `<home>/.gemini/antigravity-cli/conversation_summaries.db`: one row per conversation (title, preview, step_count, last_modified_time,
 * workspace_uris = JSON array of file:// URIs). The conversations themselves are binary (protobuf steps): not read.
 */
export function agySummariesFile(h: StoreHomes): string { return join(h.home, '.gemini', 'antigravity-cli', 'conversation_summaries.db'); }

export async function listAgy(h: StoreHomes, cwd: string): Promise<Found[]> {
  const file = agySummariesFile(h);
  const st = await statOf(file);
  if (!st) return [];
  const forms = new Set(await cwdForms(cwd));
  let db: Database.Database | undefined;
  const out: Found[] = [];
  try {
    db = new Database(file, { readonly: true, fileMustExist: true });
    const rows = db.prepare(`SELECT conversation_id AS id, title, preview, step_count AS steps, last_modified_time AS at, workspace_uris AS ws,
        COALESCE(parent_conversation_id, '') AS parent, COALESCE(nesting_depth, 0) AS depth FROM conversation_summaries`).all() as Array<Record<string, unknown>>;
    for (const r of rows) {
      if (typeof r.id !== 'string' || !r.id || (typeof r.parent === 'string' && r.parent) || (typeof r.depth === 'number' && r.depth > 0)) continue;
      let uris: unknown = [];
      try { uris = JSON.parse(typeof r.ws === 'string' ? r.ws : '[]'); } catch { /* none */ }
      const paths = (Array.isArray(uris) ? uris : []).flatMap((u) => { try { return typeof u === 'string' && u.startsWith('file:') ? [resolve(fileURLToPath(u))] : []; } catch { return []; } });
      if (!paths.some((p) => forms.has(p))) continue;
      const at = typeof r.at === 'string' ? Date.parse(r.at.replace(' ', 'T')) : NaN;
      const title = typeof r.title === 'string' && r.title.trim() ? r.title.trim() : undefined;
      const preview = typeof r.preview === 'string' && r.preview.trim() ? r.preview.trim() : undefined;
      const steps = typeof r.steps === 'number' ? r.steps : 0;
      if (steps === 0 && !title && !preview) continue; // opened and left empty
      out.push({
        cli: 'antigravity', nativeId: r.id, lastModified: Number.isFinite(at) ? at : st.mtimeMs, title: title ?? preview, ...(preview ? { note: preview } : {}),
        storeCount: steps, countUnit: 'steps', readable: false, fingerprint: `${Number.isFinite(at) ? at : 0}:${steps}`, size: 0,
      });
    }
  } finally { try { db?.close(); } catch { /* closed */ } }
  return newest(out);
}

/** The text of a message's text parts (one per line), or ''. */
export const textOf = (m: Pick<DriverMessage, 'parts'>): string => m.parts.flatMap((p) => (p.type === 'text' && typeof p.text === 'string' ? [p.text] : [])).join('\n').trim();
