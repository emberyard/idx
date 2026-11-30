import { homedir } from 'node:os';
import { join } from 'node:path';
import { agyConversationMark, encodeProviderId, readGeminiSnapshot } from '@idx/adapter-gemini';
import { readGrokSnapshot } from '@idx/adapter-grok';
import { ACCOUNTS, DEFAULT_SESSION_TITLE, GEMINI_CLI, GROK_CLI, OUTSIDE_CHATS, parseSearchQuery, TERMINAL_START } from '@idx/protocol/config';
import type { DriverMessage } from '@idx/protocol/driver';
import type { OutsideChat, OutsideCli, OutsideList, OutsidePreview, OutsideRef, PermissionMode, Project, Session, SessionSearchHit } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';
import { notFound, conflict } from '../errors.js';
import type { LabsService } from '../labs/labs-service.js';
import type { ChatSearchIndex } from '../search/chat-search-index.js';
import type { SessionService } from '../sessions/session-service.js';
import { listAgy, listCodex, listCursor, listGemini, listGrok, listKimi, listOpenCode, newPassListings, parseCodex, parseCursor, parseGemini, parseGrok, parseKimi, parseOpenCode, textOf, type Found, type Parsed, type PassListings, type StoreHomes } from './stores.js';

/**
 * IDX-716 Chats started elsewhere: the host's read-only view of each CLI's own chat store for an IDX project's folder.
 *
 * - Lazy: a list is read when a window asks (the sidebar row of the project in front, the dialog, ⌘K) and kept for
 *   OUTSIDE_CHATS.cacheMs; a parse of one conversation is cached by its file's mtime + size. Nothing is read at startup.
 * - Background: a slow pass (first after `background.firstMs`, then every `everyMs`, one project at a time) keeps the ⌘K index of
 *   the projects the Labs switch allows current. It follows the fault-isolation rule: try/catch per project, logged and dropped.
 * - Never writes to any CLI store. Hidden ids live in the host settings table. Adopting goes through SessionService.
 * - Labs (`chats.started-elsewhere`, ships Limited): off for a project = only Claude Code chats are listed (what IDX-63 offered
 *   before), nothing is indexed, and the index rows of that project are dropped.
 */

type Entry = Found & { file?: string | undefined; summary?: Summary | undefined };
interface Summary { count: number | null; firstPrompt: string | undefined }
interface ListState { at: number; path: string; allowed: boolean; entries: Entry[]; unreadable: OutsideList['unreadable'] }

export interface OutsideDeps {
  db: Db;
  log: (m: string, e?: unknown) => void;
  now: () => number;
  projects: { get(id: string): Project; list(): Project[] };
  sessions: Pick<SessionService, 'terminalChats' | 'heldBy' | 'readClaudeConversation' | 'importTerminal' | 'adoptOutside'>;
  search: ChatSearchIndex;
  labs?: LabsService | undefined;
  /** Store roots (tests pass a scratch home). Default: the host's HOME and the CLIs' own env overrides. */
  homes?: (() => StoreHomes) | undefined;
  /** IDX-1555: true while the Past chats (recall) index is on; it already holds the text of every outside chat, so none is copied into idx.db. */
  recallOn?: (() => boolean) | undefined;
  /** IDX-1555: told how many real store reads each background pass made (tests). */
  onPassListings?: ((calls: { codex: number; kimi: number }) => void) | undefined;
}

const CLI_NAMES: Record<OutsideCli, string> = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini', grok: 'Grok', cursor: 'Cursor', kimi: 'Kimi', opencode: 'OpenCode', antigravity: 'Antigravity' };
const ALL: readonly OutsideCli[] = ['claude', 'codex', 'gemini', 'grok', 'cursor', 'kimi', 'opencode', 'antigravity'];

/** The provider ids an IDX chat may hold this conversation under (the drivers' own forms). */
export function providerIds(cli: OutsideCli, id: string): string[] {
  if (cli === 'gemini') return [encodeProviderId('gemini', id), id];
  if (cli === 'antigravity') return [encodeProviderId('agy', id)];
  return [id];
}

export const outsideKey = (projectId: string, cli: OutsideCli, id: string): string => `${OUTSIDE_CHATS.indexPrefix}${projectId}|${cli}|${id}`;
export function parseOutsideKey(key: string): { projectId: string; cli: OutsideCli; nativeId: string } | undefined {
  if (!key.startsWith(OUTSIDE_CHATS.indexPrefix)) return undefined;
  const [projectId, cli, ...rest] = key.slice(OUTSIDE_CHATS.indexPrefix.length).split('|');
  const nativeId = rest.join('|');
  return projectId && nativeId && (ALL as readonly string[]).includes(cli ?? '') ? { projectId, cli: cli as OutsideCli, nativeId } : undefined;
}

export function defaultHomes(): StoreHomes {
  const home = homedir();
  return {
    home,
    grokHome: process.env[GROK_CLI.homeEnv] || join(home, GROK_CLI.homeDir),
    cursorHome: process.env[TERMINAL_START.cursorHomeEnv] || join(home, TERMINAL_START.cursorHomeDir),
    kimiHome: process.env.KIMI_CODE_HOME || join(home, '.kimi-code'),
    codexHome: process.env.CODEX_HOME || join(home, '.codex'),
    opencodeHome: process.env.XDG_DATA_HOME || join(home, '.local', 'share'),
    geminiHome: process.env[GEMINI_CLI.homeEnv] || home,
  };
}

/** User and agent messages with text, in order. */
const said = (messages: readonly DriverMessage[]): Array<{ role: 'user' | 'assistant'; text: string }> =>
  messages.flatMap((m) => {
    if (m.role !== 'user' && m.role !== 'assistant') return [];
    if (m.parentToolUseId) return [];
    const text = textOf(m);
    return text ? [{ role: m.role, text }] : [];
  });

const oneLine = (s: string, max: number = OUTSIDE_CHATS.firstPromptChars): string => s.replace(/\s+/g, ' ').trim().slice(0, max);

export class OutsideChatsService {
  private readonly lists = new Map<string, ListState>();
  private readonly parsing = new Map<string, Promise<ListState>>();
  private readonly summaries = new Map<string, { fingerprint: string; summary: Summary }>();
  /** Index state per key: the fingerprint and the index epoch it was written in (a Rebuild empties the index). */
  private readonly indexed = new Map<string, { fingerprint: string; epoch: number }>();
  private readonly titles = new Map<string, string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private offLabs: (() => void) | undefined;
  /** IDX-1555: the store listings shared by the projects of the running background pass (empty outside a pass). */
  private passListings: PassListings | undefined;
  /** IDX-1555: set once the old `outside|` rows were removed because recall is on; cleared when text is written again (recall turned off). */
  private purged = false;

  constructor(private readonly deps: OutsideDeps) {
    this.offLabs = deps.labs?.subscribe(() => { this.onLabsChanged(); });
  }

  private homes(): StoreHomes { return (this.deps.homes ?? defaultHomes)(); }

  allowed(projectId: string): boolean {
    try { return this.deps.labs?.allows(OUTSIDE_CHATS.labId, { projectId }) ?? false; } catch { return false; }
  }

  // ------------------------------------------------------------------ hidden ids (settings table, no migration)

  private hidden(projectId: string): Set<string> {
    const r = this.deps.db.prepare('SELECT value FROM settings WHERE key = ?').get(`${OUTSIDE_CHATS.hiddenKeyPrefix}${projectId}`) as { value: string } | undefined;
    if (!r) return new Set();
    try { const v: unknown = JSON.parse(r.value); return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []); } catch { return new Set(); }
  }

  private setHidden(projectId: string, ids: Set<string>): void {
    this.deps.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(`${OUTSIDE_CHATS.hiddenKeyPrefix}${projectId}`, JSON.stringify([...ids].sort()));
  }

  // ------------------------------------------------------------------ list

  async list(projectId: string, opts: { refresh?: boolean | undefined; includeHidden?: boolean | undefined } = {}): Promise<OutsideList> {
    const project = this.deps.projects.get(projectId);
    const state = await this.state(project, opts.refresh === true);
    const hidden = this.hidden(projectId);
    const visible = state.entries.filter((e) => this.deps.sessions.heldBy(providerIds(e.cli, e.nativeId)) === undefined);
    const shown = visible.filter((e) => opts.includeHidden === true || !hidden.has(`${e.cli}:${e.nativeId}`)).slice(0, OUTSIDE_CHATS.listLimit);
    await this.summarize(project, shown, state.allowed);
    return {
      projectId, allowed: state.allowed, scannedAt: state.at, unreadable: state.unreadable,
      hiddenCount: visible.filter((e) => hidden.has(`${e.cli}:${e.nativeId}`)).length,
      chats: shown.map((e) => this.toChat(projectId, e, hidden)),
    };
  }

  private toChat(projectId: string, e: Entry, hidden: Set<string>): OutsideChat {
    const first = e.summary?.firstPrompt ?? e.firstPrompt;
    const title = (e.title && e.title !== DEFAULT_SESSION_TITLE ? e.title : undefined) ?? (first ? oneLine(first, OUTSIDE_CHATS.titleChars) : OUTSIDE_CHATS.copy.untitled);
    this.titles.set(outsideKey(projectId, e.cli, e.nativeId), title);
    const count = e.summary?.count ?? e.storeCount ?? null;
    return {
      cli: e.cli, nativeId: e.nativeId, projectId, title, ...(first ? { firstPrompt: oneLine(first) } : {}),
      lastModified: Math.max(0, Math.round(e.lastModified)), count, countUnit: e.countUnit, readable: e.readable,
      hidden: hidden.has(`${e.cli}:${e.nativeId}`),
    };
  }

  /** The cached scan of a folder, or a new one (one at a time per project). */
  private async state(project: Project, refresh: boolean): Promise<ListState> {
    const allowed = this.allowed(project.id);
    const cur = this.lists.get(project.id);
    if (!refresh && cur && cur.path === project.path && cur.allowed === allowed && this.deps.now() - cur.at < OUTSIDE_CHATS.cacheMs) return cur;
    const running = this.parsing.get(project.id);
    if (running) return running;
    const p = this.scan(project, allowed).finally(() => { this.parsing.delete(project.id); });
    this.parsing.set(project.id, p);
    return p;
  }

  private async scan(project: Project, allowed: boolean): Promise<ListState> {
    const h = this.homes();
    const clis: readonly OutsideCli[] = allowed ? ALL : ['claude'];
    const unreadable: OutsideList['unreadable'] = [];
    const results = await Promise.all(clis.map(async (cli): Promise<Entry[]> => {
      try {
        switch (cli) {
          case 'claude': {
            const rows = await this.deps.sessions.terminalChats({ projectId: project.id, limit: OUTSIDE_CHATS.scanLimit });
            return rows.filter((r) => !r.sessionId).map((r): Entry => ({
              cli, nativeId: r.providerSessionId, lastModified: r.lastModified, title: r.title, firstPrompt: r.firstPrompt,
              countUnit: 'messages', readable: true, fingerprint: String(r.lastModified), size: 0,
            }));
          }
          case 'codex': return await listCodex(h, project.path, this.passListings);
          case 'gemini': return await listGemini(h, project.path);
          case 'grok': return await listGrok(h, project.path);
          case 'cursor': return await listCursor(h, project.path);
          case 'kimi': return await listKimi(h, project.path, this.passListings);
          case 'opencode': return await listOpenCode(h, project.path, this.deps.log);
          case 'antigravity': return await listAgy(h, project.path);
        }
      } catch (err) {
        this.deps.log(`reading ${cli} chats for a project failed`, err);
        unreadable.push({ cli, reason: OUTSIDE_CHATS.copy.cannotRead(CLI_NAMES[cli], err instanceof Error && /SQLITE|database/i.test(err.message) ? 'its database could not be opened' : 'its files could not be read') });
        return [];
      }
    }));
    const entries = results.flat().sort((a, b) => b.lastModified - a.lastModified);
    const st: ListState = { at: this.deps.now(), path: project.path, allowed, entries, unreadable };
    this.lists.set(project.id, st);
    return st;
  }

  // ------------------------------------------------------------------ parse, count, index

  private async parse(project: Project, e: Entry): Promise<Parsed | undefined> {
    if (!e.readable || e.size > OUTSIDE_CHATS.maxParseBytes) return undefined;
    switch (e.cli) {
      case 'claude': return { messages: await this.deps.sessions.readClaudeConversation(project.id, e.nativeId) };
      case 'codex': return e.file ? parseCodex(e.file) : undefined;
      case 'gemini': return e.file ? parseGemini(e.file) : undefined;
      case 'grok': return e.file ? parseGrok(e.file) : undefined;
      case 'cursor': return e.file ? parseCursor(e.file) : undefined;
      case 'kimi': return e.file ? parseKimi(e.file) : undefined;
      case 'opencode': return e.file ? parseOpenCode(e.file) : undefined;
      default: return undefined;
    }
  }

  /** Counts (and the ⌘K index when allowed) for the rows about to be shown; cached by fingerprint, 4 at a time. */
  private async summarize(project: Project, rows: Entry[], allowed: boolean): Promise<void> {
    const queue = [...rows];
    const work = async (): Promise<void> => {
      for (let e = queue.shift(); e; e = queue.shift()) {
        try { await this.summarizeOne(project, e, allowed); } catch (err) { this.deps.log(`reading one ${e.cli} chat failed`, err); }
      }
    };
    await Promise.all([work(), work(), work(), work()]);
  }

  private async summarizeOne(project: Project, e: Entry, allowed: boolean): Promise<void> {
    const key = outsideKey(project.id, e.cli, e.nativeId);
    const cached = this.summaries.get(key);
    const idx = this.indexed.get(key);
    const wantIndex = allowed && this.deps.search.enabled() && !this.recallOn() && (idx?.fingerprint !== e.fingerprint || idx.epoch !== this.deps.search.epoch);
    if (cached && cached.fingerprint === e.fingerprint && !wantIndex) { e.summary = cached.summary; return; }
    if (!e.readable || e.size > OUTSIDE_CHATS.maxParseBytes) {
      // Antigravity: its own title and preview are what there is to search.
      const summary: Summary = { count: e.storeCount ?? null, firstPrompt: e.firstPrompt };
      e.summary = summary;
      this.summaries.set(key, { fingerprint: e.fingerprint, summary });
      if (wantIndex) this.index(key, e, [e.title, e.note].filter((t): t is string => !!t).map((text) => ({ role: 'user' as const, text })));
      return;
    }
    const parsed = await this.parse(project, e);
    const lines = parsed ? said(parsed.messages) : [];
    const summary: Summary = { count: parsed ? lines.length : null, firstPrompt: lines.find((l) => l.role === 'user')?.text ?? e.firstPrompt };
    e.summary = summary;
    this.summaries.set(key, { fingerprint: e.fingerprint, summary });
    if (wantIndex) this.index(key, e, lines);
  }

  private index(key: string, e: Entry, lines: ReadonlyArray<{ role: 'user' | 'assistant'; text: string }>): void {
    // The newest text wins when a chat is longer than the budget.
    let budget = OUTSIDE_CHATS.indexChars;
    const docs: Array<{ text: string; role: 'user' | 'assistant'; ts: number }> = [];
    for (let i = lines.length - 1; i >= 0 && budget > 0; i--) {
      const text = lines[i]!.text.slice(0, budget);
      budget -= text.length;
      docs.unshift({ text, role: lines[i]!.role, ts: Math.max(0, Math.round(e.lastModified)) });
    }
    this.deps.search.putOutside(key, docs);
    this.purged = false;
    this.indexed.set(key, { fingerprint: e.fingerprint, epoch: this.deps.search.epoch });
  }

  private recallOn(): boolean {
    try { return this.deps.recallOn?.() ?? false; } catch { return false; }
  }

  /**
   * IDX-1555: with Past chats on, the `outside|` rows idx.db already holds are removed once (chunks, a pause between them, never on the send path).
   * Returns after the work; a failure is logged and dropped.
   */
  async purgeOutsideRows(): Promise<void> {
    if (this.purged || !this.recallOn()) return;
    try {
      let removed = 0;
      for (;;) {
        const n = this.deps.search.dropOutsideChunk(OUTSIDE_CHATS.indexPrefix, OUTSIDE_CHATS.purgeChunkRows);
        removed += n;
        if (n < OUTSIDE_CHATS.purgeChunkRows || this.stopped || !this.recallOn()) break;
        await new Promise((r) => { setTimeout(r, OUTSIDE_CHATS.purgeYieldMs).unref?.(); });
      }
      this.indexed.clear();
      this.purged = true;
      if (removed > 0) this.deps.log(`outside chats: removed ${removed} copied search rows from the main index (Past chats holds that text)`);
    } catch (err) { this.deps.log('outside chats: removing copied search rows failed', err); }
  }

  private unindex(projectId: string, cli: OutsideCli, id: string): void {
    const key = outsideKey(projectId, cli, id);
    this.deps.search.dropOutside(key);
    this.indexed.delete(key);
  }

  // ------------------------------------------------------------------ preview, open, hide

  private async find(ref: OutsideRef): Promise<{ project: Project; entry: Entry }> {
    const project = this.deps.projects.get(ref.projectId);
    if (ref.cli !== 'claude' && !this.allowed(project.id)) throw conflict(OUTSIDE_CHATS.copy.turnOnBody);
    let st = await this.state(project, false);
    let entry = st.entries.find((e) => e.cli === ref.cli && e.nativeId === ref.nativeId);
    if (!entry) {
      st = await this.state(project, true);
      entry = st.entries.find((e) => e.cli === ref.cli && e.nativeId === ref.nativeId);
    }
    if (!entry) throw notFound(`${ref.cli} chat`, ref.nativeId);
    return { project, entry };
  }

  async preview(ref: OutsideRef): Promise<OutsidePreview> {
    const { project, entry } = await this.find(ref);
    const base = { cli: entry.cli, nativeId: entry.nativeId };
    if (!entry.readable) return { ...base, readable: false, messages: [], omitted: 0, ...(entry.note ? { note: entry.note } : {}) };
    if (entry.size > OUTSIDE_CHATS.maxParseBytes) return { ...base, readable: false, messages: [], omitted: 0, note: OUTSIDE_CHATS.copy.tooBig };
    const parsed = await this.parse(project, entry);
    const lines = parsed ? said(parsed.messages) : [];
    const keep = lines.slice(-OUTSIDE_CHATS.previewMessages).map((l) => ({ role: l.role, text: l.text.length > OUTSIDE_CHATS.previewChars ? `${l.text.slice(0, OUTSIDE_CHATS.previewChars)}…` : l.text }));
    return { ...base, readable: parsed !== undefined, messages: keep, omitted: lines.length - keep.length };
  }

  async open(ref: OutsideRef & { permissionMode?: PermissionMode | undefined }): Promise<Session> {
    const held = this.deps.sessions.heldBy(providerIds(ref.cli, ref.nativeId));
    if (held) return held;
    const { project, entry } = await this.find(ref);
    const s = this.deps.sessions;
    let out: Session;
    if (entry.cli === 'claude') {
      out = await s.importTerminal(project.id, entry.nativeId, ref.permissionMode);
    } else {
      const parsed = await this.parse(project, entry);
      // IDX-1405: a store with no title of its own (Gemini, an unnamed Cursor chat) takes its first prompt, as the list shows it; never "New chat".
      const firstUser = parsed ? said(parsed.messages).find((l) => l.role === 'user')?.text : undefined;
      const first = entry.summary?.firstPrompt ?? entry.firstPrompt ?? firstUser;
      const common = {
        projectId: project.id, title: entry.title ?? (first ? oneLine(first, OUTSIDE_CHATS.titleChars) : undefined), firstPrompt: first, createdAt: entry.createdAt,
        lastModified: Math.max(0, Math.round(entry.lastModified)), messages: parsed?.messages ?? [], ...(ref.permissionMode ? { permissionMode: ref.permissionMode } : {}),
      };
      if (entry.cli === 'gemini') {
        const snap = entry.file ? await readGeminiSnapshot(entry.file) : undefined;
        out = await s.adoptOutside({ ...common, kind: 'gemini', profileId: ACCOUNTS.defaultIds.gemini, providerSessionId: encodeProviderId('gemini', entry.nativeId), mark: snap?.mark });
      } else if (entry.cli === 'grok') {
        const snap = entry.file ? await readGrokSnapshot(entry.file) : undefined;
        out = await s.adoptOutside({ ...common, kind: 'grok', profileId: ACCOUNTS.defaultIds.grok, providerSessionId: entry.nativeId, mark: snap?.mark });
      } else if (entry.cli === 'cursor') {
        out = await s.adoptOutside({ ...common, kind: 'cursor', profileId: ACCOUNTS.defaultIds.cursor, providerSessionId: entry.nativeId, mark: undefined });
      } else if (entry.cli === 'codex') {
        // IDX-1167: the thread id is the id in the rollout's name; the chat resumes it with `thread/resume` (a thread Codex does not know fails with its own message).
        out = await s.adoptOutside({ ...common, kind: 'codex', profileId: ACCOUNTS.defaultIds.codex, providerSessionId: entry.nativeId, mark: undefined });
      } else if (entry.cli === 'kimi') {
        out = await s.adoptOutside({ ...common, kind: 'kimi', profileId: ACCOUNTS.defaultIds.kimi, providerSessionId: entry.nativeId, mark: undefined });
      } else if (entry.cli === 'opencode') {
        out = await s.adoptOutside({ ...common, kind: 'opencode', profileId: ACCOUNTS.defaultIds.opencode, providerSessionId: entry.nativeId, mark: undefined });
      } else {
        // Antigravity is terminal-only: the chat holds the conversation id; Resume opens `agy --conversation <id>` in the folder.
        const mark = await agyConversationMark(this.homes().home, entry.nativeId);
        out = await s.adoptOutside({ ...common, messages: [], kind: 'gemini', profileId: ACCOUNTS.antigravityDefaultId, providerSessionId: encodeProviderId('agy', entry.nativeId), mark });
      }
    }
    this.unindex(project.id, entry.cli, entry.nativeId); // its text is now in IDX's own rows (or, for Antigravity, nowhere: it is a terminal chat)
    return out;
  }

  async hide(ref: OutsideRef & { hidden: boolean }): Promise<OutsideChat | null> {
    const project = this.deps.projects.get(ref.projectId);
    const ids = this.hidden(project.id);
    const id = `${ref.cli}:${ref.nativeId}`;
    if (ref.hidden) ids.add(id); else ids.delete(id);
    this.setHidden(project.id, ids);
    if (ref.hidden) this.unindex(project.id, ref.cli, ref.nativeId);
    else this.indexed.delete(outsideKey(project.id, ref.cli, ref.nativeId)); // indexed again on the next list
    const entry = this.lists.get(project.id)?.entries.find((e) => e.cli === ref.cli && e.nativeId === ref.nativeId);
    return entry ? this.toChat(project.id, entry, ids) : null;
  }

  // ------------------------------------------------------------------ ⌘K

  /** Adds hits from chats started elsewhere to IDX's own hits (allowed projects only; `in:` and `cli:` apply). */
  withHits(query: string, base: SessionSearchHit[], limit: number): SessionSearchHit[] {
    if (!this.deps.labs || !this.deps.search.ready()) return base;
    const q = parseSearchQuery(query);
    const rows = this.deps.search.searchOutside(query, { prefix: OUTSIDE_CHATS.indexPrefix, limit });
    const extra: SessionSearchHit[] = [];
    const hiddenBy = new Map<string, Set<string>>();
    for (const r of rows) {
      const k = parseOutsideKey(r.key);
      if (!k || !this.allowed(k.projectId)) continue;
      let project: Project;
      try { project = this.deps.projects.get(k.projectId); } catch { continue; }
      if (q.projects.length > 0 && !q.projects.some((p) => project.name.toLowerCase().includes(p))) continue;
      const kind = k.cli === 'antigravity' ? 'gemini' : k.cli;
      if (q.clis.length > 0 && !q.clis.some((c) => c === k.cli || c === kind || (k.cli === 'antigravity' && c === 'agy'))) continue;
      let hidden = hiddenBy.get(k.projectId);
      if (!hidden) { hidden = this.hidden(k.projectId); hiddenBy.set(k.projectId, hidden); }
      if (hidden.has(`${k.cli}:${k.nativeId}`) || this.deps.sessions.heldBy(providerIds(k.cli, k.nativeId))) continue;
      extra.push({
        sessionId: r.key, projectId: k.projectId, messageId: r.messageId, role: r.role, ts: r.ts, ...r.hit, cli: kind,
        outside: { cli: k.cli, nativeId: k.nativeId, title: this.titles.get(r.key) ?? '' },
      });
    }
    if (extra.length === 0) return base;
    const room = Math.min(extra.length, Math.max(1, Math.ceil(limit / 3)));
    return [...base.slice(0, Math.max(0, limit - room)), ...extra.slice(0, room)];
  }

  // ------------------------------------------------------------------ background pass and the switch

  start(): void {
    if (this.stopped || !this.deps.labs) return;
    this.schedule(OUTSIDE_CHATS.background.firstMs);
  }

  private schedule(ms: number): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    const timer = setTimeout(() => {
      if (this.timer === timer) this.timer = null;
      void this.pass().finally(() => this.schedule(OUTSIDE_CHATS.background.everyMs));
    }, ms);
    this.timer = timer;
    this.timer.unref?.();
  }

  /** One pass over the allowed projects (tests call it directly). */
  async pass(): Promise<void> {
    let projects: Project[] = [];
    try { projects = this.deps.projects.list(); } catch (err) { this.deps.log('outside chats: listing projects failed', err); return; }
    await this.purgeOutsideRows();
    // IDX-1555: Codex and Kimi are listed once for the whole pass and shared by its projects.
    const listings = newPassListings();
    this.passListings = listings;
    try {
      for (const p of projects) {
        if (this.stopped) return;
        if (p.archived || !this.allowed(p.id)) continue;
        try { await this.list(p.id, { refresh: true }); } catch (err) { this.deps.log('outside chats: background read failed', err); }
        await new Promise((r) => { setTimeout(r, OUTSIDE_CHATS.background.pauseMs).unref?.(); });
      }
    } finally {
      if (this.passListings === listings) this.passListings = undefined;
      this.deps.onPassListings?.(listings.calls);
    }
  }

  private onLabsChanged(): void {
    this.lists.clear();
    // A project the switch no longer allows: its rows leave the index at once (nothing else is touched).
    let projects: Project[] = [];
    try { projects = this.deps.projects.list(); } catch { return; }
    for (const p of projects) {
      if (this.allowed(p.id)) continue;
      try { this.deps.search.dropOutside(`${OUTSIDE_CHATS.indexPrefix}${p.id}`); } catch (err) { this.deps.log('outside chats: dropping index rows failed', err); }
      for (const k of [...this.indexed.keys()]) if (k.startsWith(`${OUTSIDE_CHATS.indexPrefix}${p.id}|`)) this.indexed.delete(k);
    }
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.offLabs?.();
  }
}

export { CLI_NAMES as OUTSIDE_CLI_NAMES };
