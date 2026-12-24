import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { CHAT_FORK, CHAT_MEMORY, CLI_MARK } from '@idx/protocol/config';
import type { ContextAppendParams, ContextDetail, ContextEntry, ContextKind, ContextRecord, ContextSource, ContextUpdateParams, ForkLinks, ForkPack, Message, Permission, Session } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';
import { extractChatContext, type Observed } from './context-extract.js';
import { buildForkPack } from './fork-pack.js';
import { hideSecrets } from '@idx/protocol/secret-mask';

/*
 * IDX-460 A1: the chat memory record, IDX's own copy of what a chat is about. Built only from rows the host already stores
 * (`extractChatContext`), rebuilt after a turn ends, off the send path. The rules of the usage ledger apply: every write is
 * caught, logged and dropped, so the record can never break a chat. Behind the Labs switch `chats.memory-record`
 * (checked at the moment of each rebuild). The person's edits win: an edited or deleted line is never rewritten or brought
 * back by a rebuild; a pinned line stays even when the chat no longer shows it.
 *
 * The interface IDX-625 hands to later work: `read({ chatId } | { projectId })` and `append(chatId, entry)`.
 */

export interface ContextLedgerDeps {
  db: Db;
  now: () => number;
  log: (msg: string, err?: unknown) => void;
  getSession(id: string): Session | undefined;
  /** The chat's messages to read: the first ones and the newest ones, oldest first. */
  messages(id: string, first: number, last: number): Message[];
  /** Every approval of the chat (answered or not), oldest first. */
  permissions(id: string): Permission[];
  /** The project's folder, or undefined when it is gone. */
  folder(projectId: string): string | undefined;
  /** The Labs switch at this moment, for this project. */
  allowed(projectId: string): boolean;
  /**
   * An explicit hand-off (Limit card → Continue in another CLI) may build a pack when the memory record is off for this
   * project. That path only reads stored messages; it does not write a record.
   */
  handoffAllowed?(projectId: string): boolean;
  /** A chat's record changed (every window's open view reads it again). */
  changed(sessionId: string, projectId: string): void;
}

interface Row {
  id: string; session_id: string; project_id: string; key: string; kind: string; text: string; detail: string | null;
  source_kind: string; source_id: string; source_message_id: string | null; source_role: string | null; source_ts: number;
  origin: string; pinned: number; deleted: number; written_at: number;
}

const KIND_ORDER = new Map<string, number>(CHAT_MEMORY.kinds.map((k, i) => [k, i]));
const parseDetail = (raw: string | null): ContextDetail | undefined => {
  if (!raw) return undefined;
  try { const v: unknown = JSON.parse(raw); return v && typeof v === 'object' ? (v as ContextDetail) : undefined; } catch { return undefined; }
};
function toEntry(r: Row): ContextEntry {
  const detail = parseDetail(r.detail);
  const source: ContextSource = {
    kind: r.source_kind as ContextSource['kind'], id: r.source_id, ts: r.source_ts,
    ...(r.source_message_id ? { messageId: r.source_message_id } : {}), ...(r.source_role ? { role: r.source_role } : {}),
  };
  return {
    id: r.id, sessionId: r.session_id, projectId: r.project_id, kind: r.kind as ContextKind, text: r.text, ...(detail ? { detail } : {}),
    source, origin: r.origin as ContextEntry['origin'], pinned: r.pinned === 1, writtenAt: r.written_at,
  };
}
/** Grouped by kind (view order), pinned first, newest source first. */
const order = (a: ContextEntry, b: ContextEntry): number =>
  (KIND_ORDER.get(a.kind) ?? CHAT_MEMORY.kinds.length) - (KIND_ORDER.get(b.kind) ?? CHAT_MEMORY.kinds.length) || Number(b.pinned) - Number(a.pinned) || b.source.ts - a.source.ts;

const sameFact = (r: Row, o: Observed): boolean =>
  r.kind === o.kind && r.text === o.text && (r.detail ?? '') === (o.detail ? JSON.stringify(o.detail) : '') &&
  r.source_kind === o.source.kind && r.source_id === o.source.id && (r.source_message_id ?? undefined) === o.source.messageId;

function rootsOf(folder: string | undefined): string[] {
  if (!folder) return [];
  try { const real = realpathSync(folder); return real === folder ? [folder] : [folder, real]; } catch { return [folder]; }
}

export class ContextLedger {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Test hook: counts dropped writes (a failure that was caught). */
  dropped = 0;
  constructor(private readonly d: ContextLedgerDeps) {}

  /** Rebuild a chat's record shortly after its turn ended (one rebuild per burst). Never throws. */
  schedule(sessionId: string): void {
    try {
      if (this.timers.has(sessionId)) return;
      const t = setTimeout(() => { this.timers.delete(sessionId); this.rebuild(sessionId); }, CHAT_MEMORY.debounceMs);
      t.unref?.();
      this.timers.set(sessionId, t);
    } catch (err) {
      this.drop(`scheduling the memory record of ${sessionId}`, err);
    }
  }

  dispose(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  private drop(what: string, err: unknown): void {
    this.dropped += 1;
    this.d.log(`${what} failed; dropped (the chat is not affected)`, err);
  }

  /**
   * Rebuild one chat's record from its stored rows, now. Returns true when a line changed. Never throws: a failure is logged and
   * dropped, and the record keeps what it had (one transaction).
   */
  rebuild(sessionId: string): boolean {
    try {
      const session = this.d.getSession(sessionId);
      if (!session || session.kind === 'shell') return false;
      if (!this.d.allowed(session.projectId)) return false;
      const observed = extractChatContext({
        session, root: rootsOf(this.d.folder(session.projectId)),
        messages: this.d.messages(sessionId, CHAT_MEMORY.firstMessages, CHAT_MEMORY.scanMessages),
        permissions: this.d.permissions(sessionId),
      });
      const now = this.d.now();
      const changed = this.d.db.transaction(() => {
        const rows = this.d.db.prepare('SELECT * FROM context_entries WHERE session_id = ?').all(sessionId) as Row[];
        const byKey = new Map(rows.map((r) => [r.key, r]));
        const seen = new Set<string>();
        let n = 0;
        const ins = this.d.db.prepare(`INSERT INTO context_entries (id, session_id, project_id, key, kind, text, detail, source_kind, source_id, source_message_id, source_role, source_ts, origin, pinned, deleted, written_at)
          VALUES (@id, @sid, @pid, @key, @kind, @text, @detail, @sk, @si, @sm, @sr, @st, 'observed', 0, 0, @now)`);
        const upd = this.d.db.prepare(`UPDATE context_entries SET kind = @kind, text = @text, detail = @detail, source_kind = @sk, source_id = @si, source_message_id = @sm,
          source_role = @sr, source_ts = @st, project_id = @pid, written_at = @now WHERE id = @id`);
        for (const o of observed) {
          seen.add(o.key);
          const r = byKey.get(o.key);
          const vals = {
            sid: sessionId, pid: session.projectId, key: o.key, kind: o.kind, text: o.text, detail: o.detail ? JSON.stringify(o.detail) : null,
            sk: o.source.kind, si: o.source.id, sm: o.source.messageId ?? null, sr: o.source.role ?? null, st: o.source.ts, now,
          };
          if (!r) { ins.run({ id: randomUUID(), ...vals }); n += 1; continue; }
          // The person's word wins: an edited, typed or deleted line is left as it is.
          if (r.deleted === 1 || r.origin !== 'observed') continue;
          if (!sameFact(r, o)) { upd.run({ id: r.id, ...vals }); n += 1; }
        }
        // A fact the chat no longer shows (a to-do done, a newer latest ask) goes, unless the person pinned, edited or deleted it.
        const del = this.d.db.prepare('DELETE FROM context_entries WHERE id = ?');
        for (const r of rows) {
          if (seen.has(r.key) || r.origin !== 'observed' || r.pinned === 1 || r.deleted === 1) continue;
          del.run(r.id); n += 1;
        }
        return n > 0;
      })();
      if (changed) this.d.changed(sessionId, session.projectId);
      return changed;
    } catch (err) {
      this.drop(`the memory record of ${sessionId}`, err);
      return false;
    }
  }

  private rowsOf(sessionId: string): ContextEntry[] {
    return (this.d.db.prepare('SELECT * FROM context_entries WHERE session_id = ? AND deleted = 0').all(sessionId) as Row[]).map(toEntry).sort(order);
  }

  /** One chat's record, or a project's roll-up. Read only. */
  read(p: { chatId: string } | { projectId: string }): ContextRecord {
    if ('chatId' in p) {
      const entries = this.rowsOf(p.chatId);
      return { scope: 'chat', id: p.chatId, entries, updatedAt: entries.length ? Math.max(...entries.map((e) => e.writtenAt)) : null };
    }
    const chats = this.d.db.prepare(`SELECT id, title FROM sessions WHERE project_id = ? AND archived = 0 AND kind <> 'shell'
      AND EXISTS (SELECT 1 FROM context_entries c WHERE c.session_id = sessions.id AND c.deleted = 0)
      ORDER BY COALESCE(last_activity_at, last_event_at) DESC LIMIT ?`).all(p.projectId, CHAT_MEMORY.rollupChats) as Array<{ id: string; title: string }>;
    const all = chats.flatMap((c) => this.rowsOf(c.id)).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.source.ts - a.source.ts);
    // One line per fact across chats: a file by its path, a ticket or PR by its link, an open item by its source; newest wins.
    const keyOf = (e: ContextEntry): string => e.kind === 'file' ? `file:${e.detail?.path ?? e.text}`
      : e.kind === 'link' ? `link:${e.text}` : e.kind === 'open' ? `open:${e.source.kind}:${e.source.id}:${e.text}` : `${e.sessionId}:${e.id}`;
    const seen = new Set<string>();
    const count = new Map<string, number>();
    const entries: ContextEntry[] = [];
    for (const e of all) {
      const k = keyOf(e);
      if (seen.has(k)) continue;
      const n = count.get(e.kind) ?? 0;
      if (n >= (CHAT_MEMORY.rollupMax[e.kind] ?? Infinity)) continue;
      seen.add(k); count.set(e.kind, n + 1); entries.push(e);
    }
    entries.sort(order);
    return {
      scope: 'project', id: p.projectId, entries, updatedAt: entries.length ? Math.max(...entries.map((e) => e.writtenAt)) : null,
      chats: chats.map((c) => ({ sessionId: c.id, title: c.title })),
    };
  }

  /** A line the person (or a later feature) adds. Sourced to the message it names, else to the person. */
  append(p: ContextAppendParams): ContextEntry {
    const session = this.d.getSession(p.chatId);
    if (!session) throw new Error(`Unknown chat ${p.chatId}`);
    const now = this.d.now();
    let msg: { id: string; role: string; ts: number } | undefined;
    if (p.entry.messageId) {
      msg = this.d.db.prepare('SELECT id, role, ts FROM messages WHERE id = ? AND session_id = ?').get(p.entry.messageId, p.chatId) as typeof msg;
      if (!msg) throw new Error('That message is not in this chat');
    }
    const id = randomUUID();
    this.d.db.prepare(`INSERT INTO context_entries (id, session_id, project_id, key, kind, text, detail, source_kind, source_id, source_message_id, source_role, source_ts, origin, pinned, deleted, written_at)
      VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 'user', ?, 0, ?)`).run(
      id, p.chatId, session.projectId, `user:${id}`, p.entry.kind, hideSecrets(p.entry.text), msg ? 'message' : 'user', msg ? msg.id : 'you', msg?.id ?? null, msg?.role ?? null,
      msg?.ts ?? now, p.entry.pinned ? 1 : 0, now);
    this.d.changed(p.chatId, session.projectId);
    return this.get(id)!;
  }

  private get(id: string): ContextEntry | undefined {
    const r = this.d.db.prepare('SELECT * FROM context_entries WHERE id = ? AND deleted = 0').get(id) as Row | undefined;
    return r ? toEntry(r) : undefined;
  }

  /** Edit a line's text (an observed line becomes `edited`: IDX never rewrites it again) or pin / unpin it. */
  update(p: ContextUpdateParams): ContextEntry {
    const r = this.d.db.prepare('SELECT * FROM context_entries WHERE id = ? AND deleted = 0').get(p.entryId) as Row | undefined;
    if (!r) throw new Error('That line is no longer there');
    const text = p.text !== undefined && p.text !== r.text ? p.text : undefined;
    const origin = text !== undefined && r.origin === 'observed' ? 'edited' : r.origin;
    this.d.db.prepare('UPDATE context_entries SET text = ?, origin = ?, pinned = ?, written_at = ? WHERE id = ?')
      .run(text ?? r.text, origin, p.pinned === undefined ? r.pinned : p.pinned ? 1 : 0, this.d.now(), r.id);
    this.d.changed(r.session_id, r.project_id);
    return this.get(r.id)!;
  }

  /** Delete a line. An observed or edited one is kept as a tombstone so a rebuild does not bring it back; a typed one is removed. */
  remove(entryId: string): void {
    const r = this.d.db.prepare('SELECT * FROM context_entries WHERE id = ?').get(entryId) as Row | undefined;
    if (!r) return;
    if (r.origin === 'user') this.d.db.prepare('DELETE FROM context_entries WHERE id = ?').run(r.id);
    else this.d.db.prepare('UPDATE context_entries SET deleted = 1, pinned = 0, written_at = ? WHERE id = ?').run(this.d.now(), r.id);
    this.d.changed(r.session_id, r.project_id);
  }

  // ---------- IDX-460 A3: Fork to another CLI ----------

  /** The hand-off pack of a chat (rebuilt first so it is current). Refused when the Labs switch does not allow the chat's project. */
  pack(chatId: string, transcriptPath: string | null, files: readonly string[] = [], before?: string, state: readonly string[] = []): ForkPack {
    const session = this.d.getSession(chatId);
    if (!session) throw new Error(`Unknown chat ${chatId}`);
    const memoryOn = this.d.allowed(session.projectId);
    // Limit card ships On and promises this hand-off. The memory record staying Limited must not refuse it.
    if (!memoryOn && this.d.handoffAllowed?.(session.projectId) !== true) throw new Error('Labs > Chat memory record is off for this project');
    if (memoryOn) this.rebuild(chatId);
    return buildForkPack({
      chatId, title: session.title, cli: CLI_MARK.names[session.kind as keyof typeof CLI_MARK.names] ?? session.kind,
      // IDX-1266: the hand-over carries the conversation itself (word for word, budgeted), not the record's quoted lines: those read
      // as a task list and made the next agent go investigating. The record stays in Details. IDX-1269: from an earlier message only
      // the turns before it are carried, and no file list.
      entries: [], messages: upTo(this.d.messages(chatId, 0, CHAT_MEMORY.scanMessages), before), transcriptPath,
      budget: CHAT_FORK.budgetChars, state, files: before === undefined ? files : [], model: session.model ?? null,
    });
  }

  /** `childId` was forked from `parentId`: one link row, and a line in each record (typed by the person: they made the fork). */
  linkFork(parentId: string, childId: string): void {
    const parent = this.d.getSession(parentId);
    const child = this.d.getSession(childId);
    if (!parent || !child) throw new Error('Unknown chat');
    if (parentId === childId) throw new Error('A chat cannot be its own fork');
    const now = this.d.now();
    const name = (s: Session): string => CLI_MARK.names[s.kind as keyof typeof CLI_MARK.names] ?? s.kind;
    this.d.db.transaction(() => {
      this.d.db.prepare('INSERT OR IGNORE INTO chat_forks (child_id, parent_id, created_at) VALUES (?, ?, ?)').run(childId, parentId, now);
      const put = this.d.db.prepare(`INSERT OR IGNORE INTO context_entries (id, session_id, project_id, key, kind, text, detail, source_kind, source_id, source_message_id, source_role, source_ts, origin, pinned, deleted, written_at)
        VALUES (?, ?, ?, ?, 'link', ?, NULL, 'user', 'you', NULL, NULL, ?, 'user', 0, 0, ?)`);
      put.run(randomUUID(), parentId, parent.projectId, `fork:to:${childId}`, CHAT_FORK.copy.linkChild(child.title, name(child)), now, now);
      put.run(randomUUID(), childId, child.projectId, `fork:from:${parentId}`, CHAT_FORK.copy.linkParent(parent.title, name(parent)), now, now);
    })();
    this.d.changed(parentId, parent.projectId);
    this.d.changed(childId, child.projectId);
  }

  /** The chat this one was forked from, and the chats forked from it (newest first). A chat that is gone is left out. */
  forks(chatId: string): ForkLinks {
    const peer = (id: string, at: number) => { const s = this.d.getSession(id); return s ? { sessionId: s.id, title: s.title, kind: s.kind, at } : null; };
    const up = this.d.db.prepare('SELECT parent_id, created_at FROM chat_forks WHERE child_id = ?').get(chatId) as { parent_id: string; created_at: number } | undefined;
    const down = this.d.db.prepare('SELECT child_id, created_at FROM chat_forks WHERE parent_id = ? ORDER BY created_at DESC').all(chatId) as Array<{ child_id: string; created_at: number }>;
    return { parent: up ? peer(up.parent_id, up.created_at) : null, children: down.map((r) => peer(r.child_id, r.created_at)).filter((x): x is NonNullable<typeof x> => x !== null) };
  }
}

/** IDX-1269: the messages before `before` (an unknown id refuses rather than carrying the whole chat). Absent = all of them. */
function upTo<T extends { id: string }>(messages: readonly T[], before: string | undefined): readonly T[] {
  if (before === undefined) return messages;
  const at = messages.findIndex((m) => m.id === before);
  if (at < 0) throw new Error('That message is not in this chat');
  return messages.slice(0, at);
}
