import { SIGN_IN_SWITCH } from '@idx/protocol/config-start-failure';
import type {
  ArchiveReason, SessionSearchHit,
  ChatOptions, Message, Permission, PermissionMode, PermissionResolution, Role, Session, SessionKind, SessionStatus,
} from '@idx/protocol/schemas';
import { parseColumn } from '../util/tolerant.js';
import { ChatLabels as ChatLabelsSchema, ChatOptions as ChatOptionsSchema, ChatSmart as ChatSmartSchema, Part } from '@idx/protocol/schemas';
import { ACCOUNTS, CHAT_PROCESSES, LISTS, PROMPT_HISTORY, RESTART_RESUME, SCHEDULED_WORK, SENDING, SMART_TITLES, TASK_ENDS, type RestartHeld } from '@idx/protocol/config';
import type Database from 'better-sqlite3';
import { skipLead } from '@idx/protocol/config-chatstd';
import { plainChatText } from '@idx/protocol/config-chat-links';
import { MASTER_CHAT } from '@idx/protocol/config-master';
import { titleFromPrompt } from '../projects/sandbox.js';
import { hideSecrets } from '@idx/protocol/secret-mask';
import { hidePermission, RecordHider } from './hide-records.js';
import type { Db } from '../db/database.js';
import { walkPromptRows } from './prompt-history.js';
import { ChatSearchIndex } from '../search/chat-search-index.js';

const APP_MASTER_KEY: string = MASTER_CHAT.appMaster.key;

interface SessionRow {
  id: string; project_id: string; profile_id: string; kind: SessionKind; title: string; status: SessionStatus;
  provider_session_id: string | null; model: string | null; permission_mode: PermissionMode | null; last_error: string | null;
  created_at: number; updated_at: number; last_event_at: number; last_activity_at?: number | null; pinned: number; archived: number;
  archived_at?: number | null; archived_reason?: ArchiveReason | null;
  chat_options?: string | null; title_source?: string | null; title_full?: string | null; phone_access?: number | null; transcript_mark?: string | null; preview?: string | null; handoff?: string | null; restart_interrupt?: string | null; origin_project_name?: string | null; labels?: string | null; smart?: string | null;
}
const parseChatOptions = (raw: string | null | undefined): ChatOptions | undefined => {
  if (!raw) return undefined;
  try {
    const p = ChatOptionsSchema.safeParse(JSON.parse(raw));
    return p.success && Object.keys(p.data).length > 0 ? p.data : undefined;
  } catch {
    return undefined;
  }
};
/** IDX-63: where a chat's Claude transcript stood when IDX last wrote to it. */
export interface StoredTranscriptMark { lastModified: number; fileSize: number; leaf: string | null; rows?: number | undefined; ids?: string[] | undefined }
/** IDX-77: the chat is continuing in a terminal. */
export interface StoredHandoff { terminalId?: string | undefined; since: number; agent?: 'starting' | 'started' | 'failed' | undefined; agentWhy?: string | undefined; agentLastLine?: string | undefined }
const parseHandoff = (raw: string | null | undefined): StoredHandoff | undefined => {
  if (!raw) return undefined;
  try {
    const h = JSON.parse(raw) as Partial<StoredHandoff>;
    const agent = h.agent === 'starting' || h.agent === 'started' || h.agent === 'failed' ? h.agent : undefined;
    return typeof h.since === 'number' ? { since: h.since, ...(typeof h.terminalId === 'string' && h.terminalId ? { terminalId: h.terminalId } : {}), ...(agent ? { agent } : {}), ...(agent === 'failed' && typeof h.agentWhy === 'string' && h.agentWhy ? { agentWhy: h.agentWhy } : {}), ...(agent === 'failed' && typeof h.agentLastLine === 'string' && h.agentLastLine ? { agentLastLine: h.agentLastLine } : {}) } : undefined;
  } catch {
    return undefined;
  }
};
const parseRestartInterrupt = (raw: string | null | undefined): Session['restartInterrupt'] => {
  if (!raw) return undefined;
  try {
    const r = JSON.parse(raw) as { at?: unknown; was?: unknown; last?: unknown; held?: unknown; endless?: unknown };
    if (typeof r.at !== 'number' || (r.was !== 'working' && r.was !== 'waiting')) return undefined;
    const held = typeof r.held === 'string' && Object.hasOwn(RESTART_RESUME.copy.held, r.held) ? (r.held as RestartHeld) : undefined;
    return { at: r.at, was: r.was, ...(typeof r.last === 'number' ? { last: r.last } : {}), ...(held ? { held } : {}), ...(r.endless === true ? { endless: true as const } : {}) };
  } catch {
    return undefined;
  }
};
/** IDX-702: stored labels; a value that no longer fits the schema reads as none (the next read rewrites it). */
const parseSmart = (raw: string | null | undefined): Session['smart'] => {
  if (!raw) return undefined;
  try {
    const r = ChatSmartSchema.safeParse(JSON.parse(raw));
    return r.success ? r.data : undefined;
  } catch {
    return undefined;
  }
};
const parseLabels = (raw: string | null | undefined): Session['labels'] => {
  if (!raw) return undefined;
  try {
    const r = ChatLabelsSchema.safeParse(JSON.parse(raw));
    return r.success ? r.data : undefined;
  } catch {
    return undefined;
  }
};
/** IDX-199: one message waiting in the outbox. */
export interface OutboxEntry {
  id: string; sessionId: string; text: string; images: string[]; delivery: 'queue' | 'now';
  heldBy: 'cli' | 'host'; state: 'queued' | 'handed' | 'returned'; reason?: string | undefined; createdAt: number;
  /** ticket 1874: the sender's id; a row written without one takes the id this message is already known by. */
  clientId?: string | undefined;
}
interface OutboxRow { id: string; session_id: string; text: string; images: string; delivery: 'queue' | 'now'; held_by: 'cli' | 'host'; state: 'queued' | 'handed' | 'returned'; reason: string | null; created_at: number; client_id: string | null }
const outboxEntry = (r: OutboxRow): OutboxEntry => ({
  id: r.id, sessionId: r.session_id, text: r.text, images: parseColumn<string[]>(r.images, [], { table: 'outbox', id: r.id, column: 'images' }), delivery: r.delivery,
  heldBy: r.held_by, state: r.state, ...(r.reason === null ? {} : { reason: r.reason }), createdAt: r.created_at, ...(r.client_id === null ? {} : { clientId: r.client_id }),
});
interface MessageRow { id: string; session_id: string; role: Role; parts: string; ts: number; checkpoint_id: string | null; parent_tool_use_id?: string | null; delivered?: number | null }
interface PermissionRow {
  id: string; session_id: string; tool: string; input: string; suggestions: string | null;
  resolved_as: PermissionResolution | null; ts: number; meta: string | null;
}

/** One stored row as an earlier prompt, or null when it is not one. */
function promptText(raw: string): string | null {
  const parts = validParts(raw);
  // IDX-357: a command run with `!` is history too, as `!command` (the message box brings it back in shell mode).
  const ran = parts.find((p): p is Extract<Part, { type: 'shell' }> => p.type === 'shell');
  const text = ran ? `!${ran.command.trim()}` : parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();
  return !text || text.length > PROMPT_HISTORY.maxChars || /^<(local-command|command-|system-reminder|bash-)/.test(text) ? null : text;
}

/** Optional driver-contract detail stored in `permissions.meta`. */
const PERMISSION_META_KEYS = [
  'toolUseId', 'title', 'description', 'displayName', 'blockedPath', 'decisionReason', 'allowAlways', 'defaultToNo', 'isQuestion', 'elicitation', 'autoModeUnchecked', 'worker',
] as const satisfies ReadonlyArray<keyof Permission>;
type PermissionMeta = Partial<Pick<Permission, (typeof PERMISSION_META_KEYS)[number]>>;

function permissionMeta(p: Permission): PermissionMeta | null {
  const meta: Record<string, unknown> = {};
  for (const key of PERMISSION_META_KEYS) if (p[key] !== undefined) meta[key] = p[key];
  return Object.keys(meta).length > 0 ? (meta as PermissionMeta) : null;
}

const COLUMNS = {
  title: 'title', titleSource: 'title_source', titleFull: 'title_full', status: 'status', providerSessionId: 'provider_session_id', model: 'model',
  permissionMode: 'permission_mode', lastError: 'last_error', updatedAt: 'updated_at', lastEventAt: 'last_event_at', lastActivityAt: 'last_activity_at',
  chatOptions: 'chat_options', pinned: 'pinned', archived: 'archived', archivedAt: 'archived_at', archivedReason: 'archived_reason', profileId: 'profile_id', phoneAccess: 'phone_access', labels: 'labels', smart: 'smart',
} as const;

/** Ticket 1909: columns made from chat words or an agent's error text. */
const RECORD_TEXT: ReadonlySet<string> = new Set(['title', 'titleFull', 'lastError']);

export type SessionPatch = { [K in keyof typeof COLUMNS]?: Session[K] | undefined };

const toSqlValue = (v: unknown): string | number | null =>
  v === undefined || v === null ? null : typeof v === 'boolean' ? (v ? 1 : 0) : typeof v === 'object' ? JSON.stringify(v) : (v as string | number);

function toSession(r: SessionRow): Session {
  return {
    // IDX-1884: a title or preview never shows a raw chat link; rows stored before are cleaned as they are read.
    id: r.id, projectId: r.project_id, profileId: r.profile_id, kind: r.kind, title: plainChatText(r.title), status: r.status,
    ...(r.title_source === 'user' || r.title_source === 'cli' || r.title_source === 'auto-local' ? { titleSource: r.title_source } : {}),
    ...(r.title_full ? { titleFull: plainChatText(r.title_full) } : {}),
    ...(r.provider_session_id === null ? {} : { providerSessionId: r.provider_session_id }),
    ...(r.model === null ? {} : { model: r.model }),
    ...(r.permission_mode === null ? {} : { permissionMode: r.permission_mode }),
    ...(r.last_error === null ? {} : { lastError: r.last_error }),
    createdAt: r.created_at, updatedAt: r.updated_at, lastEventAt: r.last_event_at,
    ...(typeof r.last_activity_at === 'number' ? { lastActivityAt: r.last_activity_at } : {}),
    pinned: r.pinned === 1, archived: r.archived === 1,
    ...(r.archived === 1 && r.archived_at ? { archivedAt: r.archived_at } : {}),
    ...(r.archived === 1 && r.archived_reason ? { archivedReason: r.archived_reason } : {}),
    ...(r.phone_access === null || r.phone_access === undefined ? {} : { phoneAccess: r.phone_access === 1 }),
    ...(parseChatOptions(r.chat_options) ? { chatOptions: parseChatOptions(r.chat_options)! } : {}),
    ...(r.preview ? { preview: plainChatText(r.preview) } : {}),
    ...(r.origin_project_name ? { fromProject: r.origin_project_name } : {}),
    ...(parseHandoff(r.handoff) ? { handoff: parseHandoff(r.handoff)! } : {}),
    ...(parseRestartInterrupt(r.restart_interrupt) ? { restartInterrupt: parseRestartInterrupt(r.restart_interrupt)! } : {}),
    ...(parseLabels(r.labels) ? { labels: parseLabels(r.labels)! } : {}),
    ...(parseSmart(r.smart) ? { smart: parseSmart(r.smart)! } : {}),
  };
}

/** IDX-76: a chat's preview from its first prompt (whitespace collapsed, cut to LISTS.previewChars at a word). */
export const previewFromPrompt = (text: string): string => titleFromPrompt(plainChatText(skipLead(hideSecrets(text)).slice(0, LISTS.previewChars * 20)), LISTS.previewChars);

/**
 * IDX-80: a stored part that no longer matches the wire schema (e.g. a context reading saved with missing numbers,
 * which JSON stores as null) is dropped on read. One bad part used to fail the whole `session.messages` result on the
 * client, so the chat showed "This chat didn't load". The row itself is left untouched.
 */
export function validParts(raw: string): Part[] {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((p): p is Part => Part.safeParse(p).success);
}

const toMessage = (r: MessageRow): Message => ({
  id: r.id, sessionId: r.session_id, role: r.role, parts: validParts(r.parts), ts: r.ts,
  ...(r.checkpoint_id === null ? {} : { checkpointId: r.checkpoint_id }),
  ...(r.parent_tool_use_id === null || r.parent_tool_use_id === undefined ? {} : { parentToolUseId: r.parent_tool_use_id }),
  ...(r.delivered ? { delivered: true as const } : {}),
});

function toPermission(r: PermissionRow): Permission {
  return {
    id: r.id, sessionId: r.session_id, tool: r.tool, input: parseColumn<unknown>(r.input, {}, { table: 'permissions', id: r.id, column: 'input' }),
    ...(r.suggestions === null ? {} : { suggestions: parseColumn<unknown[]>(r.suggestions, [], { table: 'permissions', id: r.id, column: 'suggestions' }) }),
    ...(r.resolved_as === null ? {} : { resolvedAs: r.resolved_as }),
    ts: r.ts,
    ...(r.meta === null ? {} : parseColumn<PermissionMeta>(r.meta, {} as PermissionMeta, { table: 'permissions', id: r.id, column: 'meta' })),
  };
}

const HELD_KEY = 'heldConversations:';

export class SessionStore {
  /** IDX-700: the full-text index over chat text (its triggers live in the database; this object fills and queries it). */
  readonly search: ChatSearchIndex;
  /** A stored user or assistant line with text: the past-chats index can read the new bytes. */
  onChatText: ((sessionId: string) => void) | undefined;
  /** Ticket 1583: a chat row was just stored (for the anonymous daily counts; the session's id and kind only are read). */
  onCreated: ((s: Session) => void) | undefined;
  /** Ticket 1909: what a stored row may hold (passwords and tokens are hidden before a row is written). */
  readonly hider = new RecordHider();
  constructor(private readonly db: Db) { this.search = new ChatSearchIndex(db); }

  insertSession(s: Session): void {
    this.db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, model,
      permission_mode, last_error, created_at, updated_at, last_event_at, last_activity_at, pinned, archived, chat_options, title_source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      s.id, s.projectId, s.profileId, s.kind, hideSecrets(s.title), s.status, s.providerSessionId ?? null, s.model ?? null,
      s.permissionMode ?? null, s.lastError ?? null, s.createdAt, s.updatedAt, s.lastEventAt, s.lastActivityAt ?? null, s.pinned ? 1 : 0, s.archived ? 1 : 0,
      s.chatOptions && Object.keys(s.chatOptions).length > 0 ? JSON.stringify(s.chatOptions) : null, s.titleSource ?? null,
    );
    try { this.onCreated?.(s); } catch { /* a count must never break a chat */ }
  }

  private sessionStmt: ReturnType<Db['prepare']> | undefined;
  private masterLinkStmt: ReturnType<Db['prepare']> | undefined;

  getSession(id: string): Session | undefined {
    this.sessionStmt ??= this.db.prepare('SELECT * FROM sessions WHERE id = ?'); // IDX-1622: prepared once (read once per chat on every look at the work list)
    const row = this.sessionStmt.get(id) as SessionRow | undefined;
    if (!row) return undefined;
    const s = toSession(row);
    const m = this.masterLink(id);
    return m === undefined ? s : { ...s, role: 'master' as const, ...(m.key === APP_MASTER_KEY ? { masterScope: 'all' as const } : {}), ...(m.name === null ? {} : { masterName: m.name }) };
  }

  /** IDX-1587: the chat is a project's master chat (a row of `master_chats`; a database without the table reads as no). */
  isMaster(id: string): boolean {
    return this.masterKey(id) !== undefined;
  }

  /** The `master_chats` key of the chat (a project id, or `APP_MASTER_KEY` for the app-level master); undefined = not a master. */
  private masterKey(id: string): string | undefined {
    try { return (this.db.prepare('SELECT project_id AS k FROM master_chats WHERE session_id = ?').get(id) as { k: string } | undefined)?.k; } catch { return undefined; }
  }

  /** IDX-1587 (rename): the link with the person's own name for the coordinator (null = the default name). */
  private masterLink(id: string): { key: string; name: string | null } | undefined {
    try { this.masterLinkStmt ??= this.db.prepare('SELECT project_id AS k, name AS n FROM master_chats WHERE session_id = ?'); const r = this.masterLinkStmt.get(id) as { k: string; n: string | null } | undefined; return r === undefined ? undefined : { key: r.k, name: r.n }; } catch { return undefined; }
  }

  private masterLinks(): ReadonlyMap<string, { key: string; name: string | null }> {
    try { return new Map((this.db.prepare('SELECT session_id, project_id, name FROM master_chats').all() as Array<{ session_id: string; project_id: string; name: string | null }>).map((r) => [r.session_id, { key: r.project_id, name: r.name }])); } catch { return new Map(); }
  }

  listSessions(opts: { projectId?: string | undefined; includeArchived?: boolean | undefined }): Session[] {
    const where: string[] = [];
    const args: string[] = [];
    if (opts.projectId !== undefined) { where.push('project_id = ?'); args.push(opts.projectId); }
    if (!opts.includeArchived) where.push('archived = 0');
    const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const rows = this.db.prepare(`SELECT * FROM sessions ${clause} ORDER BY last_event_at DESC, rowid DESC`).all(...args) as SessionRow[];
    for (const r of rows) if (r.preview === null || r.preview === undefined) r.preview = this.backfillPreview(r.id);
    const masters = this.masterLinks();
    return rows.map((r) => { const m = masters.get(r.id); return m === undefined ? toSession(r) : { ...toSession(r), role: 'master' as const, ...(m.key === APP_MASTER_KEY ? { masterScope: 'all' as const } : {}), ...(m.name === null ? {} : { masterName: m.name }) }; });
  }

  /**
   * IDX-1622: the chats the work list reads (not archived), with only the columns it uses: no preview backfill, no JSON columns, one read of the master links.
   * `listSessions` builds a whole session per chat (about 20 fields, several JSON parses); the work list needs 11 and asks on every look.
   */
  listWorkSessions(projectId?: string): Array<Pick<Session, 'id' | 'projectId' | 'title' | 'kind' | 'status' | 'archived' | 'createdAt' | 'lastEventAt'> & Partial<Pick<Session, 'model' | 'lastActivityAt' | 'role'>>> {
    const rows = (projectId === undefined
      ? this.db.prepare('SELECT id, project_id, title, kind, status, created_at, last_event_at, last_activity_at, model FROM sessions WHERE archived = 0 ORDER BY last_event_at DESC, rowid DESC').all()
      : this.db.prepare('SELECT id, project_id, title, kind, status, created_at, last_event_at, last_activity_at, model FROM sessions WHERE archived = 0 AND project_id = ? ORDER BY last_event_at DESC, rowid DESC').all(projectId)) as Array<Pick<SessionRow, 'id' | 'project_id' | 'title' | 'kind' | 'status' | 'created_at' | 'last_event_at' | 'last_activity_at' | 'model'>>;
    const masters = this.masterLinks();
    return rows.map((r) => ({
      id: r.id, projectId: r.project_id, title: r.title, kind: r.kind, status: r.status, archived: false, createdAt: r.created_at, lastEventAt: r.last_event_at,
      ...(r.model === null ? {} : { model: r.model }), ...(typeof r.last_activity_at === 'number' ? { lastActivityAt: r.last_activity_at } : {}),
      ...(masters.has(r.id) ? { role: 'master' as const } : {}),
    }));
  }

  /** IDX-76: records a chat's preview (its first prompt). Empty text leaves it unset. */
  setPreview(id: string, text: string): void {
    const preview = previewFromPrompt(text);
    if (preview) this.db.prepare('UPDATE sessions SET preview = ? WHERE id = ?').run(preview, id);
  }

  /**
   * IDX-76: rows from before the preview column get it from their first user message's text, once (then it is stored).
   * A chat with no user message yet stays unset and is looked at again next time (one indexed lookup).
   */
  private backfillPreview(id: string): string | null {
    const row = this.db.prepare(`SELECT json_extract(j.value, '$.text') AS text FROM messages m, json_each(m.parts) j
      WHERE m.session_id = ? AND m.role = 'user' AND json_extract(j.value, '$.type') = 'text' ORDER BY m.ts, j.key LIMIT 1`).get(id) as { text: string | null } | undefined;
    const preview = row?.text ? previewFromPrompt(row.text) : '';
    if (!preview) return null;
    this.db.prepare('UPDATE sessions SET preview = ? WHERE id = ?').run(preview, id);
    return preview;
  }

  updateSession(id: string, patch: SessionPatch): Session {
    const entries = Object.entries(patch).filter(([k]) => k in COLUMNS) as Array<[keyof typeof COLUMNS, unknown]>;
    if ('providerSessionId' in patch) this.noteHeld(id, [this.getSession(id)?.providerSessionId, patch.providerSessionId]);
    if (entries.length > 0) {
      const sets = entries.map(([k]) => `${COLUMNS[k]} = ?`).join(', ');
      this.db.prepare(`UPDATE sessions SET ${sets} WHERE id = ?`).run(...entries.map(([k, v]) => toSqlValue(RECORD_TEXT.has(k) && typeof v === 'string' ? hideSecrets(v) : v)), id);
    }
    const s = this.getSession(id);
    if (!s) throw new Error(`Unknown session ${id}`);
    return s;
  }

  /** IDX-422: mark (or clear) "Interrupted by restart". Returns true when the stored mark changed. */
  setRestartInterrupt(id: string, mark: Session['restartInterrupt']): boolean {
    return this.db.prepare('UPDATE sessions SET restart_interrupt = ? WHERE id = ? AND COALESCE(restart_interrupt, \'\') != ?')
      .run(mark === undefined ? null : JSON.stringify(mark), id, mark === undefined ? '' : JSON.stringify(mark)).changes > 0;
  }

  /** IDX-422: clear the mark, true only for the call that really cleared it (Continue relies on that to send exactly once). */
  takeRestartInterrupt(id: string): Session['restartInterrupt'] {
    const row = this.db.prepare('SELECT restart_interrupt FROM sessions WHERE id = ?').get(id) as { restart_interrupt: string | null } | undefined;
    const mark = parseRestartInterrupt(row?.restart_interrupt);
    if (!mark) return undefined;
    const r = this.db.prepare('UPDATE sessions SET restart_interrupt = NULL WHERE id = ? AND restart_interrupt IS NOT NULL').run(id);
    return r.changes > 0 ? mark : undefined;
  }

  /** Ticket 1382: one plain row of the settings table (the restart ledger: launch times, each chat's run of auto-continues). */
  /** ticket 1925: drops `prefix` rows that point at no chat made since `before`. */
  pruneLedger(prefix: string, before: number): void {
    this.db.prepare('DELETE FROM settings WHERE key LIKE ? AND NOT EXISTS (SELECT 1 FROM sessions WHERE sessions.id = settings.value AND sessions.created_at >= ?)').run(`${prefix}%`, before);
  }

  ledgerGet(key: string): string | undefined {
    return (this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value;
  }

  ledgerSet(key: string, value: string | undefined): void {
    if (value === undefined) this.db.prepare('DELETE FROM settings WHERE key = ?').run(key);
    else this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  /** IDX-77: set (or clear) the terminal handoff lock. */
  setHandoff(id: string, handoff: StoredHandoff | undefined): void {
    this.db.prepare('UPDATE sessions SET handoff = ? WHERE id = ?').run(handoff === undefined ? null : JSON.stringify(handoff), id);
  }

  /** IDX-77: the chat a terminal tab holds, if any. */
  findByHandoffTerminal(terminalId: string): Session | undefined {
    const rows = this.db.prepare('SELECT * FROM sessions WHERE handoff IS NOT NULL').all() as SessionRow[];
    const row = rows.find((r) => parseHandoff(r.handoff)?.terminalId === terminalId);
    return row ? toSession(row) : undefined;
  }

  /** IDX-63: the transcript mark (not part of the wire Session). */
  getTranscriptMark(id: string): StoredTranscriptMark | undefined {
    const row = this.db.prepare('SELECT transcript_mark FROM sessions WHERE id = ?').get(id) as { transcript_mark: string | null } | undefined;
    if (!row?.transcript_mark) return undefined;
    try {
      return JSON.parse(row.transcript_mark) as StoredTranscriptMark;
    } catch {
      return undefined;
    }
  }

  setTranscriptMark(id: string, mark: StoredTranscriptMark | undefined): void {
    this.db.prepare('UPDATE sessions SET transcript_mark = ? WHERE id = ?').run(mark === undefined ? null : JSON.stringify(mark), id);
  }

  /** IDX-63: the IDX chat (not archived first) holding this Claude conversation, if any. */
  /** Ticket 1977: every conversation id a chat has had. */
  private noteHeld(id: string, ids: ReadonlyArray<string | undefined>): void {
    const was = this.heldConversations(id);
    const now = [...new Set([...was, ...ids.filter((x): x is string => typeof x === 'string' && x !== '')])];
    if (now.length > was.length) this.ledgerSet(`${HELD_KEY}${id}`, JSON.stringify(now));
  }

  heldConversations(id: string): string[] {
    const raw = this.ledgerGet(`${HELD_KEY}${id}`);
    try { return raw === undefined ? [] : (JSON.parse(raw) as string[]); } catch { return []; }
  }

  /** Ticket 1977: conversations another chat has or had, archived chats included. */
  conversationsOfOthers(id: string): Set<string> {
    const out = new Set<string>();
    for (const s of this.listSessions({ includeArchived: true })) {
      if (s.id === id) continue;
      if (s.providerSessionId) out.add(s.providerSessionId);
      for (const held of this.heldConversations(s.id)) out.add(held);
    }
    return out;
  }

  findByProviderSession(providerSessionId: string): Session | undefined {
    const row = this.db.prepare('SELECT * FROM sessions WHERE provider_session_id = ? ORDER BY archived ASC, last_event_at DESC LIMIT 1')
      .get(providerSessionId) as SessionRow | undefined;
    return row ? toSession(row) : undefined;
  }

  /** IDX-63: ids of the given messages that this chat already holds. */
  knownMessageIds(sessionId: string, ids: readonly string[]): Set<string> {
    const known = new Set<string>();
    const st = this.stmt('SELECT 1 FROM messages WHERE session_id = ? AND id = ?');
    for (const id of ids) if (st.get(sessionId, id) !== undefined) known.add(id);
    return known;
  }

  recentResumable(kind: SessionKind | readonly SessionKind[], limit: number): Session[] {
    const kinds = typeof kind === 'string' ? [kind] : [...kind];
    return (this.db.prepare(`SELECT * FROM sessions WHERE kind IN (${kinds.map(() => '?').join(',')}) AND archived = 0 AND provider_session_id IS NOT NULL
      ORDER BY last_event_at DESC, rowid DESC LIMIT ?`).all(...kinds, limit) as SessionRow[]).map(toSession);
  }

  /**
   * IDX-370: the time of this account's newest real reply in ANY of its chats (an assistant text that is not a plan-limit message).
   * A plan-limit verdict older than this is over. Scans only the newest few replies; undefined when there is none.
   */
  lastAnswerAt(profileId: string, since = 0): number | undefined {
    // ticket 1864: the chat may have moved: its reply belongs to the account on the turn's usage row, so chats that used this account count too.
    const stamp = `%"profileId":${JSON.stringify(profileId)}%`;
    // Only what was written from `since` on is read, chat by chat through the (session_id, ts) index: a search over every stored message
    // froze the host for seconds on a large store.
    const rows = this.db.prepare(`SELECT m.session_id AS sid, s.profile_id AS now, m.ts AS ts, m.parts AS parts FROM sessions s CROSS JOIN messages m ON m.session_id = s.id
      WHERE s.last_event_at >= @since AND m.ts >= @since
        AND (s.profile_id = @profileId OR s.id IN (SELECT x.session_id FROM sessions y CROSS JOIN messages x ON x.session_id = y.id WHERE y.last_event_at >= @since AND x.ts >= @since AND x.parts LIKE @stamp))
        AND m.role = 'assistant' AND m.parent_tool_use_id IS NULL AND m.parts LIKE '%"type":"text"%'
      ORDER BY m.ts DESC LIMIT @rows`).all({ profileId, stamp, since, rows: ACCOUNTS.usage.answerScanRows }) as Array<{ sid: string; now: string; ts: number; parts: string }>;
    for (const r of rows) {
      let parts: unknown;
      try { parts = JSON.parse(r.parts); } catch { continue; }
      if (isRealReply(parts) && (this.answeredBy(r.sid, r.ts) ?? r.now) === profileId) return r.ts;
    }
    return undefined;
  }

  /** ticket 1864: the account stamped on the usage row of the turn a reply at `ts` belongs to (before the person's next message), if any. */
  private answeredBy(sessionId: string, ts: number): string | undefined {
    const row = this.db.prepare(`SELECT parts FROM messages WHERE session_id = ? AND ts >= ?
      AND (parts LIKE '%"type":"usage"%' OR (role = 'user' AND parent_tool_use_id IS NULL AND parts LIKE '%"type":"text"%'))
      ORDER BY ts ASC, rowid ASC LIMIT 1`).get(sessionId, ts) as { parts: string } | undefined;
    if (!row) return undefined;
    const u = parseColumn<Array<Record<string, unknown>>>(row.parts, [], { table: 'messages', id: sessionId, column: 'parts' }).find((p) => p.type === 'usage');
    return typeof u?.profileId === 'string' ? u.profileId : undefined;
  }

  /** IDX-941: a context reading keeps one row per id and moves to the newest time, so a long chat's history page still holds the latest reading. */
  upsertMessage(m: Message): Message {
    const parts = this.hider.parts(m.parts);
    // Ticket 1909: what was said is stored as said, but its copy in the search index is not.
    const said = m.role === 'system' || m.parentToolUseId ? '' : parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');
    const write = (): MessageRow => this.writeMessage({ ...m, parts });
    const saved = toMessage(said !== '' && hideSecrets(said) !== said ? this.search.hidden(write, { ids: [m.id] }) : write());
    this.noteSummary(saved);
    const busy = this.busyScans.get(saved.sessionId) ?? this.busyReads.get(saved.sessionId)?.scan; // also one still being read: its row may be behind the read already
    if (busy) noteBusy(busy, saved);
    if ((saved.role === 'user' || saved.role === 'assistant') && saved.parts.some((p) => p.type === 'text' && p.text.trim() !== '')) {
      try { this.onChatText?.(saved.sessionId); } catch { /* a listener must not fail the write */ }
    }
    return saved;
  }

  private writeMessage(m: Message): MessageRow {
    this.db.prepare(`INSERT INTO messages (id, session_id, role, parts, ts, checkpoint_id, parent_tool_use_id, delivered) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET role = excluded.role, parts = excluded.parts,
        ts = CASE WHEN excluded.parts LIKE '[{"type":"context"%' THEN excluded.ts ELSE messages.ts END,
        checkpoint_id = COALESCE(excluded.checkpoint_id, messages.checkpoint_id),
        parent_tool_use_id = COALESCE(excluded.parent_tool_use_id, messages.parent_tool_use_id),
        delivered = COALESCE(excluded.delivered, messages.delivered)
      WHERE messages.session_id = excluded.session_id`)
      .run(m.id, m.sessionId, m.role, JSON.stringify(m.parts), m.ts, m.checkpointId ?? null, m.parentToolUseId ?? null, m.delivered ? 1 : null);
    const row = this.db.prepare('SELECT * FROM messages WHERE id = ?').get(m.id) as MessageRow | undefined;
    if (!row || row.session_id !== m.sessionId) throw new Error(`Message id collision: ${m.id}`);
    return row;
  }

  /**
   * Ticket 1869: moves a message the agent refused, or never got, out of the chat and into the outbox, as one write (the outbox row first), so
   * its words are never in neither place. Only the person's own row of this chat; false = left alone. What the agent wrote after it answers
   * something else: the driver asks for this only on a clear "not taken".
   */
  returnMessage(entry: OutboxEntry): boolean {
    const row = this.db.prepare("SELECT ts FROM messages WHERE id = ? AND session_id = ? AND role = 'user'").get(entry.id, entry.sessionId) as { ts: number } | undefined;
    if (!row) return false;
    this.db.exec('BEGIN');
    try {
      this.outboxAdd({ ...entry, createdAt: row.ts }); // ticket 1878: it stays where it was sent
      const gone = this.db.prepare("DELETE FROM messages WHERE id = ? AND session_id = ? AND role = 'user'").run(entry.id, entry.sessionId).changes;
      if (Number(gone) !== 1) { this.db.exec('ROLLBACK'); return false; }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return true;
  }

  /**
   * One history page, oldest first: the `limit` newest messages before the cursor. The cursor is
   * (`beforeTs`, `beforeId`): with an id, messages at exactly `beforeTs` inserted before that message
   * still count, so equal timestamps never skip or repeat across pages. Served by messages_session_ts.
   */
  listMessages(sessionId: string, opts: { beforeTs?: number | undefined; beforeId?: string | undefined; limit: number }): Message[] {
    const before = opts.beforeTs ?? Number.MAX_SAFE_INTEGER;
    const rows = (opts.beforeId === undefined
      ? this.stmt(`SELECT id, session_id, role, parts, ts, checkpoint_id, parent_tool_use_id, delivered FROM (
          SELECT id, session_id, role, parts, ts, checkpoint_id, parent_tool_use_id, delivered, rowid AS seq FROM messages
          WHERE session_id = ? AND ts < ? ORDER BY ts DESC, seq DESC LIMIT ?
        ) ORDER BY ts ASC, seq ASC`).all(sessionId, before, opts.limit)
      : this.stmt(`SELECT id, session_id, role, parts, ts, checkpoint_id, parent_tool_use_id, delivered FROM (
          SELECT id, session_id, role, parts, ts, checkpoint_id, parent_tool_use_id, delivered, rowid AS seq FROM messages
          WHERE session_id = @sid AND (ts < @before OR (ts = @before AND rowid < COALESCE(
            (SELECT rowid FROM messages WHERE id = @id AND session_id = @sid AND ts = @before), -1)))
          ORDER BY ts DESC, seq DESC LIMIT @limit
        ) ORDER BY ts ASC, seq ASC`).all({ sid: sessionId, before, id: opts.beforeId, limit: opts.limit })) as MessageRow[];
    return rows.map(toMessage);
  }

  /** IDX-702: what the label rules read: the first `first` messages and the newest `last`, oldest first, each once. Bounded, so a huge chat costs the same as a big one. */
  /** IDX-1132: the newest main-chat turns after the last smart update, oldest first, capped. Helpers' rows are not the chat's own talk. */
  messagesSince(sessionId: string, afterTs: number): Message[] {
    const rows = this.stmt(`SELECT id, session_id, role, parts, ts, checkpoint_id, parent_tool_use_id, delivered FROM messages
      WHERE session_id = ? AND ts > ? AND parent_tool_use_id IS NULL AND role IN ('user', 'assistant') ORDER BY ts DESC, rowid DESC LIMIT ?`).all(sessionId, afterTs, SMART_TITLES.maxNewTurns) as MessageRow[];
    return rows.reverse().map(toMessage);
  }

  messagesForLabels(sessionId: string, first: number, last: number): Message[] {
    const head = this.stmt('SELECT id, session_id, role, parts, ts, checkpoint_id, parent_tool_use_id, delivered FROM messages WHERE session_id = ? ORDER BY ts ASC, rowid ASC LIMIT ?').all(sessionId, first) as MessageRow[];
    const tail = this.listMessages(sessionId, { limit: last });
    const seen = new Set<string>();
    return [...head.map(toMessage), ...tail].filter((m) => !seen.has(m.id) && !!seen.add(m.id)).sort((a, b) => a.ts - b.ts);
  }

  /**
   * Full-text search (audit Later): user/assistant messages whose text parts contain `query` (case-insensitive for
   * ASCII, LIKE wildcards literal), in sessions and projects that are not archived, newest first, one hit per message.
   */
  searchMessages(query: string, opts: { limit: number; radius: number; sessionId?: string | undefined }): SessionSearchHit[] {
    const pattern = `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rows = this.stmt(`SELECT m.id, m.session_id, m.role, m.ts, m.parts, s.project_id, s.kind FROM messages m
      JOIN sessions s ON s.id = m.session_id JOIN projects p ON p.id = s.project_id
      WHERE ${opts.sessionId === undefined ? 's.archived = 0 AND p.archived = 0' : 'm.session_id = @sid'} AND m.role IN ('user', 'assistant') AND m.parent_tool_use_id IS NULL
        AND EXISTS (SELECT 1 FROM json_each(m.parts) j WHERE j.value ->> '$.type' = 'text' AND j.value ->> '$.text' LIKE @pattern ESCAPE '\\')
      ORDER BY m.ts DESC, m.rowid DESC LIMIT @limit`).all({ pattern, limit: opts.limit, ...(opts.sessionId === undefined ? {} : { sid: opts.sessionId }) }) as Array<Omit<MessageRow, 'checkpoint_id'> & { project_id: string; kind: SessionKind }>;
    const needle = query.toLowerCase();
    return rows.flatMap((r) => {
      for (const part of validParts(r.parts)) { // IDX-550: a message with unreadable parts is skipped, not a failed search
        if (part.type !== 'text') continue;
        const at = part.text.toLowerCase().indexOf(needle);
        if (at < 0) continue;
        const start = Math.max(0, at - opts.radius);
        const end = Math.min(part.text.length, at + query.length + opts.radius);
        const lead = start > 0 ? '…' : '';
        const snippet = `${lead}${part.text.slice(start, end)}${end < part.text.length ? '…' : ''}`.replace(/\s/g, ' ');
        return [{ sessionId: r.session_id, projectId: r.project_id, messageId: r.id, role: r.role, ts: r.ts, snippet, matchStart: lead.length + at - start, matchLength: query.length, matches: [[lead.length + at - start, query.length]], cli: r.kind }];
      }
      return [];
    });
  }

  /**
   * ticket 2004: occurrences of `query` in each message of one chat, oldest first: what was said, what a step was asked and what it
   * printed. A helper's own rows are not the thread. Reads stored rows only, never the search index (which holds no tool output).
   */
  findInSession(sessionId: string, query: string): Array<{ messageId: string; ts: number; n: number }> {
    const needle = query.toLowerCase();
    // The stored JSON is narrowed first; SQLite folds only ASCII case, so other words read every row of the chat.
    const ascii = /^[\x20-\x7e]*$/.test(query);
    const pattern = `%${JSON.stringify(query).slice(1, -1).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rows = this.stmt(`SELECT id, parts, ts FROM messages WHERE session_id = @sid AND parent_tool_use_id IS NULL
      ${ascii ? "AND parts LIKE @pattern ESCAPE '\\'" : ''} ORDER BY ts ASC, rowid ASC`).all(ascii ? { sid: sessionId, pattern } : { sid: sessionId }) as Array<{ id: string; parts: string; ts: number }>;
    const count = (text: unknown): number => {
      if (typeof text === 'string') {
        const hay = text.toLowerCase();
        let n = 0;
        for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + needle.length)) n += 1;
        return n;
      }
      return text && typeof text === 'object' ? Object.values(text).reduce<number>((sum, v) => sum + count(v), 0) : 0;
    };
    return rows.flatMap((r) => {
      const n = validParts(r.parts).reduce((sum, p) => sum + (p.type === 'text' ? count(p.text) : p.type === 'tool_use' ? count(p.input)
        : p.type === 'tool_result' ? count(p.output) : p.type === 'notice' ? count(p.title) + count(p.detail) : 0), 0);
      return n > 0 ? [{ messageId: r.id, ts: r.ts, n }] : [];
    });
  }

  /**
   * IDX-350: the project's earlier prompts, newest first and distinct, across all its chats (archived ones too: a prompt
   * you typed is yours). Text parts only; the CLI's own wrappers (`<command-name>`, `<local-command-stdout>`, system
   * reminders) and empty rows are not prompts. `scanRows` bounds the work on a huge project.
   * ticket 1936: asked on every chat switch, so a project is read once; later asks look only at rows added since.
   * ticket 1989: that first read is walked in small pages (`prompt-history.ts`); asks that arrive meanwhile share it.
   */
  async promptHistory(projectId: string, limit: number): Promise<string[]> {
    let have = this.prompts.get(projectId);
    if (have?.limit !== limit) {
      const key = `${limit} ${projectId}`;
      let read = this.promptReads.get(key);
      if (!read) {
        read = this.firstPrompts(projectId, limit).finally(() => this.promptReads.delete(key));
        this.promptReads.set(key, read);
      }
      have = await read;
      const kept = this.prompts.get(projectId);
      if (kept?.limit === limit) have = kept;
    }
    const top = this.topRow();
    if (have.upTo >= top) return have.list;
    // CROSS JOIN: walk the new rows by rowid, never the project's whole history.
    const rows = this.stmt(`SELECT m.parts FROM messages m CROSS JOIN sessions s ON s.id = m.session_id
      WHERE m.rowid > @upTo AND s.project_id = @projectId AND ((m.role = 'user' AND m.parent_tool_use_id IS NULL) OR m.id LIKE 'shell:%')
      ORDER BY m.ts DESC, m.rowid DESC LIMIT @scan`).all({ projectId, scan: PROMPT_HISTORY.scanRows, upTo: have.upTo }) as Array<{ parts: string }>;
    const added = new Set<string>();
    for (const r of rows) {
      const text = promptText(r.parts);
      if (text !== null) added.add(text);
      if (added.size >= limit) break;
    }
    const list = [...added, ...have.list.filter((t) => !added.has(t))].slice(0, limit);
    this.prompts.set(projectId, { upTo: top, limit, list });
    return list;
  }

  private async firstPrompts(projectId: string, limit: number): Promise<{ upTo: number; limit: number; list: string[] }> {
    const upTo = this.topRow();
    const found = new Set<string>();
    await walkPromptRows((sql) => this.stmt(sql), projectId, upTo, (parts) => {
      const text = promptText(parts);
      if (text !== null) found.add(text);
      return found.size < limit;
    });
    const read = { upTo, limit, list: [...found] };
    this.prompts.set(projectId, read);
    return read;
  }

  /** Prepared statements are compiled once per SQL text (better-sqlite3 statements are reusable). */
  private readonly statements = new Map<string, Database.Statement>();
  private stmt(sql: string): Database.Statement {
    let st = this.statements.get(sql);
    if (!st) { st = this.db.prepare(sql); this.statements.set(sql, st); }
    return st;
  }

  /** True once the session has been prompted (the provider then has a transcript to resume). */
  hasMessage(id: string): boolean {
    return this.stmt('SELECT 1 FROM messages WHERE id = ?').get(id) !== undefined;
  }

  /** IDX-77: user turns the chat shows (aligns a store that IDX holds no mark for). */
  countUserMessages(sessionId: string): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE session_id = ? AND role = 'user'").get(sessionId) as { n: number }).n;
  }

  /**
   * ticket 176: ids of chat-view sessions that never got a message and have sat idle since before `idleBefore`: no
   * message of any role, not pinned or archived, not working, no terminal handoff, and not named anywhere in a
   * window's layout: neither a terminal tab (a Claude terminal chat has no messages until its CLI writes some) nor the chat
   * in front or popped out (IDX-191: someone may be typing the first message into it).
   */
  emptyChatIds(idleBefore: number): string[] {
    const rows = this.db.prepare(`
      SELECT s.id FROM sessions s
      WHERE s.archived = 0 AND s.pinned = 0 AND s.kind != 'shell' AND s.handoff IS NULL AND s.status NOT IN ('working', 'needs_you')
        AND s.last_event_at < ? AND s.updated_at < ?
        AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.session_id = s.id)
        AND NOT EXISTS (SELECT 1 FROM windows w WHERE instr(w.layout, '"' || s.id || '"') > 0)`)
      .all(idleBefore, idleBefore) as Array<{ id: string }>;
    return rows.map((r) => r.id);
  }

  /** ticket 187: the newest turn usage of a chat (its real and requested model, account), the baseline of "Switched to …". */
  lastUsage(sessionId: string): { ts: number; model?: string; requestedModel?: string; profileId?: string } | undefined {
    const rows = this.db.prepare(`SELECT ts, parts FROM messages WHERE session_id = ? AND parts LIKE '%"type":"usage"%' ORDER BY ts DESC, rowid DESC LIMIT 3`).all(sessionId) as Array<{ ts: number; parts: string }>;
    for (const r of rows) {
      const u = (parseColumn<Array<Record<string, unknown>>>(r.parts, [], { table: 'messages', id: String(r.ts), column: 'parts' })).find((p) => p.type === 'usage');
      if (!u) continue;
      return { ts: r.ts, ...(typeof u.model === 'string' ? { model: u.model } : {}), ...(typeof u.requestedModel === 'string' ? { requestedModel: u.requestedModel } : {}), ...(typeof u.profileId === 'string' ? { profileId: u.profileId } : {}) };
    }
    return undefined;
  }

  /**
   * IDX-1736: true when a reply of this chat was made under another account than `profileId` (the person moved the chat; IDX never moves
   * one by itself). Read from the stored usage parts (`profileId`, ticket 187); a reply with no account recorded does not count.
   */
  repliedUnderOtherAccount(sessionId: string, profileId: string): boolean {
    const rows = this.db.prepare(`SELECT ts, parts FROM messages WHERE session_id = ? AND parts LIKE '%"type":"usage"%' AND parts LIKE '%"profileId":%'`).all(sessionId) as Array<{ ts: number; parts: string }>;
    for (const r of rows) {
      const u = (parseColumn<Array<Record<string, unknown>>>(r.parts, [], { table: 'messages', id: String(r.ts), column: 'parts' })).find((p) => p.type === 'usage');
      if (typeof u?.profileId === 'string' && u.profileId !== profileId) return true;
    }
    return false;
  }

  /** ticket 1865: the newest stored row (0 = none). Rows written later have a higher number, whatever the clock says. */
  lastMessageRow(sessionId: string): number {
    return (this.db.prepare('SELECT COALESCE(MAX(rowid), 0) AS n FROM messages WHERE session_id = ?').get(sessionId) as { n: number }).n;
  }

  /** ticket 1865: true when the agent has given a real reply in this chat (main thread) in a row after `row`. A sign-in refusal is not a reply. */
  repliedAfter(sessionId: string, row: number): boolean {
    const rows = this.db.prepare(`SELECT parts FROM messages WHERE session_id = ? AND rowid > ? AND role = 'assistant' AND parent_tool_use_id IS NULL AND parts LIKE '%"type":"text"%'`).all(sessionId, row) as Array<{ parts: string }>;
    return rows.some((r) => {
      const parts = validParts(r.parts);
      return isRealReply(parts) && !parts.some((p) => p.type === 'text' && SIGN_IN_SWITCH.refused.test(p.text));
    });
  }

  /** IDX-1519: the running `total_cost_usd` the CLI reported at this chat's newest turn (forks carry the copied history's), or undefined when none was stored. */
  lastTotalCost(sessionId: string): number | undefined {
    const rows = this.db.prepare(`SELECT parts FROM messages WHERE session_id = ? AND parts LIKE '%"type":"usage"%' ORDER BY ts DESC, rowid DESC LIMIT 5`).all(sessionId) as Array<{ parts: string }>;
    for (const r of rows) {
      const u = (parseColumn<Array<Record<string, unknown>>>(r.parts, [], { table: 'messages', id: sessionId, column: 'parts' })).find((p) => p.type === 'usage');
      if (typeof u?.totalCostUsd === 'number' && Number.isFinite(u.totalCostUsd) && u.totalCostUsd > 0) return u.totalCostUsd;
    }
    return undefined;
  }

  // ---- IDX-199 outbox: messages typed while a turn runs, until the agent has read them ----

  outboxAdd(row: OutboxEntry): void {
    this.db.prepare(`INSERT OR REPLACE INTO outbox (id, session_id, text, images, delivery, held_by, state, reason, created_at, client_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, (SELECT client_id FROM sent_ids WHERE message_id = ? LIMIT 1)))`).run(row.id, row.sessionId, row.text, JSON.stringify(row.images), row.delivery, row.heldBy, row.state, row.reason ?? null, row.createdAt, row.clientId ?? null, row.id);
  }

  outboxGet(id: string): OutboxEntry | undefined {
    const r = this.db.prepare('SELECT * FROM outbox WHERE id = ?').get(id) as OutboxRow | undefined;
    return r ? outboxEntry(r) : undefined;
  }

  outboxRemove(id: string): boolean {
    return this.db.prepare('DELETE FROM outbox WHERE id = ?').run(id).changes > 0;
  }

  /** Messages still waiting for a chat, oldest first (`heldBy` limits it to one holder). */
  outboxQueued(sessionId: string, heldBy?: 'cli' | 'host'): OutboxEntry[] {
    const rows = (heldBy === undefined
      ? this.db.prepare("SELECT * FROM outbox WHERE session_id = ? AND state = 'queued' ORDER BY created_at, rowid").all(sessionId)
      : this.db.prepare("SELECT * FROM outbox WHERE session_id = ? AND state = 'queued' AND held_by = ? ORDER BY created_at, rowid").all(sessionId, heldBy)) as OutboxRow[];
    return rows.map(outboxEntry);
  }

  /** ticket 340: give queued entries the order `ids` (oldest first) by rewriting their times from `from` upward. */
  outboxReorder(ids: readonly string[], from: number): void {
    const set = this.db.prepare("UPDATE outbox SET created_at = ? WHERE id = ? AND state = 'queued'");
    this.db.exec('BEGIN');
    try { ids.forEach((id, i) => set.run(from + i, id)); this.db.exec('COMMIT'); } catch (err) { this.db.exec('ROLLBACK'); throw err; }
  }

  /** ticket 1878: the messages paused in a chat, oldest first. */
  outboxPaused(sessionId: string): OutboxEntry[] {
    return (this.db.prepare("SELECT * FROM outbox WHERE session_id = ? AND state = 'returned' ORDER BY created_at, rowid").all(sessionId) as OutboxRow[]).map(outboxEntry);
  }

  /**
   * ticket 1959: how many messages wait for the person because they did not go. Not the ones they stopped or moved to a terminal
   * themselves, not the ones a limit wait sends by itself, and none older than `since`.
   */
  outboxUnsent(sessionId: string, since: number): number {
    const count = this.db.prepare(`SELECT COUNT(*) AS n FROM outbox o WHERE o.session_id = ? AND o.state = 'returned' AND o.created_at >= ?
      AND COALESCE(o.reason, '') NOT IN (?, ?)
      AND NOT (COALESCE(o.reason, '') = ? AND EXISTS (SELECT 1 FROM limit_resumes l WHERE l.session_id = o.session_id AND l.state IN ('waiting', 'sent')))`);
    const { stopped, terminal, limit } = SENDING.returned;
    return (count.get(sessionId, since, stopped, terminal, limit) as { n: number }).n;
  }

  /** ticket 1878: every chat's paused rows with this reason (the limit rows are shown again when a reset is set or cancelled). */
  outboxPausedBy(reason: string): OutboxEntry[] {
    return (this.db.prepare("SELECT * FROM outbox WHERE state = 'returned' AND reason = ? ORDER BY created_at, rowid").all(reason) as OutboxRow[]).map(outboxEntry);
  }

  /** ticket 1878: a row from before messages had ids gets one, so Resume can never send it twice. */
  outboxName(id: string, clientId: string): void {
    this.db.prepare('UPDATE outbox SET client_id = ? WHERE id = ? AND client_id IS NULL').run(clientId, id);
  }

  /** The agent never read it: keep it, marked returned (paused) with the reason. */
  outboxReturn(id: string, reason: string): OutboxEntry | undefined {
    const info = this.db.prepare("UPDATE outbox SET state = 'returned', reason = ? WHERE id = ? AND state IN ('queued','handed')").run(reason, id);
    return info.changes > 0 ? this.outboxGet(id) : undefined;
  }

  /** Startup: nothing runs yet, so whatever was waiting never arrived. Returns the chats that have something to hand back. */
  outboxReturnAll(reason: string, keep: ReadonlySet<string> = new Set()): void {
    if (keep.size === 0) { this.db.prepare("UPDATE outbox SET state = 'returned', reason = ? WHERE state = 'queued'").run(reason); return; }
    const ids = [...keep];
    this.db.prepare(`UPDATE outbox SET state = 'returned', reason = ? WHERE state = 'queued' AND session_id NOT IN (${ids.map(() => '?').join(',')})`).run(reason, ...ids);
    // Ticket 1382: what a chat that may carry on had queued stays queued. The agent's own queue died with it, so IDX holds those now (in order).
    // Review K-6: one the agent held may already have been read by it; it is marked and checked against the agent's own transcript first.
    this.db.prepare(`UPDATE outbox SET held_by = 'host', delivery = 'queue', reason = CASE WHEN held_by = 'cli' THEN ? ELSE reason END WHERE state = 'queued' AND session_id IN (${ids.map(() => '?').join(',')})`).run(RESTART_RESUME.agentQueueMark, ...ids);
  }

  /** Ticket 1382: chats with a message still queued. */
  outboxSessions(): string[] {
    return (this.db.prepare("SELECT DISTINCT session_id FROM outbox WHERE state = 'queued'").all() as Array<{ session_id: string }>).map((r) => r.session_id);
  }

  /** IDX-662: the chat's turn summaries (system rows with a `worked` or `usage` part, main thread only), oldest first. Reads the whole chat. */
  turnSummaries(sessionId: string): Array<{ ts: number; parts: Part[] }> {
    const chats = summariesOf(this.db);
    let held = chats.get(sessionId);
    if (!held) {
      const rows = this.stmt(`${TURN_SUMMARIES} ORDER BY ts ASC, rowid ASC`).all(sessionId) as Array<{ id: string; ts: number; parts: string }>;
      held = rows.map((r) => ({ id: r.id, ts: r.ts, parts: validParts(r.parts) }));
      chats.set(sessionId, held);
    }
    return [...held];
  }

  /** Keeps a chat's read summaries true after a write: a new newest one is added, a changed one drops them (read again when asked). */
  private noteSummary(m: Message): void {
    const held = summariesOf(this.db).get(m.sessionId);
    if (!held) return;
    const summary = m.role === 'system' && !m.parentToolUseId && m.parts.some((p) => p.type === 'worked' || p.type === 'usage');
    const known = held.some((r) => r.id === m.id);
    if (!known && !summary) return;
    if (!known && m.ts >= (held.at(-1)?.ts ?? 0)) held.push({ id: m.id, ts: m.ts, parts: m.parts });
    else forgetTurnSummaries(this.db, m.sessionId);
  }

  /**
   * IDX-1900: the turn summaries stored after the newest user message (what was measured since the person last wrote); undefined when the
   * chat has no user message. Asked on every send, so it reads only the rows after that message, never the whole chat.
   */
  turnSummariesSinceUser(sessionId: string): Array<{ ts: number; parts: Part[] }> | undefined {
    const last = this.stmt("SELECT MAX(ts) AS ts FROM messages WHERE session_id = ? AND role = 'user'").get(sessionId) as { ts: number | null } | undefined;
    if (last?.ts === null || last?.ts === undefined) return undefined;
    const rows = this.stmt(`${TURN_SUMMARIES} AND ts > ? ORDER BY ts ASC, rowid ASC`).all(sessionId, last.ts) as Array<{ ts: number; parts: string }>;
    return rows.map((r) => ({ ts: r.ts, parts: validParts(r.parts) }));
  }

  /**
   * IDX-1900: the message of this role closest in time to `ts` (the earlier one on a tie): the nearest before and the nearest after, both
   * from the time index. Sorting the chat by distance read all of it, once per search hit.
   */
  nearestMessageId(sessionId: string, role: Role, ts: number): string | undefined {
    type Near = { id: string; ts: number } | undefined;
    const before = this.stmt('SELECT id, ts FROM messages WHERE session_id = ? AND role = ? AND ts <= ? ORDER BY ts DESC, rowid ASC LIMIT 1').get(sessionId, role, ts) as Near;
    const after = this.stmt('SELECT id, ts FROM messages WHERE session_id = ? AND role = ? AND ts > ? ORDER BY ts ASC, rowid ASC LIMIT 1').get(sessionId, role, ts) as Near;
    if (!before || !after) return (before ?? after)?.id;
    return after.ts - ts < ts - before.ts ? after.id : before.id;
  }

  /** ticket 1936: the chat's own user rows, oldest first: turn numbers without parsing every row of a long chat (and right past 20,000 rows). */
  userRows(sessionId: string): Message[] {
    const rows = this.stmt(`SELECT id, session_id, role, parts, ts, checkpoint_id, parent_tool_use_id, delivered FROM messages
      WHERE session_id = ? AND role = 'user' AND parent_tool_use_id IS NULL ORDER BY ts ASC, rowid ASC`).all(sessionId) as MessageRow[];
    return rows.map(toMessage);
  }

  /** IDX-1166: the chat's messages that carry a `files_changed` part (the turn summaries the review reads), oldest first. */
  filesChangedMessages(sessionId: string): Message[] {
    const rows = this.db.prepare(`SELECT * FROM messages WHERE session_id = ? AND role = 'system' AND parts LIKE '%"type":"files_changed"%' ORDER BY ts ASC, rowid ASC`).all(sessionId) as MessageRow[];
    return rows.map(toMessage);
  }

  hasUserMessage(sessionId: string): boolean {
    return this.db.prepare("SELECT 1 FROM messages WHERE session_id = ? AND role = 'user' LIMIT 1").get(sessionId) !== undefined;
  }

  /**
   * IDX-62: task rows still marked running whose CLI process is gone (the host quit or crashed mid-task) are marked
   * stopped, so no chat shows a phantom "Running". Returns the rewritten messages. `sessionId` limits it to one chat.
   * IDX-1900: every chat at once runs at each start, so the ids come from the primary-key index first and only task rows are read. For one chat
   * the busy scan already knows which tasks run, when it has read that chat.
   */
  /**
   * ticket 1905: the same at a start, for the rows stored since the last start only (every older one was settled then; `sweepOldTasks` looks at those again
   * later, off the start path). Reading every task row ever stored held each start for a second on a large history.
   */
  stopStaleTasksAtStart(reason: string, now: number): Message[] {
    const top = this.topRow();
    const saved = Number(this.ledgerGet(TASK_ENDS.settledRowKey) ?? 0);
    if (!(saved > 0 && saved <= top)) { const all = this.stopStaleTasks(reason, now); this.ledgerSet(TASK_ENDS.settledRowKey, String(top)); return all; }
    const out = this.stopTasksIn(saved, top, reason, now);
    this.ledgerSet(TASK_ENDS.settledRowKey, String(top));
    return out;
  }

  /** Task rows stored in (from, to] still marked running, stopped; `skip` = chats that run now. */
  stopTasksIn(from: number, to: number, reason: string, now: number, skip: (sessionId: string) => boolean = () => false): Message[] {
    const rows = this.db.prepare(`SELECT * FROM messages WHERE rowid > ? AND rowid <= ? AND (id LIKE 'task:%' OR id LIKE '%:task:%') AND parts LIKE '%"status":"running"%' ORDER BY rowid`).all(from, to) as MessageRow[];
    return rows.map(toMessage).filter((m) => !skip(m.sessionId)).map((m) => this.upsertMessage({ ...m, parts: m.parts.map((p) => (p.type === 'task' && p.status === 'running' ? { ...p, status: 'stopped' as const, endedAt: now, error: reason } : p)) }));
  }

  stopStaleTasks(reason: string, now: number, sessionId?: string): Message[] {
    const known = sessionId !== undefined && this.busyScans.has(sessionId) ? [...this.busyScanOf(sessionId).running] : null;
    const rows = (sessionId === undefined
      ? this.db.prepare(`SELECT * FROM messages WHERE id IN (SELECT id FROM messages WHERE id LIKE 'task:%' OR id LIKE '%:task:%') AND parts LIKE '%"status":"running"%' ORDER BY rowid`).all()
      : known !== null ? this.db.prepare('SELECT * FROM messages WHERE id IN (SELECT value FROM json_each(?)) AND +session_id = ? ORDER BY ts, rowid').all(JSON.stringify(known), sessionId)
      : this.db.prepare(`SELECT * FROM messages WHERE session_id = ? AND (id LIKE 'task:%' OR id LIKE '%:task:%') AND parts LIKE '%"status":"running"%'`).all(sessionId)) as MessageRow[];
    const out: Message[] = [];
    for (const row of rows) {
      const m = toMessage(row);
      const parts = m.parts.map((p) => (p.type === 'task' && p.status === 'running' ? { ...p, status: 'stopped' as const, endedAt: now, error: reason } : p));
      out.push(this.upsertMessage({ ...m, parts }));
    }
    return out;
  }

  /**
   * IDX-1866: a copied row (`<chat>:job:…`, `<chat>:shell:…`, `<chat>:task:…`) has no process of its own, so one still marked running
   * is stopped. With `sessionId` (a fresh fork, all copies) every such row of that chat; without, every copied job and `!` row anywhere
   * (copied task rows are already covered by `stopStaleTasks`). The ids come from the primary-key index, so no message text is scanned
   * for other rows.
   */
  settleCopiedRuns(reason: string, now: number, sessionId?: string): Message[] {
    const rows = (sessionId === undefined
      ? this.db.prepare(`SELECT * FROM messages WHERE id IN (SELECT id FROM messages WHERE id LIKE '%:job:%' OR id LIKE '%:shell:%') AND parts LIKE '%"status":"running"%'`).all()
      : this.db.prepare(`SELECT * FROM messages WHERE session_id = ? AND (id LIKE '%:job:%' OR id LIKE '%:shell:%' OR id LIKE '%:task:%') AND parts LIKE '%"status":"running"%'`).all(sessionId)) as MessageRow[];
    return rows.map(toMessage).flatMap((m) => {
      if (!m.parts.some((p) => (p.type === 'task' || p.type === 'shell') && p.status === 'running')) return [];
      const parts = m.parts.map((p) => {
        if (p.type === 'task' && p.status === 'running') return { ...p, status: 'stopped' as const, endedAt: now, error: reason };
        if (p.type === 'shell' && p.status === 'running') return { ...p, status: 'stopped' as const, endedAt: now, durationMs: Math.max(0, now - p.startedAt), exitCode: null, error: reason };
        return p;
      });
      return [this.upsertMessage({ ...m, parts })];
    });
  }

  /** IDX-398: detached job rows (`job:…`) still marked running, every chat. IDX-1900: an id range, `LIKE` reads every message. */
  runningJobMessages(): Message[] {
    return (this.db.prepare(`SELECT * FROM messages WHERE id >= 'job:' AND id < 'job;' AND parts LIKE '%"status":"running"%' ORDER BY rowid`).all() as MessageRow[]).map(toMessage);
  }

  /**
   * IDX-357: `!` command rows (ids `shell:…`) of a chat that are finished and not yet given to the agent, oldest first.
   * A row still running waits: it is read with a later message. IDX-1900: found by an id range (`LIKE` cannot use the id index), and the `+`
   * keeps SQLite off the chat's own index: either one alone still reads the whole chat on every send.
   */
  pendingShellRuns(sessionId: string): Message[] {
    const rows = this.db.prepare(`SELECT * FROM messages WHERE id >= 'shell:' AND id < 'shell;' AND +session_id = ? AND parts LIKE '%"context":"pending"%' ORDER BY ts, rowid`).all(sessionId) as MessageRow[];
    return rows.map(toMessage).filter((m) => m.parts.some((p) => p.type === 'shell' && p.status !== 'running' && p.context === 'pending'));
  }

  /** IDX-357: `!` rows still marked running when no process of this host can be running them (the host quit or crashed): stopped. */
  stopStaleShellRuns(reason: string, now: number): Message[] {
    const rows = this.db.prepare(`SELECT * FROM messages WHERE id >= 'shell:' AND id < 'shell;' AND parts LIKE '%"status":"running"%' ORDER BY rowid`).all() as MessageRow[];
    return rows.map(toMessage).flatMap((m) => {
      if (!m.parts.some((p) => p.type === 'shell' && p.status === 'running')) return [];
      const parts = m.parts.map((p) => (p.type === 'shell' && p.status === 'running'
        ? { ...p, status: 'stopped' as const, endedAt: now, durationMs: Math.max(0, now - p.startedAt), exitCode: null, error: reason } : p));
      return [this.upsertMessage({ ...m, parts })];
    });
  }

  /** Attaches a rewind checkpoint to a message; undefined when the message is unknown. */
  setCheckpoint(messageId: string, checkpointId: string): Message | undefined {
    this.db.prepare('UPDATE messages SET checkpoint_id = ? WHERE id = ?').run(checkpointId, messageId);
    const row = this.db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId) as MessageRow | undefined;
    return row ? toMessage(row) : undefined;
  }

  /** Copies history into a fork with ids `${to}:${old}`. Checkpoints belong to the source and are not copied. */
  /** `beforeMessageId` (IDX-77): only the rows stored before that one (a chat's own branch, above a terminal's). */
  copyMessages(fromSessionId: string, toSessionId: string, beforeMessageId?: string): void {
    this.busyScans.delete(toSessionId);
    this.busyReads.delete(toSessionId);
    forgetTurnSummaries(this.db, toSessionId);
    this.search.hidden(() => { this.copyRows(fromSessionId, toSessionId, beforeMessageId); }, { sessionId: toSessionId });
  }

  private copyRows(fromSessionId: string, toSessionId: string, beforeMessageId: string | undefined): void {
    if (beforeMessageId === undefined) {
      this.db.prepare(`INSERT INTO messages (id, session_id, role, parts, ts, parent_tool_use_id)
        SELECT ? || ':' || id, ?, role, parts, ts, parent_tool_use_id FROM messages WHERE session_id = ? ORDER BY ts, rowid`)
        .run(toSessionId, toSessionId, fromSessionId);
      return;
    }
    this.db.prepare(`INSERT INTO messages (id, session_id, role, parts, ts, parent_tool_use_id)
      SELECT ? || ':' || id, ?, role, parts, ts, parent_tool_use_id FROM messages
      WHERE session_id = ? AND rowid < (SELECT rowid FROM messages WHERE id = ? AND session_id = ?) ORDER BY ts, rowid`)
      .run(toSessionId, toSessionId, fromSessionId, beforeMessageId, fromSessionId);
  }

  getMessage(id: string): Message | undefined {
    const row = this.db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as MessageRow | undefined;
    return row ? toMessage(row) : undefined;
  }

  insertPermission(asked: Permission): void {
    const p = hidePermission(asked, asked.resolvedAs === undefined);
    const meta = permissionMeta(p);
    this.db.prepare('INSERT INTO permissions (id, session_id, tool, input, suggestions, resolved_as, ts, meta) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(
        p.id, p.sessionId, p.tool, JSON.stringify(p.input ?? null), p.suggestions === undefined ? null : JSON.stringify(p.suggestions),
        p.resolvedAs ?? null, p.ts, meta === null ? null : JSON.stringify(meta),
      );
  }

  /** IDX-1002: the CLI sent the real arguments after the card was stored. The id stays; the input is replaced. */
  replacePermissionInput(id: string, input: unknown): Permission {
    const p = this.getPermission(id);
    if (!p) throw new Error(`Unknown permission ${id}`);
    const next = hidePermission({ ...p, input }, p.resolvedAs === undefined).input;
    this.db.prepare('UPDATE permissions SET input = ? WHERE id = ?').run(JSON.stringify(next ?? null), id);
    return { ...p, input: next };
  }

  getPermission(id: string): Permission | undefined {
    const row = this.db.prepare('SELECT * FROM permissions WHERE id = ?').get(id) as PermissionRow | undefined;
    return row ? toPermission(row) : undefined;
  }

  resolvePermission(id: string, resolution: PermissionResolution): Permission {
    this.db.prepare('UPDATE permissions SET resolved_as = ? WHERE id = ?').run(resolution, id);
    const p = this.getPermission(id);
    if (!p) throw new Error(`Unknown permission ${id}`);
    // Ticket 1909: answered, so it is a record now and nothing has to stay visible for a decision.
    const record = hidePermission(p, false);
    if (record === p) return p;
    const meta = permissionMeta(record);
    this.db.prepare('UPDATE permissions SET input = ?, suggestions = ?, meta = ? WHERE id = ?').run(
      JSON.stringify(record.input ?? null), record.suggestions === undefined ? null : JSON.stringify(record.suggestions), meta === null ? null : JSON.stringify(meta), id);
    return record;
  }

  /** IDX-157: a task row (subagent, background shell) of this chat is still running (its CLI must not be stopped). */
  hasRunningTasks(sessionId: string): boolean { return this.busyScanOf(sessionId).running.size > 0; }

  /**
   * IDX-1896: what the "is this chat busy" checks need from a chat's history (scheduling calls, their results, running task rows). The history
   * is read once per chat; after that every write keeps it current (`noteBusy`) and a read looks only at rows added since. The ticket 1851
   * version was thrown away on every new row, so a busy chat of 95,000 messages was read again and again and froze the engine for seconds.
   */
  private readonly busyScans = new Map<string, BusyScan>();
  private readonly prompts = new Map<string, { upTo: number; limit: number; list: string[] }>();
  private readonly promptReads = new Map<string, Promise<{ upTo: number; limit: number; list: string[] }>>();

  private busyScanOf(sessionId: string): BusyScan {
    const top = this.topRow();
    const have = this.busyScans.get(sessionId);
    if (have) {
      // Rows another writer added. Read by rowid (`+` keeps SQLite off the chat's index): only the newest rows are touched.
      if (top > have.upTo) {
        for (const row of this.stmt(`SELECT ${BUSY_COLS} FROM messages WHERE rowid > ? AND +session_id = ? ORDER BY rowid`).all(have.upTo, sessionId) as MessageRow[]) noteBusy(have, toMessage(row));
        have.upTo = top;
      }
      return have;
    }
    const scan: BusyScan = { upTo: top, calls: new Map(), callIds: new Set(), results: new Map(), running: new Set() };
    const calls = this.stmt(`SELECT ${BUSY_COLS} FROM messages WHERE session_id = ? AND (${SCHEDULE_TOOLS.map(() => 'parts LIKE ?').join(' OR ')}) ORDER BY ts ASC, rowid ASC`)
      .all(sessionId, ...SCHEDULE_TOOLS.map((n) => `%"name":"${n}"%`)) as MessageRow[];
    for (const row of calls) noteBusy(scan, toMessage(row));
    if (scan.callIds.size > 0) {
      const ids = [...scan.callIds];
      const results = this.db.prepare(`SELECT ${BUSY_COLS} FROM messages WHERE session_id = ? AND parts LIKE '%"type":"tool_result"%' AND (${ids.map(() => 'parts LIKE ?').join(' OR ')}) ORDER BY ts ASC, rowid ASC`)
        .all(sessionId, ...ids.map((i) => `%"id":${JSON.stringify(i)}%`)) as MessageRow[];
      for (const row of results) noteBusy(scan, toMessage(row));
    }
    const running = this.stmt(`SELECT id FROM messages WHERE session_id = ? AND (id LIKE 'task:%' OR id LIKE '%:task:%') AND parts LIKE '%"status":"running"%'`).all(sessionId) as { id: string }[];
    for (const row of running) scan.running.add(row.id);
    this.busyScans.set(sessionId, scan);
    return scan;
  }

  /** IDX-1900: the big chats whose history is being read in the background, in the order they were asked for; the first one is under way. */
  private readonly busyReads = new Map<string, BusyRead>();
  private readonly busyReadFailed = new Set<string>();
  private busyTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * IDX-1900: whether the busy checks can answer for this chat now without holding the engine. The first read of a chat of 95,000 messages takes
   * over half a second, and after a start every running chat needs one: a big chat is read in slices in the background instead, and this says false
   * until that is done (the caller then counts the chat as busy). A small chat is always ready: the check itself reads it.
   */
  busyReady(sessionId: string): boolean {
    if (this.busyScans.has(sessionId) || this.busyReadFailed.has(sessionId)) return true;
    if (this.busyReads.has(sessionId)) return false;
    if (this.stmt('SELECT 1 FROM messages WHERE session_id = ? LIMIT 1 OFFSET ?').get(sessionId, CHAT_PROCESSES.historyRead.inlineRows) === undefined) return true;
    this.busyReads.set(sessionId, { scan: { upTo: this.topRow(), calls: new Map(), callIds: new Set(), results: new Map(), running: new Set() }, results: false, ts: Number.MIN_SAFE_INTEGER, row: 0 });
    this.armBusyRead();
    return false;
  }

  private armBusyRead(): void {
    if (this.busyTimer) return;
    this.busyTimer = setTimeout(() => {
      this.busyTimer = null;
      if (!this.db.open) { this.busyReads.clear(); return; }
      const next = this.busyReads.entries().next().value;
      if (!next) return;
      const [id, read] = next;
      try {
        // A check that could not wait has read it meanwhile: nothing left to do here.
        const done = this.busyScans.has(id) || this.readBusySlice(id, read);
        if (done) { this.busyReads.delete(id); if (!this.busyScans.has(id)) this.busyScans.set(id, read.scan); }
      } catch { // unreadable: the check reads it itself and its caller deals with the error, as before
        this.busyReads.delete(id);
        this.busyReadFailed.add(id);
      }
      if (this.busyReads.size > 0) this.armBusyRead();
    }, CHAT_PROCESSES.historyRead.gapMs);
    this.busyTimer.unref();
  }

  /** The next slice of a chat's history, oldest first: once through for the calls and the running tasks, then (if there were calls) for their results. True = done. */
  private readBusySlice(sessionId: string, read: BusyRead): boolean {
    const { scan } = read;
    const range = 'session_id = ? AND ts >= ? AND (ts > ? OR rowid > ?)';
    const end = (this.stmt(`SELECT ts, rowid AS r FROM messages WHERE ${range} ORDER BY ts, rowid LIMIT 1 OFFSET ?`).get(sessionId, read.ts, read.ts, read.row, CHAT_PROCESSES.historyRead.sliceRows - 1)
      ?? this.stmt(`SELECT ts, rowid AS r FROM messages WHERE ${range} ORDER BY ts DESC, rowid DESC LIMIT 1`).get(sessionId, read.ts, read.ts, read.row)) as { ts: number; r: number } | undefined;
    if (end) {
      const ids = [...scan.callIds];
      const what = read.results
        ? { sql: `parts LIKE '%"type":"tool_result"%' AND (${ids.map(() => 'parts LIKE ?').join(' OR ')})`, args: ids.map((i) => `%"id":${JSON.stringify(i)}%`) }
        : { sql: `(${SCHEDULE_TOOLS.map(() => 'parts LIKE ?').join(' OR ')}) OR ((id LIKE 'task:%' OR id LIKE '%:task:%') AND parts LIKE '%"status":"running"%')`, args: SCHEDULE_TOOLS.map((n) => `%"name":"${n}"%`) };
      const rows = this.db.prepare(`SELECT ${BUSY_COLS} FROM messages WHERE ${range} AND ts <= ? AND (ts < ? OR rowid <= ?) AND (${what.sql}) ORDER BY ts, rowid`)
        .all(sessionId, read.ts, read.ts, read.row, end.ts, end.ts, end.r, ...what.args) as MessageRow[];
      for (const row of rows) noteBusy(scan, toMessage(row));
      read.ts = end.ts;
      read.row = end.r;
      return false;
    }
    if (read.results || scan.callIds.size === 0) return true;
    read.results = true;
    read.ts = Number.MIN_SAFE_INTEGER;
    read.row = 0;
    return false;
  }

  topRow(): number { return Number((this.stmt('SELECT max(rowid) AS r FROM messages').get() as { r: number | null }).r ?? 0); }

  /**
   * IDX-235: the messages that schedule or cancel a job (CronCreate / CronDelete / ScheduleWakeup calls) and the results of those calls,
   * oldest first. Bounded by what the chat scheduled, not by its length.
   */
  scheduleMessages(sessionId: string): Message[] {
    const scan = this.busyScanOf(sessionId);
    return [...scan.calls.values(), ...scan.results.values()].sort((a, b) => a.ts - b.ts);
  }

  /** IDX-460: every approval of a chat, answered or not, oldest first (what the memory record reads its decisions from). */
  permissionsOf(sessionId: string): Permission[] {
    return (this.db.prepare('SELECT * FROM permissions WHERE session_id = ? ORDER BY ts, rowid').all(sessionId) as PermissionRow[]).map(toPermission);
  }

  pendingPermissions(sessionId: string): Permission[] {
    return (this.db.prepare('SELECT * FROM permissions WHERE session_id = ? AND resolved_as IS NULL ORDER BY ts, rowid').all(sessionId) as PermissionRow[]).map(toPermission);
  }
}

/** IDX-662: a chat's turn summary rows. */
const TURN_SUMMARIES = `SELECT id, ts, parts FROM messages WHERE session_id = ? AND role = 'system' AND parent_tool_use_id IS NULL
      AND (parts LIKE '%"type":"worked"%' OR parts LIKE '%"type":"usage"%')`;

/** Turn summaries already read, per database (several stores share one), so a chat is walked once, not on every finished turn. */
const summaryCache = new WeakMap<Db, Map<string, Array<{ id: string; ts: number; parts: Part[] }>>>();
function summariesOf(db: Db): Map<string, Array<{ id: string; ts: number; parts: Part[] }>> {
  let chats = summaryCache.get(db);
  if (!chats) summaryCache.set(db, (chats = new Map()));
  return chats;
}
/** For a writer that changes `messages` without this store. */
export function forgetTurnSummaries(db: Db, sessionId: string): void { summaryCache.get(db)?.delete(sessionId); }

/** IDX-1896: see `busyScanOf`. */
interface BusyScan { upTo: number; calls: Map<string, Message>; callIds: Set<string>; results: Map<string, Message>; running: Set<string> }
/** IDX-1900: a background read of one chat: what it found so far, whether it is on its second pass (the results), and the last row it read. */
interface BusyRead { scan: BusyScan; results: boolean; ts: number; row: number }
const BUSY_COLS = 'id, session_id, role, parts, ts, checkpoint_id, parent_tool_use_id, delivered';
const SCHEDULE_TOOLS: readonly string[] = Object.values(SCHEDULED_WORK.tools);

/** IDX-1896: one stored row, as it is now, into its chat's busy scan. A row that is written again replaces what it said before. */
function noteBusy(scan: BusyScan, m: Message): void {
  if (m.id.startsWith('task:') || m.id.includes(':task:')) {
    if (JSON.stringify(m.parts).includes('"status":"running"')) scan.running.add(m.id); else scan.running.delete(m.id);
  }
  let call = false;
  let result = false;
  for (const p of m.parts) {
    if (p.type === 'tool_use' && SCHEDULE_TOOLS.includes(p.name)) { call = true; scan.callIds.add(p.id); }
    else if (p.type === 'tool_result' && scan.callIds.has(p.id)) result = true;
  }
  if (call) scan.calls.set(m.id, m); else scan.calls.delete(m.id);
  if (result && !call) scan.results.set(m.id, m); else scan.results.delete(m.id);
}

/** IDX-370: a message's parts hold real assistant text that is not Claude's plan-limit wording. */
export function isRealReply(parts: unknown): boolean {
  if (!Array.isArray(parts)) return false;
  const text = parts.flatMap((p) => (p && typeof p === 'object' && (p as { type?: unknown }).type === 'text' && typeof (p as { text?: unknown }).text === 'string' ? [(p as { text: string }).text] : [])).join(' ').trim();
  return text !== '' && !ACCOUNTS.usage.limitText.test(text);
}
