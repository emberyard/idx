import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { cpus, loadavg } from 'node:os';
import { parseGeminiConversation } from '@idx/adapter-gemini';
import { MAC_ACTIVITY } from '@idx/protocol/config';
import type { RecallCliId } from '@idx/protocol/config-recall';
import { localDay, type ActivityQuery, type ActivityResult, type MacActivityStatus } from '@idx/protocol/observability';
import type { Db } from '../db/database.js';
import { queryMacActivity, type Describe, type ProjectMap } from './mac-activity.js';
import { readLinesFrom } from '../recall/lines.js';
import { codexLine, grokLine, grokSummary, listAgySummaries, listChatFiles, listWholeChats, stripNoise, textOfContent, type ChatFile, type RecallHomes } from '../recall/sources.js';

/**
 * Ticket 1526 / 1559: the whole-Mac activity index. One row per saved chat file the agents wrote (`mac_files`) and one row per file, day and
 * model (`mac_days`): ids, folders, counts, tokens and times ONLY, never message text or a title. It reads through the Past chats file listing
 * and line reader (read-only, nothing is written to any agent store), and keeps a figure NULL where the agent's own store does not record it.
 *
 * - Never at host start: the first Activity ask starts it (`ensureStarted`), then a slow timer; each tick reads at most `perTick` changed files
 *   (re-read by mtime and size), yields between files, waits out a busy Mac and can be stopped at any file.
 * - An agent that is off or not on this Mac is never listed (`skip`); Cursor is never read (`MAC_ACTIVITY.neverRead`).
 * - A chat the app itself ran (its provider session id is held by an app chat) is marked `held` and left to the usage ledger, so it counts once.
 * - Turns = the person's prompts. Replies and tokens come from an agent's own reply records only where it writes them (Claude, Gemini).
 *   A store with no per-message time (Grok, Kimi, OpenCode) puts all its prompts on the chat's last day.
 */

export interface MacIndexDeps {
  db: Db;
  log: (m: string, e?: unknown) => void;
  now: () => number;
  homes: () => RecallHomes;
  /** True while the agent is switched off or not on this Mac (`agentOff` / `available === false`). */
  skip: (cli: RecallCliId) => boolean;
  /** The Labs switch `chats.started-elsewhere` is on for the whole Mac. */
  allowed: () => boolean;
  /** The ledger's own answer (chats run in the app) and the app's projects by folder; the whole-Mac answer is built on both. */
  ledger: (q: ActivityQuery, lean?: boolean) => ActivityResult;
  projects: ProjectMap;
  /** The Past chats id and title of a saved chat, for rows that open it (absent in tests). */
  describe?: Describe | undefined;
  /** Test hooks. */
  busy?: (() => boolean) | undefined;
  tickGapMs?: number | undefined;
  perTick?: number | undefined;
}

interface DayRow { day: string; model: string; turns: number | null; replies: number | null; inTotal: number | null; cacheRead: number | null; cacheWrite: number | null; out: number | null; reasoning: number | null }
interface Facts { key: string; nativeId: string; folder: string | null; first: number | null; last: number; days: DayRow[] }

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const tsOf = (v: unknown): number => { if (typeof v === 'number') return v; const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : 0; };
const add = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : a + b);

/** Accumulates per-(day, model) rows. A figure stays NULL until something reports it. */
class Days {
  private readonly m = new Map<string, DayRow>();
  row(ts: number, model: string): DayRow {
    const day = localDay(ts);
    const k = `${day}|${model}`;
    let r = this.m.get(k);
    if (!r) { r = { day, model, turns: null, replies: null, inTotal: null, cacheRead: null, cacheWrite: null, out: null, reasoning: null }; this.m.set(k, r); }
    return r;
  }
  prompt(ts: number): void { const r = this.row(ts, ''); r.turns = (r.turns ?? 0) + 1; }
  list(): DayRow[] { return [...this.m.values()]; }
}

export const fingerprintNumber = (s: string): number => createHash('sha1').update(s).digest().readUIntBE(0, 6);

/** A Claude user line that is a real prompt (the same rule as the Past chats reader: not meta, not a compact summary, not a side chain, has text). */
function claudePrompt(d: Record<string, unknown>): boolean {
  if (d.type !== 'user' || d.isMeta === true || d.isCompactSummary === true || d.isVisibleInTranscriptOnly === true || d.isSidechain === true) return false;
  const m = isObj(d.message) ? d.message : {};
  return stripNoise(textOfContent(m.content)) !== '';
}

async function readClaude(f: ChatFile, shouldStop: () => boolean): Promise<Facts> {
  const days = new Days();
  const replies = new Map<string, { ts: number; model: string; inT: number | null; cr: number | null; cw: number | null; out: number | null }>();
  let folder: string | null = null;
  let first = 0, last = 0;
  await readLinesFrom(f.path, 0, (line) => {
    if (shouldStop()) throw new Error('stopped');
    let d: unknown;
    try { d = JSON.parse(line); } catch { return; }
    if (!isObj(d)) return;
    if (!folder && typeof d.cwd === 'string' && d.cwd) folder = d.cwd;
    const ts = tsOf(d.timestamp);
    if (ts > 0) { if (first === 0 || ts < first) first = ts; if (ts > last) last = ts; }
    if (claudePrompt(d) && ts > 0 && !f.agent) { days.prompt(ts); return; }
    if (d.type === 'assistant' && isObj(d.message) && isObj(d.message.usage) && ts > 0) {
      const m = d.message;
      const u = m.usage as Record<string, unknown>;
      const model = typeof m.model === 'string' ? m.model : '';
      if (model === '<synthetic>') return;
      const id = typeof m.id === 'string' && m.id ? m.id : typeof d.uuid === 'string' ? d.uuid : `${replies.size}`;
      const inp = num(u.input_tokens), cr = num(u.cache_read_input_tokens), cw = num(u.cache_creation_input_tokens);
      const inT = inp === null && cr === null && cw === null ? null : (inp ?? 0) + (cr ?? 0) + (cw ?? 0);
      // The same reply is written on several lines while it streams: the last figures win, counted once.
      replies.set(id, { ts, model, inT, cr, cw, out: num(u.output_tokens) });
    }
  });
  for (const r of replies.values()) {
    const row = days.row(r.ts, r.model);
    row.replies = (row.replies ?? 0) + 1;
    row.inTotal = add(row.inTotal, r.inT); row.cacheRead = add(row.cacheRead, r.cr); row.cacheWrite = add(row.cacheWrite, r.cw); row.out = add(row.out, r.out);
  }
  const root = f.nativeId.split('/')[0]!;
  return { key: `claude:${root}`, nativeId: root, folder, first: first || null, last: last || f.mtimeMs, days: days.list() };
}

async function readCodex(f: ChatFile, shouldStop: () => boolean): Promise<Facts> {
  const days = new Days();
  let folder: string | null = null, nativeId = f.nativeId, first = 0, last = 0;
  await readLinesFrom(f.path, 0, (line) => {
    if (shouldStop()) throw new Error('stopped');
    const o = codexLine(line);
    if (!o) return;
    if (o.meta?.folder && !folder) folder = o.meta.folder;
    if (o.meta?.nativeId) nativeId = o.meta.nativeId;
    if (o.meta?.startedAt && (first === 0 || o.meta.startedAt < first)) first = o.meta.startedAt;
    for (const s of o.said ?? []) {
      if (s.ts <= 0) continue;
      if (first === 0 || s.ts < first) first = s.ts;
      if (s.ts > last) last = s.ts;
      if (s.role === 'user') days.prompt(s.ts);
      else { const r = days.row(s.ts, ''); r.replies = (r.replies ?? 0) + 1; }
    }
  });
  return { key: `codex:${nativeId}`, nativeId, folder, first: first || null, last: last || f.mtimeMs, days: days.list() };
}

async function readGemini(f: ChatFile): Promise<Facts> {
  const conv = parseGeminiConversation(await readFile(f.path, 'utf8'));
  const days = new Days();
  const seen = new Set<string>();
  let first = 0, last = 0;
  for (const rec of conv.records as unknown as Array<Record<string, unknown>>) {
    const ts = tsOf(rec.timestamp);
    if (ts <= 0) continue;
    if (first === 0 || ts < first) first = ts;
    if (ts > last) last = ts;
    if (rec.type === 'user') days.prompt(ts);
    else if (rec.type === 'gemini') {
      if (typeof rec.id === 'string') { if (seen.has(rec.id)) continue; seen.add(rec.id); }
      const r = days.row(ts, typeof rec.model === 'string' ? rec.model : '');
      r.replies = (r.replies ?? 0) + 1;
      const t = isObj(rec.tokens) ? rec.tokens : undefined;
      if (t) { r.inTotal = add(r.inTotal, num(t.input)); r.cacheRead = add(r.cacheRead, num(t.cached)); r.out = add(r.out, num(t.output)); r.reasoning = add(r.reasoning, num(t.thoughts)); }
    }
  }
  const nativeId = conv.sessionId ?? f.nativeId;
  return { key: `gemini:${nativeId}`, nativeId, folder: f.folder || null, first: first || null, last: last || f.mtimeMs, days: days.list() };
}

async function readGrok(f: ChatFile, shouldStop: () => boolean): Promise<Facts> {
  let prompts = 0, replies = 0;
  await readLinesFrom(f.path, 0, (line) => {
    if (shouldStop()) throw new Error('stopped');
    for (const s of grokLine(line)?.said ?? []) { if (s.role === 'user') prompts++; else replies++; }
  });
  const side = f.sideFile ? await grokSummary(f.sideFile) : {};
  const last = Math.round(f.mtimeMs);
  const row: DayRow = { day: localDay(last), model: '', turns: prompts, replies, inTotal: null, cacheRead: null, cacheWrite: null, out: null, reasoning: null };
  return { key: `grok:${f.nativeId}`, nativeId: f.nativeId, folder: side.folder ?? (f.folder || null), first: side.startedAt ?? null, last, days: [row] };
}

interface Item { cli: RecallCliId; mtime: number; size: number; file?: ChatFile | undefined; whole?: Awaited<ReturnType<typeof listWholeChats>>['chats'][number] | undefined; agy?: ReturnType<typeof listAgySummaries>[number] | undefined }

export class MacActivityIndex {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private started = false;
  private running: Promise<void> | null = null;
  private pending: string[] = [];
  private total: number | null = null;
  private lastPassAt: number | null = null;
  private unreadable: string[] = [];

  constructor(private readonly d: MacIndexDeps) {}

  private get skipSet(): Set<string> {
    const s = new Set<string>(MAC_ACTIVITY.neverRead);
    for (const c of ['claude', 'codex', 'gemini', 'grok', 'kimi', 'opencode', 'antigravity'] as const) if (this.d.skip(c)) s.add(c);
    return s;
  }

  /** The first Activity ask starts the index; asking again changes nothing. */
  ensureStarted(): void {
    if (this.started || this.stopped || !this.d.allowed()) return;
    this.started = true;
    this.schedule(0);
  }

  stop(): void { this.stopped = true; if (this.timer) clearTimeout(this.timer); this.timer = null; }

  status(): MacActivityStatus {
    if (!this.d.allowed()) return { state: 'labs-off', done: null, total: null, lastPassAt: this.lastPassAt, unreadable: this.unreadable };
    const total = this.total;
    const done = total === null ? null : Math.max(0, total - this.pending.length);
    const state = !this.started ? 'idle' : total === null || this.pending.length > 0 || this.running ? 'reading' : 'ready';
    return { state, done, total, lastPassAt: this.lastPassAt, unreadable: this.unreadable, ...this.#facts() };
  }

  /** IDX-1629: what the index holds, in two small indexed reads (a few hundred agent-days at most): the first day, and the saved chats per agent. */
  #facts(): Pick<MacActivityStatus, 'firstDay' | 'agents'> {
    try {
      const first = this.d.db.prepare('SELECT MIN(day) AS d FROM mac_days').get() as { d: string | null };
      const per = this.d.db.prepare(`SELECT f.cli AS cli, COUNT(DISTINCT f.key) AS chats, COUNT(DISTINCT CASE WHEN f.held = 1 THEN f.key END) AS held,
          COUNT(DISTINCT CASE WHEN EXISTS (SELECT 1 FROM mac_days d WHERE d.path = f.path AND (d.out IS NOT NULL OR d.in_total IS NOT NULL)) THEN f.key END) AS tok
        FROM mac_files f GROUP BY f.cli ORDER BY chats DESC`).all() as Array<{ cli: string; chats: number; held: number | null; tok: number | null }>;
      return { firstDay: first.d, agents: per.map((r) => ({ cli: r.cli, chats: r.chats, inApp: r.held ?? 0, withTokens: r.tok ?? 0 })) };
    } catch { return {}; }
  }

  /** Tests and the first ask: run ticks until nothing is left to read (one at a time). */
  async drain(max = 1000): Promise<void> {
    for (let i = 0; i < max && !this.stopped; i++) {
      await this.tick();
      if (this.pending.length === 0) return;
    }
  }

  private schedule(ms: number): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    const t = setTimeout(() => {
      if (this.timer === t) this.timer = null;
      void this.tick().then(() => this.schedule(this.pending.length > 0 ? (this.d.tickGapMs ?? MAC_ACTIVITY.tickGapMs) : MAC_ACTIVITY.slowEveryMs));
    }, ms);
    t.unref?.();
    this.timer = t;
  }

  private busy(): boolean { return (this.d.busy ?? (() => loadavg()[0]! > cpus().length))(); }

  /** One tick: list when nothing is pending (or the list is old), then read the next few changed files. */
  tick(): Promise<void> {
    if (this.running) return this.running;
    if (!this.d.allowed() || this.stopped) return Promise.resolve();
    this.running = this.run().catch((err: unknown) => { this.d.log('mac activity: a tick failed', err); }).finally(() => { this.running = null; });
    return this.running;
  }

  private async run(): Promise<void> {
    for (let i = 0; i < MAC_ACTIVITY.busyBackoffMax && this.busy(); i++) await new Promise((r) => setTimeout(r, MAC_ACTIVITY.busyBackoffMs));
    if (this.pending.length === 0) await this.relist();
    const known = new Map((this.d.db.prepare('SELECT path, mtime, size FROM mac_files').all() as Array<{ path: string; mtime: number; size: number }>).map((r) => [r.path, r]));
    let files = 0, bytes = 0;
    const cap = this.d.perTick ?? MAC_ACTIVITY.perTick;
    const stop = (): boolean => this.stopped || !this.d.allowed();
    while (this.pending.length > 0 && files < cap && bytes < MAC_ACTIVITY.bytesPerTick && !stop()) {
      const path = this.pending.shift()!;
      const item = this.byPath(path);
      if (!item) continue;
      const had = known.get(path);
      if (had && had.mtime === item.mtime && had.size === item.size) continue;
      try { bytes += await this.readOne(path, item, stop); files++; }
      catch (err) { if (!stop()) this.d.log(`mac activity: ${item.cli} chat not read`, err); this.storeUnread(path, item); }
      await new Promise((r) => setImmediate(r));
    }
    this.lastPassAt = this.d.now();
  }

  private index = new Map<string, Item>();
  private byPath(p: string): Item | undefined { return this.index.get(p); }

  /** List every store (read-only), queue what changed, drop what is gone from a store that listed fine. */
  private async relist(): Promise<void> {
    const skip = this.skipSet;
    const h = this.d.homes();
    const { files, unreadable } = await listChatFiles(h, skip);
    const whole = await listWholeChats(h, skip);
    const agy = skip.has('antigravity') ? [] : listAgySummaries(h);
    const bad = new Set<string>([...unreadable.map((u) => u.cli), ...whole.unreadable.map((u) => u.cli)]);
    this.unreadable = [...bad];
    this.index.clear();
    const order: Array<{ path: string; at: number }> = [];
    for (const f of files) { this.index.set(f.path, { cli: f.cli, mtime: f.mtimeMs, size: f.size, file: f }); order.push({ path: f.path, at: f.mtimeMs }); }
    for (const w of whole.chats) { const p = `whole:${w.key}`; this.index.set(p, { cli: w.cli, mtime: w.updatedAt, size: fingerprintNumber(w.fingerprint), whole: w }); order.push({ path: p, at: w.updatedAt }); }
    for (const a of agy) { const p = `agy:${a.nativeId}`; this.index.set(p, { cli: a.cli, mtime: a.updatedAt, size: fingerprintNumber(a.fingerprint), agy: a }); order.push({ path: p, at: a.updatedAt }); }
    order.sort((a, b) => b.at - a.at);
    const known = new Map((this.d.db.prepare('SELECT path, cli, mtime, size FROM mac_files').all() as Array<{ path: string; cli: string; mtime: number; size: number }>).map((r) => [r.path, r]));
    this.pending = order.map((o) => o.path).filter((p) => { const k = known.get(p), i = this.index.get(p)!; return !k || k.mtime !== i.mtime || k.size !== i.size; });
    this.total = [...this.index.values()].filter((i) => !i.file?.agent).length;
    // A file gone from disk (its store listed fine, its agent is still on) is forgotten; an agent that is off or unreadable keeps its rows.
    const del = this.d.db.transaction((paths: string[]) => { for (const p of paths) { this.d.db.prepare('DELETE FROM mac_days WHERE path = ?').run(p); this.d.db.prepare('DELETE FROM mac_files WHERE path = ?').run(p); } });
    del([...known.values()].filter((k) => !this.index.has(k.path) && !bad.has(k.cli) && !skip.has(k.cli)).map((k) => k.path));
  }

  private store(path: string, cli: RecallCliId, mtime: number, size: number, agent: boolean, f: Facts): void {
    const db = this.d.db;
    db.transaction(() => {
      db.prepare('DELETE FROM mac_days WHERE path = ?').run(path);
      db.prepare(`INSERT INTO mac_files (path, key, cli, native_id, folder, first_ts, last_ts, agent, held, mtime, size) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
        ON CONFLICT(path) DO UPDATE SET key = excluded.key, cli = excluded.cli, native_id = excluded.native_id, folder = excluded.folder, first_ts = excluded.first_ts, last_ts = excluded.last_ts, agent = excluded.agent, mtime = excluded.mtime, size = excluded.size`)
        .run(path, f.key, cli, f.nativeId, f.folder, f.first, f.last, agent ? 1 : 0, mtime, size);
      const ins = db.prepare('INSERT INTO mac_days (path, day, model, turns, replies, in_total, cache_read, cache_write, out, reasoning) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      const rows = f.days.length > 0 ? f.days : [{ day: localDay(f.last), model: '', turns: null, replies: null, inTotal: null, cacheRead: null, cacheWrite: null, out: null, reasoning: null } as DayRow];
      for (const r of rows) ins.run(path, r.day, r.model, r.turns, r.replies, r.inTotal, r.cacheRead, r.cacheWrite, r.out, r.reasoning);
    })();
  }

  /** A file that could not be read keeps a bare row (so the chat is counted once, with nothing reported) and is tried again when it changes. */
  private storeUnread(path: string, item: Item): void {
    const id = item.file?.nativeId.split('/')[0] ?? path;
    this.store(path, item.cli, item.mtime, item.size, item.file?.agent ?? false, { key: `${item.cli}:${id}`, nativeId: id, folder: item.file?.folder || null, first: null, last: Math.round(item.mtime), days: [] });
  }

  private async readOne(path: string, item: Item, stop: () => boolean): Promise<number> {
    const { cli } = item;
    if (item.agy) {
      const a = item.agy;
      this.store(path, cli, item.mtime, item.size, false, { key: a.key, nativeId: a.nativeId, folder: a.folder || null, first: null, last: a.updatedAt, days: [] });
      return 0;
    }
    if (item.whole) {
      const w = item.whole;
      const said = await w.read();
      const last = w.updatedAt;
      const row: DayRow = { day: localDay(last), model: '', turns: said.filter((s) => s.role === 'user').length, replies: said.filter((s) => s.role === 'assistant').length, inTotal: null, cacheRead: null, cacheWrite: null, out: null, reasoning: null };
      this.store(path, cli, item.mtime, item.size, false, { key: w.key, nativeId: w.nativeId, folder: w.folder || null, first: w.startedAt || null, last, days: [row] });
      return 0;
    }
    const f = item.file!;
    let facts: Facts;
    if (f.format === 'claude') facts = await readClaude(f, stop);
    else if (f.format === 'codex') facts = await readCodex(f, stop);
    else if (f.format === 'grok') facts = await readGrok(f, stop);
    else if (f.format === 'gemini') {
      if (f.size > MAC_ACTIVITY.maxWholeFileBytes) throw new Error('chat file too large to count');
      facts = await readGemini(f);
    } else throw new Error('not read');
    this.store(path, cli, f.mtimeMs, f.size, f.agent, facts);
    return f.size;
  }

  /** The whole-Mac answer: the ledger plus the saved chats read so far, counted once. */
  query(q: ActivityQuery, lean = false): ActivityResult {
    this.markHeld();
    return queryMacActivity(this.d.db, (x) => this.d.ledger(x, lean), this.d.projects, q, this.d.now(), this.d.describe, lean);
  }

  /** Marks which saved chats an app chat already holds (counted by the usage ledger instead). Cheap: one indexed lookup per saved chat. */
  markHeld(): void {
    // IDX-1601: the held ids are read once (a few hundred chats) and only rows whose answer changed are written. It used to rewrite every saved
    // chat (thousands of rows, each checked against every app chat) on every Activity question.
    const db = this.d.db;
    const ids = new Set((db.prepare('SELECT provider_session_id AS p FROM sessions WHERE provider_session_id IS NOT NULL').all() as Array<{ p: string }>).map((r) => r.p));
    const rows = db.prepare('SELECT path, native_id AS n, held AS h FROM mac_files').all() as Array<{ path: string; n: string; h: number }>;
    const flips: Array<{ path: string; held: number }> = [];
    for (const r of rows) {
      const held = ids.has(r.n) || ids.has(`gemini:${r.n}`) || ids.has(`agy:${r.n}`) ? 1 : 0;
      if (held !== r.h) flips.push({ path: r.path, held });
    }
    if (flips.length === 0) return;
    const up = db.prepare('UPDATE mac_files SET held = ? WHERE path = ?');
    db.transaction(() => { for (const f of flips) up.run(f.held, f.path); })();
  }
}
