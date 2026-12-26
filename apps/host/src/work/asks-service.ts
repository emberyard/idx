import { randomUUID } from 'node:crypto';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { MASTER_ASKS as A, MASTER_DECISIONS as D, type AskState } from '@idx/protocol/config-master-memory';
import type { AskRow, DecisionRow, MethodParams, Message } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';
import { hideSecrets } from '@idx/protocol/secret-mask';

/**
 * IDX-1591 (asks list) and IDX-1608 (decisions note): rows the COORDINATOR writes through its tools (or the person from the window). The app parses nothing and
 * makes no model call. The one text kept is the person's own words, clipped; their whole message is already stored in the chat, and a row links to it.
 * Tables `asks` and `decision_notes` (additive, no foreign keys). IDX-1646: the tools answer for any chat whatever Labs `master.chat` says; no row is deleted.
 */
export interface AsksDeps {
  db: Db;
  now: () => number;
  allowed: () => boolean;
  /** The chat's coordinator scope: a project id, the all-projects key, or null when it is not a coordinator chat. */
  scopeOf: (sessionId: string) => string | null;
  /** IDX-1646: the scope of a chat that is not a coordinator: its project id, or the all-projects key; null when the chat is unknown. */
  ordinaryScopeOf?: (sessionId: string) => string | null;
  projectName?: ((projectId: string) => string) | undefined;
  /** The chat's messages, oldest first (the newest `limit`). */
  messages: (sessionId: string, limit: number) => Message[];
  /** The work item (title, owner chat, derived state), or undefined when it is gone. */
  item: (id: string) => { title: string; ownerChatId: string | null; state: 'needs_you' | 'stuck' | 'working' | 'open' | 'done'; closed: boolean; newReply: boolean; projectId: string | null } | undefined;
  /** The chat exists. */
  chatExists: (id: string) => boolean;
  changed: () => void;
}

interface AskDb {
  id: string; session_id: string; project_id: string | null; message_id: string | null; text: string; state: AskState; created_at: number; updated_at: number;
  last_asked_at: number; repeat_count: number; item_id: string | null; handed_chat_id: string | null; answered_chat_id: string | null; answered_message_id: string | null;
}
interface DecisionDb { id: string; scope: string; text: string; who: 'person_said' | 'inferred'; message_id: string | null; session_id: string | null; created_at: number }

const clip = (s: string, n: number): string => { const t = s.replace(/\s+/g, ' ').trim(); return t.length <= n ? t : `${t.slice(0, Math.max(0, n - 1)).trimEnd()}…`; };
const textOf = (m: Message): string => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();
/** Text the host puts in the person's place (a reminder block, a note from another chat) is not the person speaking. */
const isPersonText = (t: string): boolean => t !== '' && !t.startsWith('<system-reminder>');
const conflict = (m: string): RpcError => new RpcError(RpcErrorCode.Conflict, m);
const missing = (m: string): RpcError => new RpcError(RpcErrorCode.NotFound, m);

export class AsksService {
  constructor(private readonly d: AsksDeps) {}

  private on(): boolean { return this.d.allowed(); }

  /** The scope key of a coordinator chat (a project id or the all-projects key); refuses any other chat. */
  private scope(sessionId: string): string {
    // IDX-1646: a coordinator keeps its own scope; any other chat uses the scope of its own project (the all-projects key when it has none).
    const s = this.d.scopeOf(sessionId) ?? this.d.ordinaryScopeOf?.(sessionId) ?? null;
    if (s === null) throw conflict(A.copy.notCoordinator);
    return s;
  }

  /** The person's newest message in the chat (the one a new ask or decision came from), or null. */
  latestPersonMessage(sessionId: string): { id: string; text: string } | null {
    const ms = this.d.messages(sessionId, 60);
    for (let i = ms.length - 1; i >= 0; i--) {
      const m = ms[i]!;
      if (m.role !== 'user' || m.parentToolUseId) continue;
      const t = textOf(m);
      if (isPersonText(t)) return { id: m.id, text: t };
    }
    return null;
  }

  /** The coordinator's newest answer in a chat (the message an "answered" ask points to by default). */
  private latestAnswerId(sessionId: string): string | null {
    const ms = this.d.messages(sessionId, 60);
    for (let i = ms.length - 1; i >= 0; i--) {
      const m = ms[i]!;
      if (m.role === 'assistant' && !m.parentToolUseId && textOf(m) !== '') return m.id;
    }
    return null;
  }

  private row(r: AskDb): AskRow {
    const item = r.item_id ? this.d.item(r.item_id) : undefined;
    const handed = r.item_id || r.handed_chat_id ? { itemId: r.item_id, itemTitle: item?.title ?? null, chatId: r.handed_chat_id } : null;
    // The linked state is read live and never changes the ask itself: the person or the coordinator marks it answered.
    const linked = !item ? null : item.closed ? 'done' as const : item.newReply && item.state !== 'needs_you' ? 'review' as const : item.state === 'done' ? 'done' as const : item.state;
    const answered = r.state === 'answered' && r.answered_chat_id ? { chatId: r.answered_chat_id, messageId: r.answered_message_id } : null;
    const jump = answered ? { kind: 'answered' as const, chatId: answered.chatId, messageId: answered.messageId }
      : r.handed_chat_id ? { kind: 'handed' as const, chatId: r.handed_chat_id, messageId: null }
        : { kind: 'asked' as const, chatId: r.session_id, messageId: r.message_id };
    return {
      id: r.id, sessionId: r.session_id, projectId: r.project_id, messageId: r.message_id, text: r.text, state: r.state, createdAt: r.created_at, updatedAt: r.updated_at,
      lastAskedAt: r.last_asked_at, repeatCount: r.repeat_count, handed, linked, answered, jump,
    };
  }

  private get(id: string): AskDb {
    const r = this.d.db.prepare('SELECT * FROM asks WHERE id = ?').get(id) as AskDb | undefined;
    if (!r) throw missing(A.copy.notFound);
    return r;
  }

  list(p: MethodParams<'asks.list'>): { rows: AskRow[]; answeredCount: number; droppedCount: number } {
    this.scope(p.sessionId);
    const limit = Math.min(p.limit ?? A.listDefault, A.listMax);
    const all = this.d.db.prepare('SELECT * FROM asks WHERE session_id = ? ORDER BY created_at DESC, rowid DESC').all(p.sessionId) as AskDb[];
    const keep = (r: AskDb): boolean => (p.projectId === undefined || r.project_id === p.projectId) && (p.state === undefined || r.state === p.state);
    const open = all.filter((r) => keep(r) && (r.state === 'open' || r.state === 'handed'));
    const answeredAll = all.filter((r) => keep(r) && r.state === 'answered');
    const answered = p.state === 'dropped' ? [] : answeredAll.slice(0, A.answeredShown);
    const dropped = p.state === 'dropped' ? all.filter(keep).slice(0, limit) : [];
    // Open and handed first (oldest ask first: it has waited longest), then the answered ones newest first.
    const rows = [...open.slice().reverse().slice(0, limit), ...answered, ...dropped].map((r) => this.row(r));
    return { rows, answeredCount: answeredAll.length, droppedCount: all.filter((r) => r.state === 'dropped').length };
  }

  /** Open and handed asks, oldest first, for the fresh-start brief. */
  openFor(sessionId: string): AskRow[] {
    if (!this.on()) return [];
    const rows = this.d.db.prepare("SELECT * FROM asks WHERE session_id = ? AND state IN ('open','handed') ORDER BY created_at ASC, rowid ASC").all(sessionId) as AskDb[];
    return rows.map((r) => this.row(r));
  }

  note(p: MethodParams<'asks.note'>): { row: AskRow; repeated: boolean; before: { repeatCount: number; lastAskedAt: number } | null } {
    const key = this.scope(p.sessionId);
    const now = this.d.now();
    const person = this.latestPersonMessage(p.sessionId);
    if (p.sameAs !== undefined) {
      const r = this.d.db.prepare('SELECT * FROM asks WHERE id = ? AND session_id = ?').get(p.sameAs, p.sessionId) as AskDb | undefined;
      if (!r) throw missing(A.copy.sameAsMissing);
      this.d.db.prepare('UPDATE asks SET repeat_count = repeat_count + 1, last_asked_at = ?, updated_at = ? WHERE id = ?').run(now, now, r.id);
      this.d.changed();
      return { row: this.row(this.get(r.id)), repeated: true, before: { repeatCount: r.repeat_count, lastAskedAt: r.last_asked_at } };
    }
    const text = clip(hideSecrets(p.text ?? person?.text ?? ''), A.textChars);
    if (text === '') throw new RpcError(RpcErrorCode.InvalidParams, A.copy.textBlank);
    const held = (this.d.db.prepare("SELECT COUNT(*) AS n FROM asks WHERE session_id = ? AND state != 'dropped'").get(p.sessionId) as { n: number }).n;
    if (held >= A.perChatMax) throw conflict(A.copy.tooMany);
    const projectId = key === D.allKey ? (p.projectId ?? null) : key;
    const id = randomUUID();
    this.d.db.prepare('INSERT INTO asks (id, session_id, project_id, message_id, text, state, created_at, updated_at, last_asked_at, repeat_count) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)')
      .run(id, p.sessionId, projectId, person?.id ?? null, text, 'open', now, now, now);
    this.d.changed();
    return { row: this.row(this.get(id)), repeated: false, before: null };
  }

  update(p: MethodParams<'asks.update'>): { row: AskRow; before: AskRow } {
    const cur = this.get(p.id);
    this.scope(cur.session_id);
    const before = this.row(cur);
    const now = this.d.now();
    const state: AskState = p.state ?? cur.state;
    let itemId = p.itemId === undefined ? cur.item_id : p.itemId;
    let handedChat = p.chatId === undefined ? cur.handed_chat_id : p.chatId;
    let answeredChat = cur.answered_chat_id;
    let answeredMsg = cur.answered_message_id;
    if (itemId !== null && itemId !== undefined) {
      const it = this.d.item(itemId);
      if (!it) throw missing(A.copy.itemMissing);
      if (p.chatId === undefined && handedChat === null && it.ownerChatId) handedChat = it.ownerChatId;
    }
    if (handedChat !== null && handedChat !== undefined && !this.d.chatExists(handedChat)) throw missing(A.copy.notFound);
    if (state === 'handed' && itemId === null && handedChat === null) throw conflict(A.copy.handedNeeds);
    if (state === 'answered') {
      answeredChat = p.answeredChatId ?? cur.answered_chat_id ?? cur.session_id;
      if (!this.d.chatExists(answeredChat)) throw missing(A.copy.notFound);
      answeredMsg = p.answeredMessageId ?? (answeredChat === cur.session_id ? this.latestAnswerId(cur.session_id) : null);
    } else if (state === 'open') {
      // Reopened: it is no longer with anyone and has no answer.
      itemId = null; handedChat = null; answeredChat = null; answeredMsg = null;
    } else if (state !== cur.state) {
      answeredChat = null; answeredMsg = null;
    }
    this.d.db.prepare('UPDATE asks SET state = ?, item_id = ?, handed_chat_id = ?, answered_chat_id = ?, answered_message_id = ?, updated_at = ? WHERE id = ?')
      .run(state, itemId ?? null, handedChat ?? null, answeredChat, answeredMsg, now, cur.id);
    this.d.changed();
    return { row: this.row(this.get(cur.id)), before };
  }

  /** Puts an ask back as it was (Undo): `remove` deletes a row a note made, otherwise every field of `before` is written back. */
  restore(p: MethodParams<'asks.restore'>): { ok: true } {
    const b = p.before;
    this.scope(b.sessionId);
    if (p.remove === true) { this.d.db.prepare('DELETE FROM asks WHERE id = ?').run(b.id); this.d.changed(); return { ok: true }; }
    this.d.db.prepare('UPDATE asks SET state = ?, item_id = ?, handed_chat_id = ?, answered_chat_id = ?, answered_message_id = ?, repeat_count = ?, last_asked_at = ?, updated_at = ? WHERE id = ?')
      .run(b.state, b.handed?.itemId ?? null, b.handed?.chatId ?? null, b.answered?.chatId ?? null, b.answered?.messageId ?? null, b.repeatCount, b.lastAskedAt, b.updatedAt, b.id);
    this.d.changed();
    return { ok: true };
  }

  // ── Decisions ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

  private decision(r: DecisionDb): DecisionRow {
    return { id: r.id, scope: r.scope, text: r.text, who: r.who, messageId: r.message_id, sessionId: r.session_id, createdAt: r.created_at };
  }

  /** The lines of one scope, newest first. */
  decisionsOf(scope: string): DecisionRow[] {
    return (this.d.db.prepare('SELECT * FROM decision_notes WHERE scope = ? ORDER BY created_at DESC, rowid DESC').all(scope) as DecisionDb[]).map((r) => this.decision(r));
  }

  decisionsList(p: MethodParams<'decisions.list'>): { project: DecisionRow[]; all: DecisionRow[]; projectName: string | null } {
    const key = this.scope(p.sessionId);
    const isAll = key === D.allKey;
    let name: string | null = null;
    if (!isAll) { try { name = this.d.projectName?.(key) ?? null; } catch { name = null; } }
    return { project: isAll ? [] : this.decisionsOf(key), all: this.decisionsOf(D.allKey), projectName: name };
  }

  decisionNote(p: MethodParams<'decisions.note'>): DecisionRow {
    const key = this.scope(p.sessionId);
    const scope = key === D.allKey || p.scope === 'all' ? D.allKey : key;
    const text = clip(hideSecrets(p.text), D.textChars);
    if (text === '') throw new RpcError(RpcErrorCode.InvalidParams, D.copy.textBlank);
    const held = (this.d.db.prepare('SELECT COUNT(*) AS n FROM decision_notes WHERE scope = ?').get(scope) as { n: number }).n;
    if (held >= D.perScopeMax) throw conflict(D.copy.tooMany);
    const id = randomUUID();
    this.d.db.prepare('INSERT INTO decision_notes (id, scope, text, who, message_id, session_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, scope, text, p.who, this.latestPersonMessage(p.sessionId)?.id ?? null, p.sessionId, this.d.now());
    this.d.changed();
    return this.decision(this.d.db.prepare('SELECT * FROM decision_notes WHERE id = ?').get(id) as DecisionDb);
  }

  decisionRemove(id: string): { removed: DecisionRow | null } {
    const r = this.d.db.prepare('SELECT * FROM decision_notes WHERE id = ?').get(id) as DecisionDb | undefined;
    if (!r) return { removed: null };
    this.d.db.prepare('DELETE FROM decision_notes WHERE id = ?').run(id);
    this.d.changed();
    return { removed: this.decision(r) };
  }

  /** Puts a removed line back (Undo of a note is a removal; kept for symmetry with asks). */
  decisionRestore(row: DecisionRow): void {
    this.d.db.prepare('INSERT OR IGNORE INTO decision_notes (id, scope, text, who, message_id, session_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(row.id, row.scope, row.text, row.who, row.messageId, row.sessionId, row.createdAt);
    this.d.changed();
  }
}
