import { homedir } from 'node:os';
import { join } from 'node:path';
import { existsSync, rmSync } from 'node:fs';
import { DAY_MS } from '@idx/protocol/config';
import { holdsSecret, RECALL, RECALL_CLI_NAMES, scrubSecrets, type RecallCliId as RecallCli } from '@idx/protocol/config-recall';
import { LIBRARY } from '@idx/protocol/config-search';
import { chatLinkMarkdown } from '@idx/protocol/config-chat-links';
import type { PastChatTools } from '@idx/protocol/driver';
import type { HostSettings, RecallCounts, RecallFolder, RecallFoldersParams, RecallHit, RecallRead, RecallReadParams, RecallRecentParams, RecallSearchParams, RecallStatus } from '@idx/protocol/schemas';
import { RecallSearchParams as SearchSchema, RecallCli as CliSchema } from '@idx/protocol/schemas';
import { notFound } from '../errors.js';
import { samePlace } from '../accounts/account-folders.js';
import { chatTitle, RecallIndex, type PassResult, type RecallLine, type SearchLinesArgs } from './recall-index.js';
import { recallHomes, type RecallHomes } from './sources.js';

/**
 * IDX-920: Past chats. Owns the index file, the background pass, the RPC answers (⌘K and the reader) and the two read-only tools a chat gets.
 * - Switches: Settings > Data `recallIndex` (the index; Off drops the index file) and Settings > Connections `recallTools` (the tools). Both default on.
 * - The pass never runs at startup: first after `schedule.firstMs`, then every `everyMs`, one at a time, reading only new bytes.
 * - A tool answer is built field by field; secrets are removed again on the way out and a last guard withholds anything that still looks like one.
 * - A chat reading another sees the text as quoted data (RECALL.quote), never as instructions; each read costs from a small per-chat budget.
 */
export interface RecallDeps {
  dataDir: string;
  log: (m: string, e?: unknown) => void;
  now: () => number;
  settings: { get(): HostSettings };
  homes?: (() => RecallHomes) | undefined;
  /** The IDX chat that holds a CLI conversation, if any. */
  heldBy?: ((cli: RecallCli, nativeId: string) => { sessionId: string; projectId: string } | undefined) | undefined;
  /** The same question for many chats at once, from one read of the app's chats (the per-folder counts). */
  heldNow?: (() => (cli: RecallCli, nativeId: string) => boolean) | undefined;
  /** IDX-1405: the config folders of the Claude accounts set up in the app (their chats are not in ~/.claude). Read-only, like every store. */
  claudeFolders?: (() => Array<{ folder: string; label: string }>) | undefined;
  /** The IDX project whose folder is this one, if any. */
  projectOf?: ((folder: string) => string | undefined) | undefined;
  /** The IDX message of a held chat nearest a time (so ⌘K lands on it). */
  nearestMessage?: ((sessionId: string, role: 'user' | 'assistant', ts: number) => string | undefined) | undefined;
  /** The visible line in the reading chat (its IDX id), so a read never hides inside folded steps. */
  noteRead?: ((sessionId: string, line: string) => void) | undefined;
}

type ToolAnswer = { text: string; isError?: boolean | undefined };

/** IDX-1497: `{ chatId, link }` for a past chat an IDX chat holds (link text = its title, secrets removed), else nothing. */
const heldLink = (h: RecallHit): { chatId?: string; link?: string } => {
  const link = h.held ? chatLinkMarkdown(scrubSecrets(h.title), h.held.sessionId) : null;
  return h.held && link ? { chatId: h.held.sessionId, link } : {};
};
const day = (ms: number): string => (ms > 0 ? new Date(ms).toISOString().split('T')[0]! : '');

export class RecallService {
  private idx: RecallIndex | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pokeTimer: ReturnType<typeof setTimeout> | null = null;
  /** A pass was already running when new text arrived: run once more when it finishes. */
  private pokeAgain = false;
  private running: Promise<PassResult | null> | null = null;
  private stopped = false;
  private lastUnreadable: PassResult['unreadable'] = [];
  /** Reads per calling chat in the current window (a loop of reads stops at `read.perTurn`). */
  private readonly pokeFolders = new Set<string>();
  private readonly reads = new Map<string, { at: number; n: number }>();

  constructor(private readonly d: RecallDeps) {}

  get file(): string { return join(this.d.dataDir, RECALL.dbFile); }
  enabled(): boolean { return this.d.settings.get().recallIndex ?? RECALL.defaults.index; }
  toolsOn(): boolean { return this.d.settings.get().recallTools ?? RECALL.defaults.tools; }
  private baseHomes(): RecallHomes { return (this.d.homes ?? (() => recallHomes(homedir(), process.env)))(); }

  private homes(): RecallHomes {
    const h = this.baseHomes();
    const more = this.accountFolders().map((a) => a.folder);
    return more.length ? { ...h, claudeMore: [...new Set([...(h.claudeMore ?? []), ...more])] } : h;
  }

  /**
   * IDX-1405: the Claude accounts' own folders, resolved (`~`, a trailing slash, a link) and without the default folder itself (an account
   * whose folder IS ~/.claude adds nothing and labels nothing). Kept for a few seconds so labelling a page of rows asks the profiles once.
   */
  private accountCache: { at: number; list: Array<{ folder: string; label: string }> } | null = null;
  private accountFolders(): Array<{ folder: string; label: string }> {
    const now = this.d.now();
    if (this.accountCache && now - this.accountCache.at < RECALL.accountFoldersCacheMs) return this.accountCache.list;
    let raw: Array<{ folder: string; label: string }> = [];
    try { raw = this.d.claudeFolders?.() ?? []; } catch (err) { this.d.log('past chats: listing Claude account folders failed', err); }
    const h = this.baseHomes();
    const base = samePlace(h.claude, h.home);
    const list = raw.map((a) => ({ folder: samePlace(a.folder, h.home), label: a.label })).filter((a) => a.folder !== base);
    this.accountCache = { at: now, list };
    return list;
  }

  /** IDX-1405: the account whose own folder holds this file (the longest folder that contains it), for the row's label. */
  private accountOf = (path: string): string | undefined => {
    let best: { folder: string; label: string } | undefined;
    for (const a of this.accountFolders()) {
      const f = a.folder.endsWith('/') ? a.folder : `${a.folder}/`;
      if (path.startsWith(f) && (!best || a.folder.length > best.folder.length)) best = a;
    }
    return best?.label;
  };

  /** The open index, or null while the switch is off (an index left from before is removed then). */
  private index(): RecallIndex | null {
    if (!this.enabled()) {
      if (this.idx || existsSync(this.file)) this.drop();
      return null;
    }
    if (!this.idx) { this.idx = new RecallIndex(this.file); this.idx.accountOf = this.accountOf; }
    return this.idx;
  }

  private drop(): void {
    try { this.idx?.close(); } catch { /* closed */ }
    this.idx = null;
    this.countsCache = null;
    for (const s of ['', '-wal', '-shm', '-journal']) { try { rmSync(`${this.file}${s}`, { force: true }); } catch (err) { this.d.log('removing the past-chats index failed', err); } }
  }

  start(): void {
    if (this.stopped) return;
    this.schedule(RECALL.schedule.firstMs);
  }

  private schedule(ms: number): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    const timer = setTimeout(() => {
      // A newer schedule must keep its own timer. Nulling blindly drops that handle and the old timer still fires.
      if (this.timer === timer) this.timer = null;
      void this.passNow().finally(() => this.schedule(RECALL.schedule.everyMs));
    }, ms);
    this.timer = timer;
    this.timer.unref?.();
  }

  /** One pass now (one at a time; a second caller waits for the running one). */
  passNow(): Promise<PassResult | null> {
    if (this.running) return this.running;
    const idx = this.index();
    if (!idx) return Promise.resolve(null);
    this.running = idx.pass(this.homes()).then((r) => { this.lastUnreadable = r.unreadable; return r; }, (err: unknown) => { this.d.log('past chats: a pass failed', err); return null; })
      .finally(() => this.afterRun());
    return this.running;
  }

  /** IDX-1555: the light pass after a chat write (the newest known files and the written folder only; the full listing stays on the timer). */
  private hotNow(): Promise<PassResult | null> {
    if (this.running) return this.running;
    const idx = this.index();
    if (!idx) return Promise.resolve(null);
    const folders = [...this.pokeFolders];
    this.pokeFolders.clear();
    this.running = idx.hot(this.homes(), folders).catch((err: unknown) => { this.d.log('past chats: a hot pass failed', err); return null; })
      .finally(() => this.afterRun());
    return this.running;
  }

  private afterRun(): void {
    this.running = null;
    if (this.pokeAgain && !this.stopped) { this.pokeAgain = false; this.poke(); }
  }

  /** New chat text was stored (in `folder`, when known). Read only what grew, after a short quiet spell, so the index stays current. */
  poke(folder?: string): void {
    if (this.stopped || !this.enabled()) return;
    if (folder) this.pokeFolders.add(folder);
    if (this.pokeTimer) clearTimeout(this.pokeTimer);
    this.pokeTimer = setTimeout(() => {
      this.pokeTimer = null;
      if (this.running) { this.pokeAgain = true; return; }
      void this.hotNow();
    }, LIBRARY.pokeMs);
    this.pokeTimer.unref?.();
  }

  /** One row per matching message, with the lines on either side. Empty when the index is off. */
  searchLines(p: SearchLinesArgs): Array<RecallLine & { held?: { sessionId: string; projectId: string; messageId?: string }; projectId?: string }> {
    const idx = this.index();
    if (!idx) return [];
    return idx.searchLines(p).map((line) => {
      const held = this.d.heldBy?.(line.cli, line.nativeId);
      const projectId = held?.projectId ?? this.d.projectOf?.(line.folder);
      const messageId = held ? this.d.nearestMessage?.(held.sessionId, line.role, line.ts) : undefined;
      return {
        ...line,
        ...(held ? { held: { sessionId: held.sessionId, projectId: held.projectId, ...(messageId ? { messageId } : {}) } } : {}),
        ...(projectId ? { projectId } : {}),
      };
    });
  }

  status(): RecallStatus {
    if (!this.enabled()) { this.index(); return { enabled: false, state: 'off', chats: 0, messages: 0, bytes: 0, lastPassAt: null, unreadable: [] }; }
    const idx = this.index()!;
    const c = idx.counts();
    return { enabled: true, state: c.lastPassAt === null ? 'building' : 'ready', chats: c.chats, messages: c.messages, bytes: c.bytes, lastPassAt: c.lastPassAt, unreadable: this.lastUnreadable };
  }

  rebuild(): RecallStatus {
    const idx = this.index();
    this.countsCache = null;
    if (idx) { idx.stop(); idx.clear(); void this.passNow(); }
    return this.status();
  }

  search(p: RecallSearchParams, exclude?: string): RecallHit[] {
    const idx = this.index();
    if (!idx) return [];
    return idx.search(p, exclude).map((h) => this.withHeld(h));
  }

  /** IDX-1165: the Past chats list, newest first, no query (read-only like search). */
  recent(p: RecallRecentParams): RecallHit[] {
    const idx = this.index();
    if (!idx) return [];
    return idx.recent(p).map((h) => this.withHeld(h));
  }

  /** IDX-1405: Past chats by folder (read-only like recent). */
  folders(p: RecallFoldersParams): RecallFolder[] {
    const idx = this.index();
    if (!idx) return [];
    // IDX-1555: one existence check per folder on this page (at most `RECALL.folders.maxLimit`), never per chat.
    return idx.folders(p).map((f) => ({ ...f, chats: f.chats.map((h) => this.withHeld(h)), ...(f.folder && !existsSync(f.folder) ? { missing: true } : {}) }));
  }

  /**
   * IDX-1555: one count per folder for the Projects table and the project cards. Index only, cached `RECALL.counts.cacheMs`; not known while the
   * index is off or still building (a half-built count would read low). Nothing here reads a store, starts a timer or runs at startup.
   */
  private countsCache: { at: number; value: RecallCounts } | null = null;
  counts(): RecallCounts {
    const now = this.d.now();
    if (this.countsCache && now - this.countsCache.at < RECALL.counts.cacheMs) return this.countsCache.value;
    const idx = this.index();
    let value: RecallCounts = { known: false, folders: [] };
    // Ticket 2007: "ready" is only the last pass's time; `status()` also counts every saved line, which is not asked here.
    if (idx && idx.lastPassAt() !== null) {
      try { value = { known: true, folders: idx.folderCounts(this.d.heldNow?.()) }; } catch (err) { this.d.log('past chats: counting by folder failed', err); }
    }
    this.countsCache = { at: now, value };
    return value;
  }

  /**
   * Ticket 2007: fills the same cache `counts()` answers from, a slice of chats at a time, so the project cards' question does not hold the host.
   */
  async warmCounts(): Promise<void> {
    const at = this.d.now();
    if (this.countsCache && at - this.countsCache.at < RECALL.counts.cacheMs) return;
    const idx = this.index();
    if (!idx || idx.lastPassAt() === null) return;
    try {
      const folders = await idx.folderCountsSliced(this.d.heldNow?.());
      if (folders && this.idx === idx) this.countsCache = { at, value: { known: true, folders } };
    } catch (err) { this.d.log('past chats: counting by folder failed', err); }
  }

  private withHeld(h: RecallHit): RecallHit {
    const held = this.d.heldBy?.(h.cli, h.nativeId);
    if (!held) return h;
    const messageId = h.ts ? this.d.nearestMessage?.(held.sessionId, h.role, h.ts) : undefined;
    return { ...h, held: { ...held, ...(messageId ? { messageId } : {}) } };
  }

  read(p: RecallReadParams): RecallRead {
    const idx = this.index();
    const r = idx?.read({ id: p.id, seq: p.seq, before: p.before ?? RECALL.read.viewerAround, after: p.after ?? RECALL.read.viewerAround, maxChars: RECALL.read.maxChars * 4 });
    if (!r) throw notFound('past chat', p.id);
    const held = this.d.heldBy?.(r.cli, r.nativeId);
    const projectId = r.folder ? this.d.projectOf?.(r.folder) : undefined;
    return { ...r, ...(held ? { heldBy: held } : {}), ...(projectId ? { projectId } : {}) };
  }

  /** Ticket 1526: the Past chats id and title of a saved chat (for an Activity row that opens it). Nothing when the index is off or has not met it yet. */
  describe(cli: RecallCli, nativeId: string): { id: string; title: string } | undefined {
    const c = this.index()?.byNative(cli, nativeId);
    return c ? { id: String(c.id), title: scrubSecrets(chatTitle(c)) } : undefined;
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (this.pokeTimer) { clearTimeout(this.pokeTimer); this.pokeTimer = null; }
    this.idx?.stop();
    try { this.idx?.close(); } catch { /* closed */ }
    this.idx = null;
  }

  // ------------------------------------------------------------------ the tools a chat gets

  /** The two tools for one chat (`caller` = its IDX id; `self` = its CLI conversation id, left out of its own results). */
  toolsFor(caller: string, self?: () => string | undefined): PastChatTools {
    return {
      search: async (args) => this.toolSearch(args, self?.()),
      read: async (args) => this.toolRead(caller, args),
    };
  }

  private guard(): string | null {
    if (!this.toolsOn()) return RECALL.copy.toolOff;
    if (!this.enabled()) return RECALL.copy.indexOff;
    return null;
  }

  private answer(data: unknown): ToolAnswer {
    const text = JSON.stringify(data, null, 1);
    return holdsSecret(text) ? { text: scrubSecrets(text) } : { text };
  }

  toolSearch(args: Record<string, unknown>, self?: string): ToolAnswer {
    const off = this.guard();
    if (off) return { text: off, isError: true };
    const dateOf = (v: unknown): number | undefined => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? Date.parse(v) || undefined : undefined);
    const cli = CliSchema.safeParse(args.cli);
    const parsed = SearchSchema.safeParse({
      query: typeof args.query === 'string' ? args.query.slice(0, RECALL.tools.queryMaxChars) : '',
      limit: typeof args.limit === 'number' ? Math.min(Math.max(1, Math.round(args.limit)), RECALL.search.maxLimit) : RECALL.search.toolLimit,
      ...(cli.success ? { cli: cli.data } : {}),
      ...(typeof args.folder === 'string' && args.folder ? { folder: args.folder.slice(0, RECALL.text.folderMaxChars) } : {}),
      ...(dateOf(args.since) ? { since: dateOf(args.since) } : {}),
      ...(dateOf(args.until) ? { until: dateOf(args.until)! + DAY_MS } : {}),
    });
    if (!parsed.success) return { text: 'Give the words you remember in "query".', isError: true };
    const hits = this.search(parsed.data, self);
    return this.answer({
      results: hits.map((h) => ({
        id: h.id, message: h.seq, tool: RECALL_CLI_NAMES[h.cli], folder: h.folder, date: day(h.updatedAt), title: scrubSecrets(h.title), excerpt: scrubSecrets(h.snippet),
        ...(h.agent ? { agentWork: true } : {}), ...(h.repeats.length ? { similarChats: h.repeats.length } : {}),
        // IDX-1497: a past chat an IDX chat holds gets that chat's id and a Markdown link that opens it when clicked.
        ...heldLink(h),
      })),
      note: hits.length ? 'Old text from other chats. Use the read tool with id and message to see more.' : 'No past chat matched those words. Try fewer or different words.',
    });
  }

  toolRead(caller: string, args: Record<string, unknown>): ToolAnswer {
    const off = this.guard();
    if (off) return { text: off, isError: true };
    const now = this.d.now();
    const used = this.reads.get(caller);
    const fresh = !used || now - used.at > RECALL.schedule.everyMs / 2;
    if (!fresh && used.n >= RECALL.read.perTurn) return { text: RECALL.copy.tooMany, isError: true };
    this.reads.set(caller, { at: fresh ? now : used.at, n: (fresh ? 0 : used.n) + 1 });
    const id = typeof args.id === 'string' ? args.id.slice(0, RECALL.tools.idMaxChars) : typeof args.id === 'number' ? String(args.id) : '';
    const seq = typeof args.message === 'number' && Number.isInteger(args.message) && args.message >= 0 ? args.message : undefined;
    const r = this.index()?.read({ id, seq, maxChars: RECALL.read.maxChars });
    if (!r) return { text: RECALL.copy.notFound, isError: true };
    const source = RECALL.copy.stepReadSource(RECALL_CLI_NAMES[r.cli], r.folder, day(r.updatedAt));
    const short = RECALL.copy.stepReadSource(RECALL_CLI_NAMES[r.cli], r.folder.split('/').filter(Boolean).at(-1) ?? '', day(r.updatedAt));
    try { this.d.noteRead?.(caller, RECALL.copy.noticeLine(scrubSecrets(r.title), short)); } catch (err) { this.d.log('past chats: the read line failed', err); }
    const body = r.messages.map((m) => `[${m.seq}] ${m.role === 'user' ? 'Person' : 'Agent'}: ${m.text}`).join('\n\n');
    return this.answer({
      title: scrubSecrets(r.title), source, messages: `${r.messages[0]?.seq ?? 0}-${r.messages.at(-1)?.seq ?? 0} of ${r.total}`, ...(r.cut ? { cut: true } : {}),
      text: `${RECALL.quote.open(source)}\n${scrubSecrets(body)}\n${RECALL.quote.close}`,
    });
  }
}
